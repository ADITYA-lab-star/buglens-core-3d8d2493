import json
import logging
import re
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.core.config import settings
from app.db.mongo import get_mongo_db
from app.schemas.review import ReviewRequest, ReviewResponse, PRReviewRequest
from app.services.api_key_resolver import (
    InvalidAPIKeyError,
    resolve_user_api_key,
    sanitize_key_from_message,
)
from app.services.insights_service import (
    extract_and_record_stream_insight,
    record_review_insight,
)
from app.services.llm_factory import get_llm_service
from app.api.dependencies.auth import get_firebase_user

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/analyze", response_model=ReviewResponse)
async def analyze_code(
    request: ReviewRequest, 
    db: AsyncIOMotorDatabase = Depends(get_mongo_db),
    current_user: dict = Depends(get_firebase_user)
):
    """Perform a full structured AI review and persist the result to the database.

    Returns a structured JSON response containing bugs, security_issues,
    performance_tips, clean_code_suggestions, and severity_level.
    """
    uid = current_user["uid"]
    _, api_key = await resolve_user_api_key(db, uid, request.preferred_model)
    llm = get_llm_service(request.preferred_model, api_key=api_key)

    t0 = time.perf_counter()
    try:
        analysis: dict = await llm.analyze_code(request.code, request.language)
    except InvalidAPIKeyError:
        raise
    except Exception as exc:
        logger.exception("LLM analyze_code failed (model=%s)", request.preferred_model)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"AI analysis failed: {sanitize_key_from_message(str(exc), api_key)}",
        )
    response_time_ms = round((time.perf_counter() - t0) * 1000)

    # Validate expected keys are present (LLM may hallucinate missing fields)
    bugs          = analysis.get("bugs", [])
    security      = analysis.get("security_issues", [])
    perf          = analysis.get("performance_tips", [])
    clean         = analysis.get("clean_code_suggestions", [])
    severity      = analysis.get("severity_level", "info")

    # Persist to database
    try:
        review_data = {
            "uid": current_user["uid"],
            "repository_name": request.repository_name or "unknown",
            "file_name": request.file_name or "unknown",
            "code_snippet": request.code,
            "ai_model_used": request.preferred_model,
            "metadataJson": analysis,
            "severity_level": severity,
            "status": "completed",
            "language": request.language,
            "response_time_ms": response_time_ms,
        }
        result = await db.reviews.insert_one(review_data)
        review_id = str(result.inserted_id)
    except Exception as exc:
        # DB failure should NOT block returning the review to the client
        logger.error("Failed to persist review to database: %s", exc)
        review_id = None

    await record_review_insight(
        db,
        uid=uid,
        source="analyze",
        model=request.preferred_model,
        language=request.language,
        repository_name=request.repository_name,
        file_name=request.file_name,
        findings_payload=analysis,
        review_id=review_id,
    )

    return ReviewResponse(
        id                    = review_id,
        bugs                  = bugs,
        security_issues       = security,
        performance_tips      = perf,
        clean_code_suggestions= clean,
        severity_level        = severity,
    )


@router.post("/stream")
async def stream_review(
    request: ReviewRequest,
    db: AsyncIOMotorDatabase = Depends(get_mongo_db),
    current_user: dict = Depends(get_firebase_user)
) -> StreamingResponse:
    """Stream an AI code review as Server-Sent Events (text/event-stream).

    Each SSE event carries a raw markdown token. The client accumulates
    tokens in real-time to produce a typing effect.

    Event types emitted:
        token  — a chunk of the markdown review
        done   — signals end of stream (empty data)
        error  — fatal error; data contains the message
    """
    uid = current_user["uid"]
    _, api_key = await resolve_user_api_key(db, uid, request.preferred_model)
    llm = get_llm_service(request.preferred_model, api_key=api_key)

    async def _sse_generator():
        chunks: list[str] = []
        stream_failed = False
        try:
            async for token in llm.stream_analysis(request.code, request.language):
                chunks.append(token)
                # Escape newlines so the SSE data field stays on one line
                safe = token.replace("\n", "\\n")
                yield f"event: token\ndata: {safe}\n\n"
        except InvalidAPIKeyError as exc:
            stream_failed = True
            payload = json.dumps(
                {"code": exc.code, "provider": exc.provider, "message": exc.message}
            )
            yield f"event: error\ndata: {payload}\n\n"
        except Exception as exc:
            stream_failed = True
            logger.exception("SSE stream_analysis error")
            yield f"event: error\ndata: {sanitize_key_from_message(str(exc), api_key)}\n\n"
        finally:
            if not stream_failed and chunks:
                await extract_and_record_stream_insight(
                    db,
                    llm=llm,
                    uid=uid,
                    model=request.preferred_model,
                    language=request.language,
                    review_text="".join(chunks),
                    repository_name=request.repository_name,
                    file_name=request.file_name,
                    source="snippet",
                )
            yield "event: done\ndata: \n\n"

    return StreamingResponse(_sse_generator(), media_type="text/event-stream")


@router.post("/analyze/pr", response_model=ReviewResponse)
async def analyze_pr(
    request: PRReviewRequest,
    db: AsyncIOMotorDatabase = Depends(get_mongo_db),
    current_user: dict = Depends(get_firebase_user)
):
    """Fetch raw diff of a GitHub PR and run structured AI review."""
    # 1. Parse URL
    pattern = r"github\.com/([^/]+)/([^/]+)/pull/([0-9]+)"
    match = re.search(pattern, request.pr_url)
    if not match:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid GitHub PR URL. Expected format: https://github.com/owner/repo/pull/number"
        )
    owner, repo, pull_number = match.groups()

    uid = current_user["uid"]
    # Validate user's AI provider key BEFORE any GitHub fetch or DB write.
    _, api_key = await resolve_user_api_key(db, uid, request.preferred_model)
    user_settings = await db.user_settings.find_one({"uid": uid})

    github_access_token = settings.GITHUB_ACCESS_TOKEN
    if user_settings and user_settings.get("github_access_token"):
        github_access_token = user_settings.get("github_access_token")

    # 2. Make authenticated request to GitHub API to fetch raw .diff
    headers = {
        "Accept": "application/vnd.github.v3.diff",
    }
    if github_access_token:
        headers["Authorization"] = f"Bearer {github_access_token}"

    async with httpx.AsyncClient(timeout=30) as client:
        url = f"https://api.github.com/repos/{owner}/{repo}/pulls/{pull_number}"
        try:
            resp = await client.get(url, headers=headers)
            if resp.status_code == 404:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="GitHub Pull Request not found or access denied."
                )
            resp.raise_for_status()
            diff_content = resp.text
        except HTTPException:
            raise
        except httpx.HTTPStatusError as exc:
            logger.exception("GitHub API error: %s", exc)
            raise HTTPException(
                status_code=exc.response.status_code,
                detail=f"GitHub API error: {exc.response.text}"
            )
        except Exception as exc:
            logger.exception("Failed to fetch PR diff: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to fetch PR diff: {exc}"
            )

    if not diff_content.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The PR diff is empty."
        )

    # 3. Pass raw diff string to existing LLM review function
    llm = get_llm_service(request.preferred_model, api_key=api_key)
    t0 = time.perf_counter()
    try:
        analysis: dict = await llm.analyze_code(diff_content, "diff")
    except InvalidAPIKeyError:
        raise
    except Exception as exc:
        logger.exception("LLM analyze_code failed for PR diff (model=%s)", request.preferred_model)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"AI analysis failed: {sanitize_key_from_message(str(exc), api_key)}",
        )
    response_time_ms = round((time.perf_counter() - t0) * 1000)

    bugs = analysis.get("bugs", [])
    security = analysis.get("security_issues", [])
    perf = analysis.get("performance_tips", [])
    clean = analysis.get("clean_code_suggestions", [])
    severity = analysis.get("severity_level", "info")

    # 4. Persist to MongoDB database
    try:
        review_data = {
            "uid": current_user["uid"],
            "repository_name": f"{owner}/{repo}",
            "file_name": f"PR #{pull_number} Diff",
            "code_snippet": diff_content[:10000],  # store first 10k chars to fit safely
            "ai_model_used": request.preferred_model,
            "metadataJson": analysis,
            "severity_level": severity,
            "status": "completed",
            "language": "diff",
            "response_time_ms": response_time_ms,
        }
        result = await db.reviews.insert_one(review_data)
        review_id = str(result.inserted_id)
    except Exception as exc:
        logger.error("Failed to persist PR review to database: %s", exc)
        review_id = None

    await record_review_insight(
        db,
        uid=uid,
        source="pr",
        model=request.preferred_model,
        language="diff",
        repository_name=f"{owner}/{repo}",
        file_name=None,
        findings_payload=analysis,
        review_id=review_id,
    )

    return ReviewResponse(
        id=review_id,
        bugs=bugs,
        security_issues=security,
        performance_tips=perf,
        clean_code_suggestions=clean,
        severity_level=severity,
    )
