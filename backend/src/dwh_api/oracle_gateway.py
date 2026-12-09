"""I10 (R3): the only way DWH opens a connection to an Oracle source.

Same requirement as source_gateway.py (I13-07): DWH only reads a source. Layers:

1. every transaction of the session is read-only: before the first statement after connecting, commit or
   rollback the gateway sends ``SET TRANSACTION READ ONLY``; if Oracle refuses it, SOURCE_NOT_READ_ONLY and
   nothing else is sent (fail-closed). commit() of the gateway only ends the transaction with a rollback;
2. every statement is checked before it is sent: one SELECT/WITH statement, no PL/SQL, no ``FOR UPDATE``, no
   database links (``@``), no writing words, and a function call (a name followed by ``(``) only from a list of
   built-in functions — a function of the source schema may write in an autonomous transaction even inside a
   read-only transaction; anything else raises SOURCE_WRITE_BLOCKED and nothing reaches the source.

Limits (documented in DWH_ENGINES.md): a view of the source may itself call a function of the source; Oracle
may resolve a name without parentheses to a function when no column has that name. DWH builds its statements
only from columns of the snapshot and checks the structure before reading; the account's rights stay the
third layer (owners of the source). A unit test (test_source_gateway.py) checks that Oracle connections are
opened nowhere else in backend/src and etl/src.

Error texts never contain the statement, its values or connection settings.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterator, Sequence
from typing import Any

from dwh_api.source_gateway import SOURCE_NOT_READ_ONLY, SOURCE_WRITE_BLOCKED, SourceGatewayError

ALLOWED_START = frozenset({"SELECT", "WITH"})

FORBIDDEN_WORDS = frozenset({
    "INSERT", "UPDATE", "DELETE", "MERGE", "UPSERT", "TRUNCATE", "CREATE", "ALTER", "DROP", "GRANT", "REVOKE",
    "CALL", "EXECUTE", "EXEC", "BEGIN", "DECLARE", "LOCK", "COMMENT", "RENAME", "PURGE", "FLASHBACK", "AUDIT",
    "NOAUDIT", "ANALYZE", "INTO", "COMMIT", "ROLLBACK", "SAVEPOINT", "SET", "FUNCTION", "PROCEDURE", "PACKAGE",
    "TRIGGER", "NOWAIT", "SHARE", "LOCKED", "WAIT",
})

# A name directly before "(": SQL words, type names of CAST and built-in functions of Oracle (no package).
ALLOWED_BEFORE_PAREN = frozenset({
    # words
    "SELECT", "FROM", "WHERE", "AND", "OR", "NOT", "IN", "EXISTS", "AS", "ON", "BY", "THEN", "ELSE", "WHEN", "CASE",
    "ANY", "ALL", "SOME", "OVER", "JOIN", "USING", "VALUES", "WITH", "HAVING", "UNION", "INTERSECT", "MINUS",
    "DISTINCT", "PARTITION", "ORDER",
    # types (CAST ... AS <type>(n))
    "NUMBER", "VARCHAR2", "NVARCHAR2", "CHAR", "NCHAR", "TIMESTAMP", "FLOAT", "RAW", "DECIMAL",
    # built-in functions
    "COUNT", "SUM", "MIN", "MAX", "AVG", "NVL", "NVL2", "COALESCE", "DECODE", "CAST", "TO_CHAR", "TO_DATE",
    "TO_TIMESTAMP", "TO_NUMBER", "TRIM", "LTRIM", "RTRIM", "UPPER", "LOWER", "SUBSTR", "LENGTH", "ROUND", "TRUNC",
    "SYS_EXTRACT_UTC", "FROM_TZ", "ROW_NUMBER", "NUMTODSINTERVAL", "GREATEST", "LEAST", "ABS", "INSTR", "REPLACE",
    "CONCAT",
})

_LITERALS = re.compile(
    r"""(?sx)
      (?P<comment>--[^\n]*|/\*.*?\*/)
    | (?P<qquote>(?<![A-Za-z0-9_$\#])[Nn]?[Qq]')
    | (?P<string>[Nn]?'(?:[^']|'')*')
    | (?P<quoted>"[^"]*")
    """
)
_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_$#]*")


def _replace(match: re.Match) -> str:
    if match.group("comment"):
        return " "
    if match.group("qquote"):
        return " ' "  # alternative quoting of Oracle: refused below
    if match.group("string"):
        return " LIT "
    return " QID "


def check_statement(text: str) -> None:
    """Raise SOURCE_WRITE_BLOCKED unless ``text`` is one reading statement of the Oracle gateway."""
    if not isinstance(text, str):
        raise SourceGatewayError(SOURCE_WRITE_BLOCKED)
    stripped = _LITERALS.sub(_replace, text).strip()
    if not stripped or ";" in stripped or "@" in stripped or "'" in stripped or '"' in stripped:
        raise SourceGatewayError(SOURCE_WRITE_BLOCKED)
    words = [w.upper() for w in _NAME.findall(stripped)]
    match = re.match(r"[(\s]*([A-Za-z_]+)", stripped)
    first = match.group(1).upper() if match else ""
    if first not in ALLOWED_START or any(w in FORBIDDEN_WORDS for w in words):
        raise SourceGatewayError(SOURCE_WRITE_BLOCKED)
    for position, char in enumerate(stripped):
        if char != "(":
            continue
        before = stripped[:position].rstrip()
        name = re.search(r"([A-Za-z0-9_$#]+)$", before)
        if name is None:
            continue  # "(" after an operator, a comma or another bracket
        start = name.start(1)
        if not re.match(r"[A-Za-z_]", name.group(1)):
            raise SourceGatewayError(SOURCE_WRITE_BLOCKED)
        if before[:start].rstrip().endswith("."):  # schema.function( or package.function(
            raise SourceGatewayError(SOURCE_WRITE_BLOCKED)
        if name.group(1).upper() not in ALLOWED_BEFORE_PAREN:
            raise SourceGatewayError(SOURCE_WRITE_BLOCKED)


class GatewayCursor:
    """Cursor that sends only checked reading statements, each inside a read-only transaction."""

    def __init__(self, connection: GatewayConnection, cursor) -> None:
        self._connection = connection
        self._cursor = cursor

    def __enter__(self) -> GatewayCursor:
        return self

    def __exit__(self, *exc) -> None:
        self._cursor.close()

    def execute(self, statement: str, params: Sequence[Any] | dict | None = None) -> GatewayCursor:
        check_statement(statement)
        self._connection._read_only()
        if params is None:
            self._cursor.execute(statement)
        else:
            self._cursor.execute(statement, params)
        return self

    def fetchone(self):
        return self._cursor.fetchone()

    def fetchmany(self, size: int = 0):
        return self._cursor.fetchmany(size) if size else self._cursor.fetchmany()

    def fetchall(self):
        return self._cursor.fetchall()

    def __iter__(self) -> Iterator[Any]:
        return iter(self._cursor)

    @property
    def description(self):
        return self._cursor.description

    @property
    def arraysize(self) -> int:
        return self._cursor.arraysize

    @arraysize.setter
    def arraysize(self, value: int) -> None:
        self._cursor.arraysize = value
        self._cursor.prefetchrows = value + 1

    @property
    def outputtypehandler(self):
        return self._cursor.outputtypehandler

    @outputtypehandler.setter
    def outputtypehandler(self, handler) -> None:
        self._cursor.outputtypehandler = handler

    def var(self, *args, **kwargs):
        return self._cursor.var(*args, **kwargs)

    def close(self) -> None:
        self._cursor.close()


class GatewayConnection:
    """Read-only Oracle session: cursor(), commit(), rollback(), cancel(), close() only."""

    read_only = True

    def __init__(self, raw) -> None:
        self._raw = raw
        self._in_transaction = False

    def __enter__(self) -> GatewayConnection:
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def _read_only(self) -> None:
        if self._in_transaction:
            return
        try:
            cur = self._raw.cursor()
            try:
                cur.execute("SET TRANSACTION READ ONLY")
            finally:
                cur.close()
        except Exception:  # noqa: BLE001 - any refusal: nothing else is sent
            raise SourceGatewayError(SOURCE_NOT_READ_ONLY) from None
        self._in_transaction = True

    def cursor(self) -> GatewayCursor:
        return GatewayCursor(self, self._raw.cursor())

    def commit(self) -> None:
        # Nothing is written: the read-only transaction ends with a rollback.
        self.rollback()

    def rollback(self) -> None:
        self._in_transaction = False
        self._raw.rollback()

    def cancel(self) -> None:
        """Interrupt the call in progress (an Oracle break: no statement is sent)."""
        self._raw.cancel()

    def close(self) -> None:
        try:
            if self._in_transaction:
                self.rollback()
        except Exception:  # noqa: BLE001 - closing ends the transaction anyway
            pass
        finally:
            self._raw.close()

    @property
    def version(self) -> str:
        return str(self._raw.version)


def plain_values(cursor, metadata):
    """Output type handler of the load engine: NUMBER as Decimal (no float rounding), CLOB/NCLOB as text and BLOB
    as bytes in the row itself (no LOB locator round trips)."""
    import decimal

    import oracledb

    if metadata.type_code is oracledb.DB_TYPE_NUMBER:
        return cursor.var(decimal.Decimal, arraysize=cursor.arraysize)
    if metadata.type_code in (oracledb.DB_TYPE_CLOB, oracledb.DB_TYPE_NCLOB):
        return cursor.var(oracledb.DB_TYPE_LONG, arraysize=cursor.arraysize)
    if metadata.type_code is oracledb.DB_TYPE_BLOB:
        return cursor.var(oracledb.DB_TYPE_LONG_RAW, arraysize=cursor.arraysize)
    return None


def make_dsn(host: str, port: int, sid: str | None, service_name: str | None) -> str:
    import oracledb

    if sid:
        return oracledb.makedsn(host, port, sid=sid)
    return oracledb.makedsn(host, port, service_name=service_name)


def connect(*, host: str, port: int, user: str, password: str | None, sid: str | None = None,
            service_name: str | None = None, connect_timeout: int = 10, call_timeout_ms: int | None = None,
            program: str = "dwh_source", connect_fn: Callable[..., Any] | None = None,
            plain_values_handler: bool = False) -> GatewayConnection:
    """Open a read-only Oracle session (python-oracledb, thin mode); driver errors of connecting pass through.
    ``call_timeout_ms`` limits every round trip to the source (an unanswered call fails, DPY-4024)."""
    if bool(sid) == bool(service_name):
        raise ValueError("Exactly one of sid and service_name")
    if connect_fn is None:
        import oracledb

        connect_fn = oracledb.connect
    kwargs: dict[str, Any] = {
        "user": user, "password": password, "dsn": make_dsn(host, port, sid, service_name),
        "tcp_connect_timeout": float(connect_timeout), "expire_time": 1, "program": program[:48],
    }
    raw = connect_fn(**kwargs)
    kwargs.clear()
    try:
        raw.autocommit = False
        if call_timeout_ms:
            raw.call_timeout = int(call_timeout_ms)
        if plain_values_handler:
            raw.outputtypehandler = plain_values
        connection = GatewayConnection(raw)
        connection._read_only()
        connection.rollback()
    except BaseException:
        raw.close()
        raise
    return connection
