import os
import re
import sys
import traceback
from pathlib import Path
from fastapi import FastAPI
from fastapi.responses import JSONResponse

# Add backend/ to sys.path so `app.*` imports resolve in Vercel Python serverless runtime
_BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))


def _scrub_message(raw: str) -> str:
    return re.sub(r"[a-zA-Z0-9+.-]+://[^\s'\"]+", "<redacted-url>", raw)[:300]


# Top-level FastAPI instance so Vercel's Python builder statically detects `app`
app = FastAPI(title="MediVoice AI", docs_url=None, redoc_url=None, openapi_url=None)


def _attach_backend_or_diagnostic() -> None:
    try:
        from app.main import app as backend_app  # noqa: E402

        app.mount("/", backend_app)
    except Exception as startup_exc:  # pragma: no cover - diagnostic fallback for serverless cold-start
        tb = traceback.extract_tb(startup_exc.__traceback__)
        last = tb[-1] if tb else None
        err_payload = {
            "status": "startup_error",
            "error_type": type(startup_exc).__name__,
            "message": _scrub_message(str(startup_exc)),
            "file": Path(last.filename).name if last else None,
            "line": last.lineno if last else None,
            "vercel": bool(os.getenv("VERCEL")),
            "env_flags": {
                "ENVIRONMENT": (os.getenv("ENVIRONMENT") or "unset"),
                "has_DATABASE_URL": bool((os.getenv("DATABASE_URL") or "").strip()),
                "has_MEDIVOICE_AUTH_SECRET": bool((os.getenv("MEDIVOICE_AUTH_SECRET") or "").strip()),
                "has_GEMINI_API_KEY": bool((os.getenv("GEMINI_API_KEY") or "").strip()),
                "GEMINI_ENABLE_FALLBACK": (os.getenv("GEMINI_ENABLE_FALLBACK") or "unset"),
            },
        }

        @app.api_route("/{full_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
        def _startup_diagnostic(full_path: str = ""):
            return JSONResponse(status_code=500, content=err_payload)


_attach_backend_or_diagnostic()
