from dotenv import load_dotenv
load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.core.logging import logger
from app.api.routes import system, chat, agent, browser, voice, commands, models, logs, computer
from app.api import websocket

app = FastAPI(
    title=settings.app_name,
    version=settings.version,
    description="Kyro Autonomous AI Desktop Agent Backend",
    debug=settings.debug,
)

# Restrict CORS to local dev servers and packaged Electron renderer (file:// sends Origin: null)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "null",
    ],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

# Include API Routers
app.include_router(system.router, prefix="/api")
app.include_router(commands.router, prefix="/api")
app.include_router(chat.router, prefix="/api")
app.include_router(agent.router, prefix="/api")
app.include_router(browser.router, prefix="/api")
app.include_router(voice.router, prefix="/api")
app.include_router(models.router, prefix="/api")
app.include_router(logs.router, prefix="/api")
app.include_router(computer.router, prefix="/api")
app.include_router(websocket.router)

@app.get("/")
async def root():
    return {
        "app": "Kyro",
        "status": "online",
        "version": settings.version,
        "docs_url": "/docs",
        "health_check": "/api/system/health"
    }

@app.get("/health")
async def root_health():
    return {
        "status": "ok",
        "app": "Kyro"
    }

if __name__ == "__main__":
    import sys
    import uvicorn
    is_frozen = bool(getattr(sys, "frozen", False))
    logger.info(f"Starting {settings.app_name} on {settings.host}:{settings.port} (frozen={is_frozen})")
    if is_frozen:
        uvicorn.run(app, host=settings.host, port=settings.port, reload=False)
    else:
        uvicorn.run("app.main:app", host=settings.host, port=settings.port, reload=True)
