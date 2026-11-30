import os
import re
import sys
import traceback
from pathlib import Path

# Add backend/ to sys.path so `app.*` imports resolve in Vercel Python serverless runtime
_BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))


def _scrub_message(raw: str) -> str:
    # Never expose connection strings, tokens, or URLs with credentials
    return re.sub(r"[a-zA-Z0-9+.-]+://[^\s'\"]+", "<redacted-url>", raw)[:300]


try:
    from app.main import app  # noqa: E402, F401
except Exception as _startup_exc:  # pragma: no cover - diagnostic fallback for serverless cold-start
    from fastapi import FastAPI
    from fastapi.responses import JSONResponse

    _tb = traceback.extract_tb(_startup_exc.__traceback__)
    _last = _tb[-1] if _tb else None
    _err_payload = {
        "status": "startup_error",
        "error_type": type(_startup_exc).__name__,
        "message": _scrub_message(str(_startup_exc)),
        "file": Path(_last.filename).name if _last else None,
        "line": _last.lineno if _last else None,
        "vercel": bool(os.getenv("VERCEL")),
        "env_flags": {
            "ENVIRONMENT": (os.getenv("ENVIRONMENT") or "unset"),
            "has_DATABASE_URL": bool((os.getenv("DATABASE_URL") or "").strip()),
            "has_MEDIVOICE_AUTH_SECRET": bool((os.getenv("MEDIVOICE_AUTH_SECRET") or "").strip()),
            "has_GEMINI_API_KEY": bool((os.getenv("GEMINI_API_KEY") or "").strip()),
            "GEMINI_ENABLE_FALLBACK": (os.getenv("GEMINI_ENABLE_FALLBACK") or "unset"),
        },
    }

    app = FastAPI(title="MediVoice AI - Startup Diagnostic")

    @app.api_route("/{full_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
    def _startup_diagnostic(full_path: str = ""):
        return JSONResponse(status_code=500, content=_err_payload)
