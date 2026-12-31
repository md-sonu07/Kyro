from typing import Optional
from fastapi import APIRouter, Query
from app.core.activity_log import activity_log

router = APIRouter(prefix="/logs", tags=["logs"])


@router.get("")
async def get_logs(
    category: Optional[str] = Query(default=None),
    status: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
):
    """Fetch recent activity, AI, voice, command, and model logs."""
    entries = activity_log.list_entries(category=category, status=status, query=q, limit=limit)
    return {
        "logs": [e.model_dump() for e in entries],
        "total": activity_log.count(),
    }


@router.delete("")
async def clear_logs():
    """Clear stored activity logs."""
    activity_log.clear()
    return {"status": "cleared"}
