"""Pydantic schemas for Code Health Insights and structured review findings."""

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

InsightCategory = Literal[
    "bug",
    "security",
    "performance",
    "maintainability",
    "style",
]
InsightSeverity = Literal["critical", "high", "medium", "low"]
ReviewSource = Literal["snippet", "pr", "analyze"]
AnalysisStatus = Literal["analyzed", "not_analyzed"]
InsightsDays = Literal[7, 30, 90]


class FindingItem(BaseModel):
    """Single validated code health finding extracted from an AI code review."""

    category: InsightCategory
    severity: InsightSeverity
    title: str = Field(..., min_length=1, max_length=160)
    file: Optional[str] = Field(default=None, max_length=260)

    @field_validator("category", mode="before")
    @classmethod
    def _normalize_category(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator("severity", mode="before")
    @classmethod
    def _normalize_severity(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator("title", mode="before")
    @classmethod
    def _normalize_title(cls, value: object) -> object:
        if not isinstance(value, str):
            raise ValueError("title must be a string")
        cleaned = " ".join(value.strip().split())
        if not cleaned:
            raise ValueError("title cannot be empty")
        return cleaned[:160]

    @field_validator("file", mode="before")
    @classmethod
    def _normalize_file(cls, value: object) -> Optional[str]:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("file must be a string or null")
        cleaned = value.strip()
        if not cleaned or cleaned.lower() == "unknown":
            return None
        return cleaned[:260]


class StructuredFindingsPayload(BaseModel):
    """Validated top-level findings payload returned by an LLM."""

    findings: list[FindingItem]


class ReviewInsightRecord(BaseModel):
    """Stored document model for db.review_insights (metadata + findings, no code)."""

    uid: str
    source: ReviewSource
    model: str
    language: str
    repository_name: Optional[str] = None
    file_name: Optional[str] = None
    analysis_status: AnalysisStatus
    findings: list[FindingItem] = Field(default_factory=list)
    created_at: datetime
    review_id: Optional[str] = None


class CategoryCounts(BaseModel):
    bug: int = 0
    security: int = 0
    performance: int = 0
    maintainability: int = 0
    style: int = 0


class SeverityCounts(BaseModel):
    critical: int = 0
    high: int = 0
    medium: int = 0
    low: int = 0


class TrendPoint(BaseModel):
    date: str
    critical: int = 0
    high: int = 0
    medium: int = 0
    low: int = 0
    total: int = 0
    analyzed_reviews: int = 0


class RecurringIssue(BaseModel):
    title: str
    category: InsightCategory
    severity: InsightSeverity
    count: int


class HotspotItem(BaseModel):
    name: str
    kind: Literal["file", "repository"]
    findings_count: int
    critical_high_count: int


class CodeHealthInsightsResponse(BaseModel):
    days: int
    analyzed_reviews_count: int
    unanalyzed_reviews_count: int
    total_findings_count: int
    counts_by_category: CategoryCounts
    counts_by_severity: SeverityCounts
    trend: list[TrendPoint]
    top_recurring_issues: list[RecurringIssue]
    top_hotspots: list[HotspotItem]
