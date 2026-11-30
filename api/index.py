import os
import sys
from pathlib import Path

# Add backend/ to sys.path so `app.*` imports resolve in Vercel Python serverless runtime
_BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from app.main import app  # noqa: E402, F401
