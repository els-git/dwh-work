"""I25: keys of the vendor and DWH license files -- run on the PC of the vendor only (never on the DWH server).

  new-keypair --key-dir DIR
      Creates DIR/dwh_license_private.pem (encrypted with a passphrase asked twice; never put it in git or a release)
      and DIR/dwh_license_public.pem. The public key goes to the repository as
      backend/src/dwh_api/license_public_key.pem (it is not secret). Existing keys are never overwritten.
  issue --key-dir DIR --license-no N --customer C --until YYYY-MM-DD --users N --fingerprint F [--from YYYY-MM-DD]
        --out FILE
      Writes a signed license file (UTF-8 JSON). The passphrase of the private key is asked on the console.
      The fingerprint is shown on the screen "Administration -> License" of the server.
  show FILE
      Prints the fields of a license file and checks its signature with --public-key (default: the key of the
      repository).

Format (dwh_api.license_core): {"format": "DWH-LICENSE-1", "license": {...}, "signature": base64(Ed25519)}, the
signature covers the canonical JSON of "license" (sorted keys, no spaces, UTF-8).
"""
from __future__ import annotations

import argparse
import base64
import getpass
import json
import sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "backend" / "src"))

from dwh_api import license_core as lc  # noqa: E402

PRIVATE_NAME = "dwh_license_private.pem"
PUBLIC_NAME = "dwh_license_public.pem"


def _passphrase(confirm: bool) -> bytes:
    first = getpass.getpass("Passphrase of the private key: ")
    if confirm:
        if len(first) < 12:
            raise SystemExit("STOP: the passphrase must have at least 12 characters")
        if getpass.getpass("Repeat the passphrase: ") != first:
            raise SystemExit("STOP: the passphrases differ")
    return first.encode("utf-8")


def new_keypair(key_dir: Path, passphrase: bytes) -> tuple[Path, Path]:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    key_dir.mkdir(parents=True, exist_ok=True)
    private_path, public_path = key_dir / PRIVATE_NAME, key_dir / PUBLIC_NAME
    if private_path.exists() or public_path.exists():
        raise SystemExit(f"STOP: keys already exist in {key_dir}; they are never overwritten")
    key = Ed25519PrivateKey.generate()
    private_path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                               serialization.BestAvailableEncryption(passphrase)))
    public_path.write_bytes(key.public_key().public_bytes(serialization.Encoding.PEM,
                                                          serialization.PublicFormat.SubjectPublicKeyInfo))
    return private_path, public_path


def issue(key_dir: Path, passphrase: bytes, payload: dict) -> str:
    from cryptography.hazmat.primitives.serialization import load_pem_private_key

    key = load_pem_private_key((key_dir / PRIVATE_NAME).read_bytes(), password=passphrase)
    signature = base64.b64encode(key.sign(lc.canonical(payload))).decode("ascii")
    return json.dumps({"format": lc.FORMAT, "license": payload, "signature": signature}, ensure_ascii=False,
                      indent=2) + "\n"


def build_payload(args, today: date) -> dict:
    payload = {
        "license_no": args.license_no.strip(),
        "customer": args.customer.strip(),
        "issued_at": today.isoformat(),
        "valid_from": (args.valid_from or today).isoformat(),
        "valid_until": args.until.isoformat(),
        "max_users": int(args.users),
        "server_fingerprint": args.fingerprint.strip().lower(),
    }
    if len(payload["server_fingerprint"]) != 64:
        raise SystemExit("STOP: the fingerprint must have 64 characters (screen Administration -> License)")
    if payload["max_users"] < 1:
        raise SystemExit("STOP: --users must be at least 1")
    if args.until < (args.valid_from or today):
        raise SystemExit("STOP: --until is before the start")
    return payload


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("new-keypair")
    p.add_argument("--key-dir", type=Path, required=True)
    p = sub.add_parser("issue")
    p.add_argument("--key-dir", type=Path, required=True)
    p.add_argument("--license-no", required=True)
    p.add_argument("--customer", required=True)
    p.add_argument("--until", type=date.fromisoformat, required=True)
    p.add_argument("--from", dest="valid_from", type=date.fromisoformat)
    p.add_argument("--users", type=int, required=True)
    p.add_argument("--fingerprint", required=True)
    p.add_argument("--out", type=Path, required=True)
    p = sub.add_parser("show")
    p.add_argument("file", type=Path)
    p.add_argument("--public-key", type=Path)
    args = parser.parse_args(argv)

    if args.command == "new-keypair":
        private_path, public_path = new_keypair(args.key_dir, _passphrase(confirm=True))
        print(f"PRIVATE KEY: {private_path} (keep it and a copy on separate media; never in git)")
        print(f"PUBLIC KEY:  {public_path}")
        print(public_path.read_text(encoding="ascii"))
        print("KEYPAIR_RESULT: PASS")
        return 0
    if args.command == "issue":
        if args.out.exists():
            raise SystemExit(f"STOP: {args.out} already exists")
        payload = build_payload(args, date.today())
        args.out.write_text(issue(args.key_dir, _passphrase(confirm=False), payload), encoding="utf-8")
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        print(f"LICENSE FILE: {args.out}")
        print("LICENSE_RESULT: PASS")
        return 0
    if args.public_key:
        import os
        os.environ["DWH_LICENSE_PUBLIC_KEY_FILE"] = str(args.public_key)
    text = args.file.read_text(encoding="utf-8")
    try:
        lic = lc.parse(text)
    except lc.LicenseError as exc:
        print(f"LICENSE_CHECK: FAIL {exc.code}: {exc.message}")
        return 1
    for name in lc.FIELDS:
        print(f"{name}: {getattr(lic, name)}")
    print("LICENSE_CHECK: PASS (signature)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
