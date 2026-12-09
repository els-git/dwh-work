r"""Check that the DWH server can log in to an Oracle database with a read-only account (no changes anywhere).

DWH has no Oracle connector yet (I10 DEFERRED); this is a one-off check with the python-oracledb driver in
thin mode (no Oracle Client). The driver is installed into a separate folder, not into /opt/dwh/current:

  sudo /opt/dwh/current/venv/bin/python -m pip install --no-index --no-deps --disable-pip-version-check \
      --target /srv/dwh/incoming/oracle_check/lib /srv/dwh/incoming/oracle_check/*.whl
  sudo /opt/dwh/current/venv/bin/python /srv/dwh/incoming/oracle_check/dwh_oracle_check.py \
      --host 10.103.153.14 --port 1521 --service ORCLPDB1

Steps (each prints PASS / FAIL / WARN with the reason):
  1 TCP        the port answers
  2 DRIVER     python-oracledb is found (thin mode)
  3 LOGIN      login with the account; login and password are typed at the prompt; the password is not shown,
               not printed, not written anywhere and not kept after the check
  4 READ       a read-only transaction: SET TRANSACTION READ ONLY, SELECT 1 FROM dual, ROLLBACK;
               database version, current user and container are printed
  5 RIGHTS     privileges and roles of the session; any privilege that can change data or structure is a WARN
               (a source account should only read)
  6 OBJECTS    schemas visible to the account with the number of tables and views (names only, no data)
Prints ORACLE_CHECK_RESULT: PASS / FAIL. Nothing is written to the Oracle database or to the DWH server.
"""
from __future__ import annotations

import argparse
import getpass
import os
import re
import socket
import sys
from pathlib import Path

DEFAULT_LIB = "/srv/dwh/incoming/oracle_check/lib"

# Typical errors with a plain explanation (codes are the same in every language of the Oracle server).
KNOWN_ERRORS = {
    "ORA-01017": "wrong login or password",
    "ORA-28000": "the account is locked",
    "ORA-28001": "the password has expired",
    "ORA-28002": "the password will expire soon",
    "ORA-01045": "the account has no CREATE SESSION privilege",
    "ORA-12514": "the listener does not know this service name: check --service",
    "ORA-12505": "the listener does not know this SID: check --sid",
    "ORA-12541": "no listener on this host and port",
    "ORA-12170": "connect timeout (firewall or wrong address)",
    "ORA-12537": "the listener closed the connection (access rules of the database server)",
    "ORA-01031": "insufficient privileges",
    "ORA-00942": "table or view does not exist or no access",
    "DPY-3001": "the database requires Native Network Encryption or checksumming, thin mode does not support it: "
                "the DBA has to allow TLS or plain connections for this account, or a thick driver is needed",
    "DPY-3010": "the database version is too old for thin mode (12.1 and newer are supported)",
    "DPY-3015": "the password verifier type of the account is not supported by thin mode "
                "(10G verifier): the DBA has to reset the password",
    "DPY-4011": "the database or network closed the connection",
    "DPY-6000": "the listener refused the connection",
    "DPY-6001": "the listener does not know this service name: check --service",
    "DPY-6002": "the listener refused the connection: wrong SID or service",
    "DPY-6005": "cannot connect to the database (network, address or port)",
}

# Privileges that let a session change data or structure. ANY privileges are listed by the regex below.
WRITE_PRIVILEGES = {
    "CREATE TABLE", "CREATE VIEW", "CREATE PROCEDURE", "CREATE TRIGGER", "CREATE SEQUENCE", "CREATE SYNONYM",
    "CREATE TYPE", "CREATE MATERIALIZED VIEW", "CREATE DATABASE LINK", "CREATE JOB", "CREATE USER",
    "ALTER USER", "DROP USER", "ALTER DATABASE", "ALTER SYSTEM", "GRANT ANY PRIVILEGE", "GRANT ANY ROLE",
    "GRANT ANY OBJECT PRIVILEGE", "BECOME USER", "SYSDBA", "SYSOPER", "UNLIMITED TABLESPACE",
}
WRITE_PRIVILEGE_RE = re.compile(r"\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|EXECUTE|LOCK|FLASHBACK|GRANT)\b.*\bANY\b")
WRITE_ROLES = {"DBA", "RESOURCE", "IMP_FULL_DATABASE", "DATAPUMP_IMP_FULL_DATABASE", "EXP_FULL_DATABASE",
               "DATAPUMP_EXP_FULL_DATABASE", "SCHEDULER_ADMIN", "AQ_ADMINISTRATOR_ROLE", "PDB_DBA", "CDB_DBA"}
SYSTEM_SCHEMAS = {
    "SYS", "SYSTEM", "XDB", "MDSYS", "CTXSYS", "ORDSYS", "ORDDATA", "OLAPSYS", "WMSYS", "LBACSYS", "DVSYS",
    "GSMADMIN_INTERNAL", "APPQOSSYS", "DBSNMP", "OUTLN", "AUDSYS", "OJVMSYS", "DBSFWUSER", "REMOTE_SCHEDULER_AGENT",
    "GGSYS", "ORDPLUGINS", "SI_INFORMTN_SCHEMA", "DVF", "PUBLIC", "MDDATA", "DIP", "GSMCATUSER", "SYSBACKUP",
    "SYSDG", "SYSKM", "SYSRAC", "XS$NULL", "ANONYMOUS", "OLAPSYS", "VECSYS",
}


def explain(error: BaseException) -> str:
    """The most specific line of the driver message with a plain explanation (DPY-6005 wraps the real cause)."""
    lines = [line.strip() for line in str(error).strip().splitlines() if line.strip()] or [type(error).__name__]
    for line in reversed(lines):
        for code, meaning in KNOWN_ERRORS.items():
            if re.search(rf"\b{re.escape(code)}\b", line):
                return f"{line} -> {meaning}"
    return lines[-1]


def write_privileges(privileges: list[str]) -> list[str]:
    return sorted(p for p in set(privileges) if p in WRITE_PRIVILEGES or WRITE_PRIVILEGE_RE.search(p))


def write_roles(roles: list[str]) -> list[str]:
    return sorted(r for r in set(roles) if r in WRITE_ROLES)


def make_dsn(oracledb, host: str, port: int, service: str | None, sid: str | None) -> str:
    if service:
        return oracledb.makedsn(host, port, service_name=service)
    return oracledb.makedsn(host, port, sid=sid)


class Report:
    def __init__(self) -> None:
        self.failed = False

    def line(self, status: str, step: str, text: str) -> None:
        if status == "FAIL":
            self.failed = True
        print(f"{status:<5} {step:<8} {text}", flush=True)


def check_tcp(report: Report, host: str, port: int, timeout: float) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            pass
    except OSError as error:
        report.line("FAIL", "TCP", f"{host}:{port}: {type(error).__name__}: {error}")
        return False
    report.line("PASS", "TCP", f"{host}:{port} answers")
    return True


def load_driver(report: Report, lib: str):
    if lib and Path(lib).is_dir():
        sys.path.insert(0, lib)
    try:
        import oracledb  # noqa: PLC0415 - optional driver, only for this check
    except ImportError as error:
        report.line("FAIL", "DRIVER", f"python-oracledb not found ({error}); install it into {lib} (see the header)")
        return None
    report.line("PASS", "DRIVER", f"python-oracledb {oracledb.__version__}, thin mode (no Oracle Client)")
    return oracledb


def rows(cursor, sql: str) -> list[tuple]:
    cursor.execute(sql)
    return cursor.fetchall()


def run_checks(report: Report, connection, max_schemas: int) -> None:
    cursor = connection.cursor()
    try:
        cursor.execute("SET TRANSACTION READ ONLY")
        value = rows(cursor, "SELECT 1 FROM dual")[0][0]
        info = rows(cursor, "SELECT sys_context('USERENV','SESSION_USER'), sys_context('USERENV','DB_NAME'),"
                            " sys_context('USERENV','CON_NAME') FROM dual")[0]
        report.line("PASS" if value == 1 else "FAIL", "READ",
                    f"read-only transaction, SELECT 1 FROM dual = {value}; Oracle {connection.version}; "
                    f"user {info[0]}, database {info[1]}, container {info[2]}")
    except Exception as error:  # noqa: BLE001 - any driver error is reported
        report.line("FAIL", "READ", explain(error))
        connection.rollback()
        return

    try:
        privileges = [r[0] for r in rows(cursor, "SELECT privilege FROM session_privs")]
        roles = [r[0] for r in rows(cursor, "SELECT role FROM session_roles")]
        risky = write_privileges(privileges) + write_roles(roles)
        text = f"{len(privileges)} privileges, roles: {', '.join(sorted(roles)) or 'none'}"
        if risky:
            report.line("WARN", "RIGHTS", f"{text}; can change data or structure: {', '.join(risky)} "
                                          "(a source account should only read: ask the DBA)")
        else:
            report.line("PASS", "RIGHTS", f"{text}; no privileges to change data or structure")
        try:
            tab_privs = rows(cursor, "SELECT DISTINCT privilege FROM user_tab_privs WHERE grantee = USER")
            object_write = sorted({r[0] for r in tab_privs} - {"SELECT", "READ", "DEBUG", "REFERENCES"})
            if object_write:
                report.line("WARN", "RIGHTS", f"object privileges that change data: {', '.join(object_write)}")
        except Exception as error:  # noqa: BLE001
            report.line("WARN", "RIGHTS", f"object privileges not read: {explain(error)}")
    except Exception as error:  # noqa: BLE001
        report.line("WARN", "RIGHTS", f"privileges not read: {explain(error)}")

    try:
        found = rows(cursor, "SELECT owner, object_type, COUNT(*) FROM all_objects"
                             " WHERE object_type IN ('TABLE', 'VIEW') GROUP BY owner, object_type")
        schemas: dict[str, list[int]] = {}
        for owner, kind, count in found:
            if owner in SYSTEM_SCHEMAS or owner.startswith("APEX_") or owner.startswith("FLOWS_"):
                continue
            schemas.setdefault(owner, [0, 0])[0 if kind == "TABLE" else 1] += count
        if not schemas:
            report.line("WARN", "OBJECTS", "no tables or views of non-system schemas are visible to the account")
        else:
            report.line("PASS", "OBJECTS", f"{len(schemas)} schemas with tables or views visible")
            for owner in sorted(schemas, key=lambda o: (-sum(schemas[o]), o))[:max_schemas]:
                print(f"               {owner}: tables {schemas[owner][0]}, views {schemas[owner][1]}")
            if len(schemas) > max_schemas:
                print(f"               ... and {len(schemas) - max_schemas} more")
    except Exception as error:  # noqa: BLE001
        report.line("WARN", "OBJECTS", f"object list not read: {explain(error)}")
    finally:
        connection.rollback()
        cursor.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Read-only login check of an Oracle database (thin mode).")
    parser.add_argument("--host", required=True)
    parser.add_argument("--port", type=int, default=1521)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--service", help="SERVICE_NAME of the database (or of the PDB)")
    target.add_argument("--sid", help="SID, when the database has no service name")
    parser.add_argument("--user", help="login; asked at the prompt when not given")
    parser.add_argument("--lib", default=os.environ.get("DWH_ORACLE_LIB", DEFAULT_LIB),
                        help=f"folder with python-oracledb (default {DEFAULT_LIB})")
    parser.add_argument("--timeout", type=float, default=15.0, help="seconds for the network and the login")
    parser.add_argument("--max-schemas", type=int, default=30)
    args = parser.parse_args(argv)

    report = Report()
    if not check_tcp(report, args.host, args.port, args.timeout):
        print("ORACLE_CHECK_RESULT: FAIL")
        return 1
    oracledb = load_driver(report, args.lib)
    if oracledb is None:
        print("ORACLE_CHECK_RESULT: FAIL")
        return 1

    user = args.user or input("Oracle login: ").strip()
    password = getpass.getpass("Oracle password (not shown): ")
    if not user or not password:
        report.line("FAIL", "LOGIN", "login and password are required")
        print("ORACLE_CHECK_RESULT: FAIL")
        return 1
    dsn = make_dsn(oracledb, args.host, args.port, args.service, args.sid)
    try:
        connection = oracledb.connect(user=user, password=password, dsn=dsn, tcp_connect_timeout=args.timeout,
                                      expire_time=1)
    except Exception as error:  # noqa: BLE001
        password = ""
        report.line("FAIL", "LOGIN", explain(error))
        print("ORACLE_CHECK_RESULT: FAIL")
        return 1
    password = ""
    target_text = f"service {args.service}" if args.service else f"SID {args.sid}"
    report.line("PASS", "LOGIN", f"{user} logged in to {args.host}:{args.port}, {target_text}")
    try:
        connection.call_timeout = int(args.timeout * 1000 * 4)
        run_checks(report, connection, args.max_schemas)
    finally:
        connection.close()
    print(f"ORACLE_CHECK_RESULT: {'FAIL' if report.failed else 'PASS'}")
    return 1 if report.failed else 0


if __name__ == "__main__":
    sys.exit(main())
