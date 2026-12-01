# I25: keys of the vendor and DWH license files (PC of the vendor). Runs tools/license/make_license.py with the
# Python packages of the project (backend\packages: cryptography).
#   & "...\tools\license\make_license.ps1" new-keypair --key-dir "C:\Users\<user>\Desktop\secr\dwh-license"
#   & "...\tools\license\make_license.ps1" issue --key-dir "..." --license-no "DWH-2026-001" --customer "..." `
#       --until 2027-12-31 --users 50 --fingerprint <64 hex> --out "...\dwh.license"
#   & "...\tools\license\make_license.ps1" show "...\dwh.license"
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$env:PYTHONPATH = (Join-Path $Root "backend\packages") + ";" + (Join-Path $Root "backend\src")
& python (Join-Path $PSScriptRoot "make_license.py") @args
exit $LASTEXITCODE
