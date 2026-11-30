
import os
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import get_db

from app.api.v1.auth import router as auth_router
from app.api.v1.hospitals import router as hospitals_router
from app.api.v1.doctors import router as doctors_router
from app.api.v1.appointments import router as appointments_router
from app.api.v1.lab_orders import router as lab_orders_router
from app.api.v1.insurance import router as insurance_router
from app.api.v1.maintenance import router as maintenance_router
from app.api.v1.workflow import router as workflow_router
from app.api.v1.agent import router as agent_router
from app.api.v1.voice import router as voice_router

api_router = APIRouter()

api_router.include_router(auth_router)
api_router.include_router(hospitals_router)
api_router.include_router(doctors_router)
api_router.include_router(appointments_router)
api_router.include_router(lab_orders_router)
api_router.include_router(insurance_router)
api_router.include_router(maintenance_router)
api_router.include_router(workflow_router)
api_router.include_router(agent_router)
api_router.include_router(voice_router)


@api_router.get("/health", tags=["Health"])
def api_health(db: Session = Depends(get_db)):
    """Database-aware healthcheck under /api/v1/health (never exposes secrets or DSNs)."""
    dialect = db.bind.dialect.name if db.bind is not None else "unknown"
    is_vercel = bool(os.getenv("VERCEL"))
    has_db_url = bool((os.getenv("DATABASE_URL") or "").strip())
    try:
        db.execute(text("SELECT 1"))
        doctor_count = db.execute(text("SELECT COUNT(*) FROM doctors")).scalar()
        return {
            "status": "healthy",
            "database": "connected",
            "dialect": dialect,
            "database_url_configured": has_db_url,
            "vercel": is_vercel,
            "doctors_count": int(doctor_count or 0),
        }
    except Exception as exc:
        err_type = type(exc).__name__
        err_msg = str(exc).lower()
        if not has_db_url and is_vercel:
            hint = "DATABASE_URL environment variable is not set in Vercel."
        elif "no such table" in err_msg or "does not exist" in err_msg:
            hint = "Required database tables are missing; verify DATABASE_URL and Alembic migrations."
        elif "network is unreachable" in err_msg or "could not translate host name" in err_msg or "timeout" in err_msg:
            hint = "Cannot reach PostgreSQL host; use the IPv4-compatible Supabase Pooler URL (port 6543 or 5432) with sslmode=require."
        else:
            hint = "Database query failed; verify Supabase pooler URL, credentials, and sslmode=require."
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "database": "error",
                "dialect": dialect,
                "database_url_configured": has_db_url,
                "vercel": is_vercel,
                "error_type": err_type,
                "hint": hint,
            },
        )


