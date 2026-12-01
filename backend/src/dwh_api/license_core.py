"""I25: license of DWH -- format, signature, server fingerprint and stages (plan
docs/DWH_I25_LICENSING_PLAN_APPROVED_20261130.md).

Pure logic without FastAPI: used by the API (dwh_api.license_admin) and by the dispatcher (stage 3 stops loads).

The license file is JSON:
    {"format": "DWH-LICENSE-1", "license": {...fields...}, "signature": "<base64 Ed25519>"}
The signature covers the canonical JSON of "license" (sorted keys, no spaces, UTF-8). The public key is part of
the release (license_public_key.pem next to this module); the private key exists only on the PC of the vendor.

Stages after the end of the license (R2 with the addition of the user, 30.11.2026):
    OK          more than 30 days left
    WARNING     30 days or less left (administrators see a warning)
    GRACE       days 1-14 after the end: everything works
    RESTRICTED  days 15-28: settings are locked, loads keep running (manual run allowed, R2' = A)
    STOPPED     from day 29: settings locked, loads are not started
Without a valid license (R5 = A): TRIAL for 30 days from the first start of a release with I25, then RESTRICTED
for 14 days, then STOPPED. A license that does not verify any more (other server, changed file) counts as none.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

FORMAT = "DWH-LICENSE-1"
FIELDS = ("license_no", "customer", "issued_at", "valid_from", "valid_until", "max_users", "server_fingerprint")
MAX_DOCUMENT = 20000

WARNING_DAYS = 30
GRACE_DAYS = 14
RESTRICTED_DAYS = 14
TRIAL_DAYS = 30

PUBLIC_KEY_FILE = Path(__file__).with_name("license_public_key.pem")
MACHINE_ID_FILE = Path("/etc/machine-id")


class LicenseError(ValueError):
    """A license that cannot be accepted; code is a short technical reason (LICENSE_*)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message


@dataclass(frozen=True)
class License:
    license_no: str
    customer: str
    issued_at: date
    valid_from: date
    valid_until: date
    max_users: int
    server_fingerprint: str


@dataclass(frozen=True)
class Status:
    stage: str                      # TRIAL, OK, WARNING, GRACE, RESTRICTED, STOPPED
    licensed: bool
    valid_until: date | None
    next_stage: str | None
    next_stage_date: date | None
    days_left: int | None           # days until the end of the license or the trial (negative after it)
    license: License | None = None
    problem: str | None = None      # why an installed license is not valid (LICENSE_*), None when valid or absent
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def config_locked(self) -> bool:
        return self.stage in ("RESTRICTED", "STOPPED")

    @property
    def loads_stopped(self) -> bool:
        return self.stage == "STOPPED"


def canonical(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def public_key_path() -> Path:
    override = os.environ.get("DWH_LICENSE_PUBLIC_KEY_FILE", "").strip()
    return Path(override) if override else PUBLIC_KEY_FILE


def load_public_key():
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    from cryptography.hazmat.primitives.serialization import load_pem_public_key

    path = public_key_path()
    if not path.is_file():
        raise LicenseError("LICENSE_NO_PUBLIC_KEY", "the release has no public key of the vendor")
    key = load_pem_public_key(path.read_bytes())
    if not isinstance(key, Ed25519PublicKey):
        raise LicenseError("LICENSE_NO_PUBLIC_KEY", "the public key of the release is not Ed25519")
    return key


def server_fingerprint() -> str:
    """SHA-256 of /etc/machine-id (R3 = A)."""
    override = os.environ.get("DWH_MACHINE_ID_FILE", "").strip()
    path = Path(override) if override else MACHINE_ID_FILE
    try:
        machine_id = path.read_text(encoding="ascii").strip()
    except OSError as exc:
        raise LicenseError("LICENSE_NO_MACHINE_ID", f"{path} cannot be read") from exc
    if not machine_id:
        raise LicenseError("LICENSE_NO_MACHINE_ID", f"{path} is empty")
    return hashlib.sha256(machine_id.encode("ascii")).hexdigest()


def _date(payload: dict[str, Any], name: str) -> date:
    value = payload.get(name)
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise LicenseError("LICENSE_FORMAT", f"{name} is not a date") from exc


def parse(document: str) -> License:
    """Check the format and the signature; return the fields. Does not check the server or the dates."""
    if not isinstance(document, str) or not document.strip():
        raise LicenseError("LICENSE_FORMAT", "the file is empty")
    if len(document) > MAX_DOCUMENT:
        raise LicenseError("LICENSE_FORMAT", "the file is too large")
    try:
        data = json.loads(document)
    except ValueError as exc:
        raise LicenseError("LICENSE_FORMAT", "the file is not JSON") from exc
    if not isinstance(data, dict) or data.get("format") != FORMAT:
        raise LicenseError("LICENSE_FORMAT", "this is not a DWH license file")
    payload = data.get("license")
    if not isinstance(payload, dict) or set(payload) != set(FIELDS):
        raise LicenseError("LICENSE_FORMAT", "the license fields are incomplete or unknown")
    try:
        signature = base64.b64decode(str(data.get("signature", "")), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise LicenseError("LICENSE_SIGNATURE", "the signature is damaged") from exc

    from cryptography.exceptions import InvalidSignature

    try:
        load_public_key().verify(signature, canonical(payload))
    except InvalidSignature as exc:
        raise LicenseError("LICENSE_SIGNATURE", "the signature does not match: the file was changed or "
                           "issued with another key") from exc

    max_users = payload.get("max_users")
    if not isinstance(max_users, int) or isinstance(max_users, bool) or max_users < 1:
        raise LicenseError("LICENSE_FORMAT", "max_users must be a positive number")
    fingerprint = str(payload.get("server_fingerprint", "")).lower()
    if len(fingerprint) != 64 or any(ch not in "0123456789abcdef" for ch in fingerprint):
        raise LicenseError("LICENSE_FORMAT", "server_fingerprint must be 64 hex characters")
    license_no = str(payload.get("license_no", "")).strip()
    customer = str(payload.get("customer", "")).strip()
    if not license_no or len(license_no) > 100 or not customer or len(customer) > 300:
        raise LicenseError("LICENSE_FORMAT", "license_no or customer is empty or too long")
    lic = License(license_no=license_no, customer=customer, issued_at=_date(payload, "issued_at"),
                  valid_from=_date(payload, "valid_from"), valid_until=_date(payload, "valid_until"),
                  max_users=max_users, server_fingerprint=fingerprint)
    if lic.valid_until < lic.valid_from:
        raise LicenseError("LICENSE_FORMAT", "valid_until is before valid_from")
    return lic


def check_for_install(document: str, today: date, fingerprint: str) -> License:
    """All checks before installing: signature, this server, not expired."""
    lic = parse(document)
    if lic.server_fingerprint != fingerprint.lower():
        raise LicenseError("LICENSE_SERVER", "the license is issued for another server")
    if lic.valid_until < today:
        raise LicenseError("LICENSE_EXPIRED", f"the license ended on {lic.valid_until.isoformat()}")
    if lic.valid_from > today:
        raise LicenseError("LICENSE_NOT_YET", f"the license starts on {lic.valid_from.isoformat()}")
    return lic


def _stage_after(end: date, today: date, grace_days: int) -> tuple[str, str | None, date | None]:
    """Stage after the end date: grace (may be 0 days), then RESTRICTED, then STOPPED."""
    restricted_from = end + timedelta(days=grace_days + 1)
    stopped_from = restricted_from + timedelta(days=RESTRICTED_DAYS)
    if today < restricted_from:
        return "GRACE", "RESTRICTED", restricted_from
    if today < stopped_from:
        return "RESTRICTED", "STOPPED", stopped_from
    return "STOPPED", None, None


def compute_status(document: str | None, first_started_at: datetime | date | None, today: date,
                   fingerprint: str | None) -> Status:
    """Stage for today. fingerprint=None means it could not be read: an installed license is then not valid."""
    lic: License | None = None
    problem: str | None = None
    if document:
        try:
            lic = parse(document)
            if fingerprint is None or lic.server_fingerprint != fingerprint.lower():
                raise LicenseError("LICENSE_SERVER", "the license is issued for another server")
        except LicenseError as exc:
            lic, problem = None, exc.code

    if lic is not None:
        days_left = (lic.valid_until - today).days
        if today <= lic.valid_until:
            stage = "WARNING" if days_left < WARNING_DAYS else "OK"
            next_date = lic.valid_until + timedelta(days=1)
            return Status(stage, True, lic.valid_until, "GRACE", next_date, days_left, lic)
        stage, next_stage, next_date = _stage_after(lic.valid_until, today, GRACE_DAYS)
        return Status(stage, True, lic.valid_until, next_stage, next_date, days_left, lic)

    start = first_started_at.date() if isinstance(first_started_at, datetime) else (first_started_at or today)
    trial_end = start + timedelta(days=TRIAL_DAYS - 1)
    days_left = (trial_end - today).days
    if today <= trial_end:
        return Status("TRIAL", False, trial_end, "RESTRICTED", trial_end + timedelta(days=1), days_left,
                      problem=problem)
    stage, next_stage, next_date = _stage_after(trial_end, today, 0)  # no grace after the trial (R5 = A)
    return Status(stage, False, trial_end, next_stage, next_date, days_left, problem=problem)


def status_dict(status: Status) -> dict[str, Any]:
    lic = status.license
    return {
        "stage": status.stage,
        "licensed": status.licensed,
        "config_locked": status.config_locked,
        "loads_stopped": status.loads_stopped,
        "valid_until": status.valid_until.isoformat() if status.valid_until else None,
        "days_left": status.days_left,
        "next_stage": status.next_stage,
        "next_stage_date": status.next_stage_date.isoformat() if status.next_stage_date else None,
        "problem": status.problem,
        "license_no": lic.license_no if lic else None,
        "customer": lic.customer if lic else None,
        "max_users": lic.max_users if lic else None,
    }
