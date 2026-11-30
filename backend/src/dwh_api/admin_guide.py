"""Download of the administrator guide (docs/overview/DWH_ADMIN_GUIDE.pdf) for SUPERADMIN / ADMIN.

The PDF is part of the release (the repository), so the button in "Administration" always gives the guide of the
installed release. Only administrators: the guide names server paths and commands.
"""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from dwh_api.auth import AuthState
from dwh_api.server_load import require_server_admin

GUIDE = Path(__file__).resolve().parents[3] / "docs" / "overview" / "DWH_ADMIN_GUIDE.pdf"

router = APIRouter(prefix="/api/admin", tags=["admin-guide"])


@router.get("/admin-guide")
def admin_guide(_state: AuthState = Depends(require_server_admin)) -> FileResponse:
    if not GUIDE.is_file():
        raise HTTPException(status_code=404, detail="The administrator guide is not in this release")
    return FileResponse(GUIDE, media_type="application/pdf", filename="DWH_ADMIN_GUIDE.pdf")
