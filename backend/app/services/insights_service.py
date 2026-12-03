"""Service helpers for validating, persisting, and aggregating Code Health Insights."""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from bson import ObjectId
from motor.motor_asyncio import AsyncIOMotorDatabase
from pydantic import ValidationError

from app.schemas.insights import (
    AnalysisStatus,
    CategoryCounts,
    CodeHealthInsightsResponse,
    FindingItem,
    HotspotItem,
    InsightCategory,
    InsightSeverity,
    RecurringIssue,
    ReviewSource,
    SeverityCounts,
    StructuredFindingsPayload,
    TrendPoint,
)

logger = logging.getLogger(__name__)

_SEVERITY_WEIGHT: dict[InsightSeverity, int] = {
    "critical": 4,
    "high": 3,
    "medium": 2,
    "low": 1,
}

_PR_DIFF_FILE_RE = re.compile(r"^PR\s+#\d+\s+Diff$", re.IGNORECASE)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: Any) -> Optional[datetime]:
    """Normalize datetimes (or ISO strings) to timezone-aware UTC."""
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
        except ValueError:
            return None
    return None


def _doc_timestamp(doc: dict[str, Any]) -> Optional[datetime]:
    """Extract a UTC timestamp from `created_at` or ObjectId `_id`."""
    ts = _as_utc(doc.get("created_at"))
    if ts is not None:
        return ts
    obj_id = doc.get("_id")
    if isinstance(obj_id, ObjectId):
        return _as_utc(obj_id.generation_time)
    if isinstance(obj_id, str) and ObjectId.is_valid(obj_id):
        return _as_utc(ObjectId(obj_id).generation_time)
    return None


def _clean_optional_name(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    cleaned = value.strip()
    if not cleaned or cleaned.lower() == "unknown":
        return None
    return cleaned[:260]


def _clean_source_file_name(value: Optional[str]) -> Optional[str]:
    cleaned = _clean_optional_name(value)
    if not cleaned or _PR_DIFF_FILE_RE.match(cleaned):
        return None
    return cleaned


def _strip_json_fences(raw_text: str) -> str:
    cleaned = raw_text.strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    elif cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    return cleaned.strip()


def parse_structured_findings(
    raw_payload: Any,
    fallback_file: Optional[str] = None,
) -> tuple[AnalysisStatus, list[FindingItem]]:
    """Strictly validate LLM-returned structured findings.

    Returns ``("analyzed", findings)`` when ``raw_payload`` contains a valid
    ``findings`` list conforming to ``FindingItem``.
    Returns ``("not_analyzed", [])`` on any missing, malformed, or invalid payload.
    Never invents findings.
    """
    payload_obj: Any = raw_payload
    if isinstance(payload_obj, str):
        stripped = _strip_json_fences(payload_obj)
        if not stripped:
            return "not_analyzed", []
        try:
            payload_obj = json.loads(stripped)
        except json.JSONDecodeError:
            return "not_analyzed", []

    if not isinstance(payload_obj, dict) or "findings" not in payload_obj:
        return "not_analyzed", []

    try:
        validated = StructuredFindingsPayload.model_validate(payload_obj)
    except ValidationError:
        return "not_analyzed", []

    known_file = _clean_source_file_name(fallback_file)
    normalized_findings: list[FindingItem] = []
    for item in validated.findings:
        if item.file is None and known_file is not None:
            normalized_findings.append(item.model_copy(update={"file": known_file}))
        else:
            normalized_findings.append(item)
    return "analyzed", normalized_findings


async def record_review_insight(
    db: AsyncIOMotorDatabase,
    *,
    uid: str,
    source: ReviewSource,
    model: str,
    language: str,
    repository_name: Optional[str] = None,
    file_name: Optional[str] = None,
    findings_payload: Any = None,
    review_id: Optional[str] = None,
    created_at: Optional[datetime] = None,
) -> Optional[str]:
    """Validate findings and persist an insight record in ``db.review_insights``.

    Never stores pasted source code or diff contents.
    """
    clean_file = _clean_source_file_name(file_name)
    analysis_status, findings = parse_structured_findings(
        findings_payload,
        fallback_file=clean_file,
    )

    doc: dict[str, Any] = {
        "uid": uid,
        "source": source,
        "model": model,
        "language": language,
        "repository_name": _clean_optional_name(repository_name),
        "file_name": clean_file,
        "analysis_status": analysis_status,
        "findings": [item.model_dump() for item in findings],
        "created_at": _as_utc(created_at) or _utc_now(),
    }
    if review_id is not None:
        doc["review_id"] = review_id

    try:
        result = await db.review_insights.insert_one(doc)
        return str(result.inserted_id)
    except Exception as exc:
        logger.error("Failed to persist review insight (uid=%s, source=%s): %s", uid, source, exc)
        return None


async def extract_and_record_stream_insight(
    db: AsyncIOMotorDatabase,
    *,
    llm: Any,
    uid: str,
    model: str,
    language: str,
    review_text: str,
    repository_name: Optional[str] = None,
    file_name: Optional[str] = None,
    source: ReviewSource = "snippet",
) -> Optional[str]:
    """Extract structured findings after a streaming review completes and save metadata."""
    if not review_text.strip():
        return None

    raw_findings: Any = None
    try:
        raw_findings = await llm.extract_findings(
            review_text,
            language,
            file_name=file_name,
        )
    except Exception as exc:
        logger.warning(
            "Structured findings extraction failed (uid=%s, source=%s, model=%s): %s",
            uid,
            source,
            model,
            exc,
        )

    return await record_review_insight(
        db,
        uid=uid,
        source=source,
        model=model,
        language=language,
        repository_name=repository_name,
        file_name=file_name,
        findings_payload=raw_findings,
    )


def _date_window(days: int, now: Optional[datetime] = None) -> tuple[datetime, datetime, list[str]]:
    current = _as_utc(now) or _utc_now()
    start_dt = (current - timedelta(days=days - 1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    end_dt = current
    dates = [
        (start_dt + timedelta(days=offset)).strftime("%Y-%m-%d")
        for offset in range(days)
    ]
    return start_dt, end_dt, dates


async def compute_code_health_insights(
    db: AsyncIOMotorDatabase,
    *,
    uid: str,
    days: int,
    now: Optional[datetime] = None,
) -> CodeHealthInsightsResponse:
    """Aggregate Code Health Insights strictly scoped to ``uid`` and ``days``."""
    start_dt, end_dt, window_dates = _date_window(days, now=now)

    insight_docs = await db.review_insights.find({"uid": uid}).to_list(length=None)
    legacy_review_docs = await db.reviews.find({"uid": uid}).to_list(length=None)

    seen_review_ids: set[str] = {
        str(doc["review_id"])
        for doc in insight_docs
        if doc.get("review_id") is not None
    }

    category_totals: dict[InsightCategory, int] = {
        "bug": 0,
        "security": 0,
        "performance": 0,
        "maintainability": 0,
        "style": 0,
    }
    severity_totals: dict[InsightSeverity, int] = {
        "critical": 0,
        "high": 0,
        "medium": 0,
        "low": 0,
    }
    daily_buckets: dict[str, dict[str, int]] = {
        day: {
            "critical": 0,
            "high": 0,
            "medium": 0,
            "low": 0,
            "total": 0,
            "analyzed_reviews": 0,
        }
        for day in window_dates
    }

    recurring_map: dict[tuple[str, InsightCategory], dict[str, Any]] = {}
    hotspot_map: dict[tuple[str, str], dict[str, int]] = {}

    analyzed_reviews_count = 0
    unanalyzed_reviews_count = 0
    total_findings_count = 0

    def _in_window(ts: Optional[datetime]) -> bool:
        if ts is None:
            return False
        return start_dt <= ts <= end_dt

    for doc in insight_docs:
        ts = _doc_timestamp(doc)
        if not _in_window(ts):
            continue

        if doc.get("analysis_status") != "analyzed" or not isinstance(doc.get("findings"), list):
            unanalyzed_reviews_count += 1
            continue

        try:
            findings = [FindingItem.model_validate(item) for item in doc["findings"]]
        except ValidationError:
            unanalyzed_reviews_count += 1
            continue

        analyzed_reviews_count += 1
        day_key = ts.strftime("%Y-%m-%d")  # type: ignore[union-attr]
        if day_key in daily_buckets:
            daily_buckets[day_key]["analyzed_reviews"] += 1

        doc_file = _clean_source_file_name(doc.get("file_name"))
        doc_repo = _clean_optional_name(doc.get("repository_name"))

        for finding in findings:
            total_findings_count += 1
            category_totals[finding.category] += 1
            severity_totals[finding.severity] += 1

            if day_key in daily_buckets:
                daily_buckets[day_key][finding.severity] += 1
                daily_buckets[day_key]["total"] += 1

            # Recurring issue key: normalized title + category
            issue_key = (finding.title.lower(), finding.category)
            existing_issue = recurring_map.get(issue_key)
            if existing_issue is None:
                recurring_map[issue_key] = {
                    "title": finding.title,
                    "category": finding.category,
                    "severity": finding.severity,
                    "count": 1,
                }
            else:
                existing_issue["count"] += 1
                if _SEVERITY_WEIGHT[finding.severity] > _SEVERITY_WEIGHT[existing_issue["severity"]]:
                    existing_issue["severity"] = finding.severity

            # Hotspot attribution: prefer concrete file path, else repository name
            target_file = _clean_source_file_name(finding.file) or doc_file
            hotspot_key: Optional[tuple[str, str]] = None
            if target_file:
                hotspot_key = ("file", target_file)
            elif doc_repo:
                hotspot_key = ("repository", doc_repo)

            if hotspot_key is not None:
                hotspot_stats = hotspot_map.setdefault(
                    hotspot_key,
                    {"findings_count": 0, "critical_high_count": 0},
                )
                hotspot_stats["findings_count"] += 1
                if finding.severity in ("critical", "high"):
                    hotspot_stats["critical_high_count"] += 1

    # Old/legacy db.reviews docs not linked to db.review_insights:
    # never crash and never count them as clean/analyzed when they lack validated findings.
    for legacy_doc in legacy_review_docs:
        legacy_id = legacy_doc.get("_id")
        if legacy_id is not None and str(legacy_id) in seen_review_ids:
            continue
        ts = _doc_timestamp(legacy_doc)
        if not _in_window(ts):
            continue
        unanalyzed_reviews_count += 1

    trend = [
        TrendPoint(date=day, **daily_buckets[day])
        for day in window_dates
    ]

    sorted_issues = sorted(
        recurring_map.values(),
        key=lambda item: (
            -_SEVERITY_WEIGHT[item["severity"]],
            -item["count"],
            item["title"].lower(),
        ),
    )
    top_recurring_issues = [
        RecurringIssue(**item) for item in sorted_issues[:5]
    ]

    sorted_hotspots = sorted(
        hotspot_map.items(),
        key=lambda kv: (
            -kv[1]["findings_count"],
            -kv[1]["critical_high_count"],
            kv[0][1].lower(),
        ),
    )
    top_hotspots = [
        HotspotItem(
            name=name,
            kind=kind,  # type: ignore[arg-type]
            findings_count=stats["findings_count"],
            critical_high_count=stats["critical_high_count"],
        )
        for (kind, name), stats in sorted_hotspots[:5]
    ]

    return CodeHealthInsightsResponse(
        days=days,
        analyzed_reviews_count=analyzed_reviews_count,
        unanalyzed_reviews_count=unanalyzed_reviews_count,
        total_findings_count=total_findings_count,
        counts_by_category=CategoryCounts(**category_totals),
        counts_by_severity=SeverityCounts(**severity_totals),
        trend=trend,
        top_recurring_issues=top_recurring_issues,
        top_hotspots=top_hotspots,
    )
