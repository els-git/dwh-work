#!/usr/bin/env python3
"""I12-08: creates the folders of file sources requested by the DWH API (plan
docs/DWH_I12_08_CREATE_FOLDER_PLAN_APPROVED_20261130.md, F1-F3 = A).

Started as root by systemd (dwh-folders.path -> dwh-folders.service) whenever a request appears in
/var/lib/dwh/folder-requests. A request is an empty file whose NAME is the code of the source system; the API
(user dwh) writes it and cannot write /srv itself. For every request this program:
  - accepts only a plain name of latin letters, digits and _ (1-63), nothing else is ever turned into a path;
  - creates /srv/dwh/files/<name> owned root:dwh, mode 0750 (DWH reads, only root writes, F3 = A);
  - leaves an existing folder alone and refuses a name that exists but is not a folder;
  - always removes the request (also an invalid one), so a request is handled once.
The root folder must be a real directory owned by root; otherwise nothing is created. Results go to the journal
(journalctl -u dwh-folders). No file contents are read, nothing is deleted besides the requests.
"""
from __future__ import annotations

import grp
import os
import re
import stat
import sys
from pathlib import Path

NAME = re.compile(r"^[A-Za-z0-9_]{1,63}$")
MAX_REQUESTS = 100


def process(requests: Path, root: Path, group: str = "dwh", owner_uid: int = 0) -> list[tuple[str, str]]:
    """Handle the requests in `requests`; returns (name, result) per request: CREATED, EXISTS or REFUSED: why.

    The request folder belongs to the API user, so it is opened once without following links (O_NOFOLLOW) and
    every name is read and removed relative to that handle: a link put in its place leads nowhere.
    """
    results: list[tuple[str, str]] = []
    try:
        fd = os.open(requests, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except FileNotFoundError:
        return results
    except OSError as exc:
        return [("<requests>", f"REFUSED: {requests} is not a plain folder ({exc.strerror})")]
    try:
        names = sorted(os.listdir(fd))[:MAX_REQUESTS]
        try:
            info = os.lstat(root)
        except FileNotFoundError:
            info = None
        root_ok = info is not None and stat.S_ISDIR(info.st_mode) and info.st_uid == owner_uid
        gid = grp.getgrnam(group).gr_gid
        for name in names:
            try:
                kind = os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode
                if not root_ok:
                    results.append((name, f"REFUSED: {root} is not a directory owned by root"))
                elif not stat.S_ISREG(kind):
                    results.append((name, "REFUSED: the request is not a plain file"))
                elif not NAME.match(name):
                    results.append((name, "REFUSED: not a source code (latin letters, digits, _)"))
                else:
                    results.append((name, make_folder(root, name, gid, owner_uid)))
            finally:
                try:
                    os.unlink(name, dir_fd=fd)
                except OSError:
                    pass
    finally:
        os.close(fd)
    return results


def make_folder(root: Path, name: str, gid: int, owner_uid: int = 0) -> str:
    target = root / name
    try:
        info = os.lstat(target)
    except FileNotFoundError:
        os.mkdir(target, 0o750)
        os.chown(target, owner_uid, gid, follow_symlinks=False)
        os.chmod(target, 0o750, follow_symlinks=False)
        return "CREATED"
    if stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode):
        return "EXISTS"
    return "REFUSED: exists and is not a folder"


def main() -> int:
    requests = Path(os.environ.get("DWH_FOLDER_REQUEST_DIR") or "/var/lib/dwh/folder-requests")
    root = Path(os.environ.get("DWH_FILE_ROOT") or "/srv/dwh/files")
    if os.geteuid() != 0:
        print("STOP: run as root (systemd dwh-folders.service)", file=sys.stderr)
        return 2
    os.umask(0o027)
    for name, result in process(requests, root):
        print(f"FOLDER {root / name if NAME.match(name) else repr(name)}: {result}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
