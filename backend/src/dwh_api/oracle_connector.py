"""Oracle connector adapter (I10-01, I10-02), contract of I03-04.

Settings of the source (connection_config): host, port (1521), exactly one of sid and service_name, username;
the password is the credential of the source in SecretStore. Every session is opened through the Oracle
gateway (oracle_gateway.py): read-only transactions and only checked reading statements. The driver works
in thin mode (no Oracle Client). Only the catalog (ALL_* views) is read here, no table rows.
Errors are short codes with fixed messages; server texts, DSNs and credentials are never returned.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping, Sequence
from typing import Any

from dwh_api import oracle_gateway
from dwh_api.connector_contract import (
    ConnectionTestResult,
    ConnectorError,
    DiscoveredObject,
    ReadRequest,
    SecretValue,
    register_adapter,
)
from dwh_api.source_gateway import SOURCE_NOT_READ_ONLY, SourceGatewayError

CONNECT_TIMEOUT_SECONDS = 10
CALL_TIMEOUT_MS = 30_000
DISCOVER_LIMIT = 5000
DEFAULT_PORT = 1521

MESSAGES = {
    "OK": "Connected (read-only session)",
    "CONFIG_INVALID": "Connection settings are incomplete or invalid",
    "NO_CREDENTIAL": "The source has no active credential",
    "AUTH_FAILED": "Authentication failed: check the user name and the credential",
    "HOST_NOT_FOUND": "Host name could not be resolved",
    "CONNECTION_REFUSED": "Connection refused by the host or port",
    "CONNECT_TIMEOUT": "Connection timed out",
    "DATABASE_NOT_FOUND": "The listener does not know this SID or service name",
    "ACCESS_DENIED": "The user has no access (no CREATE SESSION, account locked or no privilege)",
    "NOT_READ_ONLY": "The session could not be made read-only",
    "WRITE_BLOCKED": "Statement refused: only reading is allowed on a source",
    "QUERY_TIMEOUT": "The catalog query timed out",
    "DRIVER_MISSING": "The Oracle driver is not installed on the server",
    "CONNECT_FAILED": "Connection failed",
}

# ORA-/DPY- codes; the driver may wrap the cause (DPY-6005 around DPY-6001), so the whole text is searched.
_ERROR_CODES = (
    ("ORA-01017", "AUTH_FAILED"), ("ORA-28000", "ACCESS_DENIED"), ("ORA-28001", "AUTH_FAILED"),
    ("ORA-01045", "ACCESS_DENIED"), ("ORA-01031", "ACCESS_DENIED"), ("ORA-01005", "AUTH_FAILED"),
    ("ORA-12514", "DATABASE_NOT_FOUND"), ("ORA-12505", "DATABASE_NOT_FOUND"), ("DPY-6001", "DATABASE_NOT_FOUND"),
    ("DPY-6003", "DATABASE_NOT_FOUND"), ("ORA-12541", "CONNECTION_REFUSED"), ("ORA-12170", "CONNECT_TIMEOUT"),
    ("DPY-4011", "CONNECT_FAILED"), ("DPY-4024", "QUERY_TIMEOUT"), ("ORA-01013", "QUERY_TIMEOUT"),
    ("DPY-3010", "CONNECT_FAILED"), ("DPY-3001", "CONNECT_FAILED"),
)
_ERROR_TEXTS = (
    ("name or service not known", "HOST_NOT_FOUND"), ("nodename nor servname", "HOST_NOT_FOUND"),
    ("getaddrinfo failed", "HOST_NOT_FOUND"), ("no address associated", "HOST_NOT_FOUND"),
    ("connection refused", "CONNECTION_REFUSED"), ("timed out", "CONNECT_TIMEOUT"),
)


class OracleConnectorError(ConnectorError):
    def __init__(self, code: str) -> None:
        self.code = code if code in MESSAGES else "CONNECT_FAILED"
        super().__init__(MESSAGES[self.code])


def classify_error(exc: BaseException) -> str:
    text = str(exc)
    for code, result in _ERROR_CODES:
        if re.search(rf"\b{re.escape(code)}\b", text):
            return result
    lowered = text.lower()
    for needle, result in _ERROR_TEXTS:
        if needle in lowered:
            return result
    return "CONNECT_FAILED"


def connection_kwargs(config: Mapping[str, Any], credential: SecretValue | None) -> dict[str, Any]:
    host = config.get("host")
    user = config.get("username")
    sid = (config.get("sid") or "").strip() if isinstance(config.get("sid") or "", str) else None
    service = (config.get("service_name") or "").strip() if isinstance(config.get("service_name") or "", str) else None
    try:
        port = int(config.get("port") or DEFAULT_PORT)
    except (TypeError, ValueError):
        raise OracleConnectorError("CONFIG_INVALID") from None
    if (not isinstance(host, str) or not host.strip() or not isinstance(user, str) or not user.strip()
            or sid is None or service is None or bool(sid) == bool(service) or not 1 <= port <= 65535):
        raise OracleConnectorError("CONFIG_INVALID")
    if credential is None:
        raise OracleConnectorError("NO_CREDENTIAL")
    return {
        "host": host.strip(), "port": port, "user": user.strip(), "password": credential.reveal(),
        "sid": sid or None, "service_name": service or None, "connect_timeout": CONNECT_TIMEOUT_SECONDS,
        "call_timeout_ms": CALL_TIMEOUT_MS, "program": "dwh_connector",
    }


def database_label(config: Mapping[str, Any]) -> str | None:
    """What the snapshot records as the source database: SID or service name."""
    value = config.get("sid") or config.get("service_name")
    return str(value) if value else None


_USER_SCHEMAS = "SELECT u.username FROM all_users u WHERE u.oracle_maintained = 'N'"

OBJECTS_SQL = f"""
SELECT o.owner, o.object_name, o.object_type
  FROM all_objects o
 WHERE o.object_type IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
   AND o.owner IN ({_USER_SCHEMAS})
   AND o.object_name NOT LIKE 'BIN$%' AND o.secondary = 'N'
   AND (:owner IS NULL OR o.owner = :owner)
   AND (:pattern IS NULL OR UPPER(o.object_name) LIKE :pattern ESCAPE '\\')
 ORDER BY o.owner, o.object_name, o.object_type
 FETCH FIRST :limit ROWS ONLY
"""

OBJECT_SQL = """
SELECT o.object_type
  FROM all_objects o
 WHERE o.owner = :owner AND o.object_name = :name AND o.object_type IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
 ORDER BY CASE o.object_type WHEN 'MATERIALIZED VIEW' THEN 0 ELSE 1 END
"""

COLUMNS_SQL = """
SELECT c.column_id, c.column_name, c.data_type, c.data_length, c.data_precision, c.data_scale, c.char_length,
       c.char_used, c.nullable,
       CASE WHEN EXISTS (SELECT 1 FROM all_constraints k JOIN all_cons_columns kc
                           ON kc.owner = k.owner AND kc.constraint_name = k.constraint_name
                          WHERE k.owner = c.owner AND k.table_name = c.table_name AND k.constraint_type = 'P'
                            AND kc.column_name = c.column_name) THEN 1 ELSE 0 END AS is_primary_key,
       CASE WHEN EXISTS (SELECT 1 FROM all_constraints k JOIN all_cons_columns kc
                           ON kc.owner = k.owner AND kc.constraint_name = k.constraint_name
                          WHERE k.owner = c.owner AND k.table_name = c.table_name AND k.constraint_type IN ('P', 'U')
                            AND kc.column_name = c.column_name) THEN 1 ELSE 0 END AS is_unique_key,
       m.comments
  FROM all_tab_columns c
  LEFT JOIN all_col_comments m ON m.owner = c.owner AND m.table_name = c.table_name AND m.column_name = c.column_name
 WHERE c.owner = :owner AND c.table_name = :name
 ORDER BY c.column_id
"""

_RELKIND = {"TABLE": "r", "VIEW": "v", "MATERIALIZED VIEW": "m"}
_OBJECT_TYPE = {"TABLE": "TABLE", "VIEW": "VIEW", "MATERIALIZED VIEW": "MATERIALIZED_VIEW"}


def formatted_type(row: Mapping[str, Any]) -> str:
    """Oracle type of an ALL_TAB_COLUMNS row as stored in the snapshot (read by field_types.normalize_oracle)."""
    data_type = str(row["data_type"] or "").strip()
    precision, scale = row.get("data_precision"), row.get("data_scale")
    if data_type == "NUMBER":
        if precision is None:
            return "NUMBER" if scale is None else f"NUMBER(*,{int(scale)})"
        return f"NUMBER({int(precision)},{int(scale or 0)})"
    if data_type == "FLOAT":
        return f"FLOAT({int(precision)})" if precision is not None else "FLOAT"
    if data_type in ("NVARCHAR2", "NCHAR"):
        return f"{data_type}({int(row['char_length'])})"
    if data_type in ("VARCHAR2", "CHAR", "VARCHAR"):
        if row.get("char_used") == "C":
            return f"{data_type}({int(row['char_length'])} CHAR)"
        return f"{data_type}({int(row['data_length'])} BYTE)"
    if data_type == "RAW":
        return f"RAW({int(row['data_length'])})"
    return data_type


def _dict_rows(cur) -> list[dict[str, Any]]:
    names = [d[0].lower() for d in cur.description]
    return [dict(zip(names, row)) for row in cur.fetchall()]


def _gateway_code(exc: SourceGatewayError) -> str:
    return "NOT_READ_ONLY" if exc.code == SOURCE_NOT_READ_ONLY else "WRITE_BLOCKED"


def like_pattern(search: str | None) -> str | None:
    """Part of an object name -> LIKE pattern (upper case, wildcards of the user escaped)."""
    text = (search or "").strip().upper()[:128]
    if not text:
        return None
    return "%" + re.sub(r"([\\%_])", r"\\\1", text) + "%"


class OracleAdapter:
    adapter_code = "ORACLE"
    source_kind = "DATABASE"

    def __init__(self, connect=None) -> None:
        self._connect = connect

    def _open(self, config: Mapping[str, Any], credential: SecretValue | None):
        kwargs = connection_kwargs(config, credential)
        try:
            return oracle_gateway.connect(connect_fn=self._connect, **kwargs)
        except SourceGatewayError as exc:
            raise OracleConnectorError(_gateway_code(exc)) from None
        except ImportError:
            raise OracleConnectorError("DRIVER_MISSING") from None
        except OracleConnectorError:
            raise
        except Exception as exc:  # noqa: BLE001 - driver errors become codes, never texts
            raise OracleConnectorError(classify_error(exc)) from None
        finally:
            kwargs.pop("password", None)

    def _run(self, conn, statement: str, params: Mapping[str, Any] | None = None) -> list[dict[str, Any]]:
        try:
            with conn.cursor() as cur:
                cur.execute(statement, dict(params or {}))
                return _dict_rows(cur)
        except SourceGatewayError as exc:
            raise OracleConnectorError(_gateway_code(exc)) from None
        except Exception as exc:  # noqa: BLE001
            raise OracleConnectorError(classify_error(exc)) from None

    def test_connection(self, config: Mapping[str, Any], credential: SecretValue | None) -> ConnectionTestResult:
        try:
            conn = self._open(config, credential)
        except OracleConnectorError as exc:
            return ConnectionTestResult(False, MESSAGES[exc.code], exc.code)
        try:
            self._run(conn, "SELECT 1 AS ok FROM dual")
            version = conn.version
        except OracleConnectorError as exc:
            return ConnectionTestResult(False, MESSAGES[exc.code], exc.code)
        finally:
            conn.close()
        return ConnectionTestResult(True, MESSAGES["OK"], "OK", f"Oracle {version}"[:200])

    def discover(self, config: Mapping[str, Any], credential: SecretValue | None, limit: int = DISCOVER_LIMIT,
                 schema: str | None = None, search: str | None = None) -> list[DiscoveredObject]:
        """Tables, views and materialized views of non-system schemas; optional schema (exact) and part of the
        name (case-insensitive), at most `limit`. A materialized view is listed once."""
        conn = self._open(config, credential)
        try:
            rows = self._run(conn, OBJECTS_SQL, {
                "owner": (schema or "").strip() or None, "pattern": like_pattern(search), "limit": int(limit) * 2})
        finally:
            conn.close()
        found: dict[tuple[str, str], str] = {}
        for r in rows:
            key = (r["owner"], r["object_name"])
            if found.get(key) != "MATERIALIZED_VIEW":
                found[key] = _OBJECT_TYPE[r["object_type"]]
        return [DiscoveredObject(s, n, t) for (s, n), t in list(found.items())[:int(limit)]]

    def describe(self, config: Mapping[str, Any], credential: SecretValue | None,
                 objects: Sequence[tuple[str, str]]) -> tuple[str, dict[tuple[str, str], dict[str, Any]]]:
        """Server version and, per (schema, name), relkind/object_type/columns; missing objects are absent."""
        conn = self._open(config, credential)
        found: dict[tuple[str, str], dict[str, Any]] = {}
        try:
            version = conn.version
            for schema, name in objects:
                kinds = self._run(conn, OBJECT_SQL, {"owner": schema, "name": name})
                if not kinds:
                    continue
                kind = kinds[0]["object_type"]
                columns = self._run(conn, COLUMNS_SQL, {"owner": schema, "name": name})
                found[(schema, name)] = {
                    "relkind": _RELKIND[kind], "object_type": _OBJECT_TYPE[kind],
                    "columns": [
                        {"ordinal_position": int(c["column_id"]), "column_name": str(c["column_name"]),
                         "formatted_type": formatted_type(c), "udt_name": str(c["data_type"])[:200],
                         "is_nullable": c["nullable"] != "N", "is_primary_key": bool(c["is_primary_key"]),
                         "is_unique_key": bool(c["is_unique_key"]), "is_identity": False, "is_generated": False,
                         "default_expression": None, "column_comment": c["comments"]}
                        for c in columns
                    ],
                }
        finally:
            conn.close()
        return f"Oracle {version}"[:200], found

    def read(self, config: Mapping[str, Any], credential: SecretValue | None,
             request: ReadRequest) -> Iterator[dict[str, Any]]:
        raise ConnectorError("Rows are read by the load engine (run_object.py)")


ADAPTER = OracleAdapter()
register_adapter(ADAPTER)
