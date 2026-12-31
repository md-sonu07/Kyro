from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional, Dict, Any
from app.commands.router import command_router
from app.core.activity_log import activity_log
from app.core.logging import logger

router = APIRouter(prefix="/commands", tags=["commands"])

class CommandRequest(BaseModel):
    text: str
    provider: Optional[str] = None
    skip_ai_generation: bool = False

@router.post("/execute")
async def execute_command(request: CommandRequest):
    """Execute a desktop command or AI query at high speed."""
    if not request.text.strip():
        raise HTTPException(status_code=400, detail="Command text cannot be empty")

    result = await command_router.execute(
        request.text,
        provider_name=request.provider,
        skip_ai_generation=request.skip_ai_generation,
    )
    if not (request.skip_ai_generation and result.intent_type.value == "AI_QUERY"):
        activity_log.record(
            category="command",
            action=result.action_executed or result.intent_type.value,
            summary=request.text.strip(),
            provider="command_router",
            status="ok" if result.success else "error",
            latency_ms=result.execution_time_ms,
            details={
                "intent": result.intent_type.value,
                "response": result.text_response[:140],
            },
        )
    return result.model_dump()

@router.post("/parse")
async def parse_command_intent(request: CommandRequest):
    """Parse the intent of a voice/text command without running it."""
    if not request.text.strip():
        raise HTTPException(status_code=400, detail="Command text cannot be empty")

    parsed = command_router.parse_intent(request.text)
    return parsed.model_dump()
