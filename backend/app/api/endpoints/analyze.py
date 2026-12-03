"""
/api/v1/analyze — proactive, pre-commit snippet review endpoints.

POST /snippet  → streams an AI code review as Server-Sent Events.
"""

import json
import logging

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.api.dependencies.auth import get_firebase_user
from app.db.mongo import get_mongo_db
from app.schemas.review import ReviewRequest
from app.services.api_key_resolver import (
    InvalidAPIKeyError,
    resolve_user_api_key,
    sanitize_key_from_message,
)
from app.services.insights_service import extract_and_record_stream_insight
from app.services.llm_factory import get_llm_service

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/snippet")
async def analyze_snippet(
    request: ReviewRequest,
    db: AsyncIOMotorDatabase = Depends(get_mongo_db),
    current_user: dict = Depends(get_firebase_user),
) -> StreamingResponse:
    """Stream a real-time AI code review for a pasted snippet.

    Accepts the same ``ReviewRequest`` body as the reviews router.
    Emits Server-Sent Events so the browser can render tokens progressively.

    SSE event types:
        token  — one text chunk of the markdown review
        done   — stream finished (empty data field)
        error  — fatal error; data contains the human-readable message
    """
    _, api_key = await resolve_user_api_key(db, current_user["uid"], request.preferred_model)
    llm = get_llm_service(request.preferred_model, api_key=api_key)

    async def _sse_generator():
        chunks: list[str] = []
        stream_failed = False
        try:
            async for token in llm.stream_analysis(request.code, request.language):
                chunks.append(token)
                # Newlines inside the data field break the SSE framing —
                # escape them so each SSE message stays on a single line.
                safe_token = token.replace("\\", "\\\\").replace("\n", "\\n")
                yield f"event: token\ndata: {safe_token}\n\n"
        except InvalidAPIKeyError as exc:
            stream_failed = True
            payload = json.dumps(
                {"code": exc.code, "provider": exc.provider, "message": exc.message}
            )
            yield f"event: error\ndata: {payload}\n\n"
        except Exception as exc:
            stream_failed = True
            logger.exception(
                "SSE stream_analysis error (model=%s, user=%s)",
                request.preferred_model,
                current_user.get("uid", "unknown"),
            )
            yield f"event: error\ndata: {sanitize_key_from_message(str(exc), api_key)}\n\n"
        finally:
            if not stream_failed and chunks:
                await extract_and_record_stream_insight(
                    db,
                    llm=llm,
                    uid=current_user["uid"],
                    model=request.preferred_model,
                    language=request.language,
                    review_text="".join(chunks),
                    repository_name=request.repository_name,
                    file_name=request.file_name,
                    source="snippet",
                )
            yield "event: done\ndata: \n\n"

    return StreamingResponse(
        _sse_generator(),
        media_type="text/event-stream",
        headers={
            # Prevent any proxy / CDN from buffering the stream
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
