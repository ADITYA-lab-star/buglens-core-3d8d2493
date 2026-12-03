"""Code Health Insights analytics endpoints scoped by authenticated user."""

from fastapi import APIRouter, Depends, HTTPException, Query
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.api.dependencies.auth import get_firebase_user
from app.db.mongo import get_mongo_db
from app.schemas.insights import CodeHealthInsightsResponse
from app.services.insights_service import compute_code_health_insights

router = APIRouter()


@router.get("/insights", response_model=CodeHealthInsightsResponse)
async def get_code_health_insights(
    days: int = Query(
        default=30,
        description="Lookback window in days (7, 30, or 90).",
    ),
    db: AsyncIOMotorDatabase = Depends(get_mongo_db),
    current_user: dict = Depends(get_firebase_user),
) -> CodeHealthInsightsResponse:
    """Return aggregated Code Health Insights for the signed-in user."""
    if days not in (7, 30, 90):
        raise HTTPException(
            status_code=422,
            detail="Query parameter 'days' must be one of: 7, 30, 90.",
        )
    return await compute_code_health_insights(
        db,
        uid=current_user["uid"],
        days=days,
    )
