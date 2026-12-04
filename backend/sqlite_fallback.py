"""
Motor de Respaldo Automático SQLite para AcadeQR (SENA).
Permite que el 100% de la API REST FastAPI (JWT, Bcrypt, CRUD Usuarios,
Sesiones, Rotación QR y Escaneo con Geocerca) funcione con persistencia real
en disco (`acadeqr_local.db`) incluso cuando XAMPP MySQL (puerto 3306) no está activo.
"""

import datetime
import os
import re
import sqlite3
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

import bcrypt

SQLITE_DB_PATH = Path(
    os.getenv("SQLITE_DB_PATH", str(Path(__file__).resolve().parent / "acadeqr_local.db"))
)

_INITIALIZED_PATHS: set[str] = set()


def demo_seed_enabled() -> bool:
    return os.getenv("ACADEQR_SEED_DEMO", "true").lower() not in ("0", "false", "no")


def _hash_pw(plain: str) -> str:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def _translate_mysql_to_sqlite(query: str) -> str:
    q = query.replace("%s", "?")
    q = re.sub(r"\bNOW\(\)", "datetime('now', 'localtime')", q, flags=re.IGNORECASE)
    q = re.sub(r"\bCURDATE\(\)", "date('now', 'localtime')", q, flags=re.IGNORECASE)

    # Traducir ON DUPLICATE KEY UPDATE de MySQL a ON CONFLICT DO UPDATE de SQLite
    if re.search(r"\bON\s+DUPLICATE\s+KEY\s+UPDATE\b", q, flags=re.IGNORECASE):
        parts = re.split(r"\bON\s+DUPLICATE\s+KEY\s+UPDATE\b", q, maxsplit=1, flags=re.IGNORECASE)
        insert_part, update_part = parts[0], parts[1]
        update_sql = re.sub(
            r"VALUES\(\s*([a-zA-Z0-9_`]+)\s*\)",
            r"excluded.\1",
            update_part,
            flags=re.IGNORECASE,
        )
        if re.search(r"INSERT\s+INTO\s+`?asistencias`?", insert_part, flags=re.IGNORECASE):
            conflict_target = "(sesion_id, aprendiz_id, fecha_registro)"
        else:
            conflict_target = "(id)"
        q = f"{insert_part} ON CONFLICT {conflict_target} DO UPDATE SET {update_sql}"

    return q


def _normalize_params(params: Optional[Iterable[Any]]) -> tuple[Any, ...]:
    if params is None:
        return ()
    out: List[Any] = []
    for p in params:
        if isinstance(p, datetime.datetime):
            out.append(p.strftime("%Y-%m-%d %H:%M:%S"))
        elif isinstance(p, datetime.date):
            out.append(p.isoformat())
        elif isinstance(p, bool):
            out.append(1 if p else 0)
        else:
            out.append(p)
    return tuple(out)


def ensure_sqlite_initialized(db_path: Path = SQLITE_DB_PATH) -> None:
    resolved = str(db_path.resolve())
    if resolved in _INITIALIZED_PATHS and db_path.exists():
        return

    db_path.parent.mkdir(parents=True, exist_ok=True)
    raw = sqlite3.connect(resolved)
    try:
        cur = raw.cursor()
        cur.executescript(
            """
            CREATE TABLE IF NOT EXISTS usuarios (
                id TEXT NOT NULL PRIMARY KEY,
                nombre TEXT NOT NULL,
                documento TEXT NULL,
                ficha TEXT NULL,
                invitacion_hash TEXT NULL,
                invitacion_vence TEXT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                rol TEXT NOT NULL DEFAULT 'APRENDIZ',
                empresa TEXT NULL,
                programa TEXT NULL,
                sede TEXT NULL,
                avatar_color TEXT DEFAULT '#39A900',
                activo INTEGER NOT NULL DEFAULT 1,
                creado_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
                actualizado_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE TABLE IF NOT EXISTS sesiones (
                id TEXT NOT NULL PRIMARY KEY,
                instructor_id TEXT NULL,
                codigo_cohorte TEXT NOT NULL,
                nombre TEXT NOT NULL,
                departamento TEXT NULL,
                sede TEXT NOT NULL,
                aula TEXT NOT NULL,
                fecha TEXT NOT NULL,
                hora_inicio TEXT NOT NULL DEFAULT '08:00:00',
                hora_fin TEXT NOT NULL DEFAULT '12:00:00',
                activa INTEGER NOT NULL DEFAULT 1,
                geocerca_metros INTEGER NOT NULL DEFAULT 50,
                gracia_minutos INTEGER NOT NULL DEFAULT 15,
                creado_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
                actualizado_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE TABLE IF NOT EXISTS codigos_qr (
                id TEXT NOT NULL PRIMARY KEY,
                sesion_id TEXT NOT NULL,
                token TEXT NOT NULL UNIQUE,
                expira_en TEXT NOT NULL,
                revocado INTEGER NOT NULL DEFAULT 0,
                creado_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE TABLE IF NOT EXISTS asistencias (
                id TEXT NOT NULL PRIMARY KEY,
                sesion_id TEXT NOT NULL,
                aprendiz_id TEXT NOT NULL,
                estado TEXT NOT NULL DEFAULT 'PRESENTE',
                metodo TEXT NOT NULL DEFAULT 'Dynamic QR',
                distancia_metros INTEGER NULL,
                firma_token TEXT NULL,
                nota TEXT NULL,
                fecha_registro TEXT NOT NULL,
                registrado_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
                UNIQUE (sesion_id, aprendiz_id, fecha_registro)
            );
            """
        )

        cur.execute("BEGIN IMMEDIATE")
        cur.execute("PRAGMA table_info(usuarios)")
        columns = {column[1] for column in cur.fetchall()}
        for column in ("ficha", "invitacion_hash", "invitacion_vence"):
            if column not in columns:
                cur.execute(f"ALTER TABLE usuarios ADD COLUMN {column} TEXT NULL")

        cur.execute("SELECT COUNT(*) FROM usuarios")
        if cur.fetchone()[0] == 0 and demo_seed_enabled():
            today = datetime.date.today().isoformat()
            admin_pw = _hash_pw("Admin123!")
            inst_pw = _hash_pw("Instructor123!")
            lrn_pw = _hash_pw("Aprendiz123!")

            cur.executemany(
                """
                INSERT INTO usuarios (id, nombre, documento, email, password_hash, rol, empresa, programa, sede, activo)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                """,
                [
                    (
                        "usr-admin-01",
                        "Dr. Hernando Caldas",
                        "CC 79.458.120",
                        "admin@acadeqr.edu.co",
                        admin_pw,
                        "ADMIN",
                        "SERVICIO NACIONAL DE APRENDIZAJE — SENA",
                        "Coordinación Académica ADSO",
                        "SENA Sede Central",
                    ),
                    (
                        "inst-01",
                        "Ing. Mateo Restrepo",
                        "CC 80.112.904",
                        "m.restrepo@sena.edu.co",
                        inst_pw,
                        "INSTRUCTOR",
                        "SERVICIO NACIONAL DE APRENDIZAJE — SENA",
                        "Análisis y Desarrollo de Software (ADSO)",
                        "SENA Sede Técnica Norte",
                    ),
                    (
                        "lrn-01",
                        "Valeria Gómez Pardo",
                        "CC 1.028.774.129",
                        "valeria.gomez@soy.sena.edu.co",
                        lrn_pw,
                        "APRENDIZ",
                        "SERVICIO NACIONAL DE APRENDIZAJE — SENA",
                        "Análisis y Desarrollo de Software (ADSO)",
                        "SENA Sede Técnica Norte",
                    ),
                    (
                        "lrn-02",
                        "Andrés Felipe Morales",
                        "CC 1.088.341.552",
                        "andres.morales@soy.sena.edu.co",
                        lrn_pw,
                        "APRENDIZ",
                        "SERVICIO NACIONAL DE APRENDIZAJE — SENA",
                        "Mecatrónica Industrial y Control PLC",
                        "SENA Sede Técnica Norte",
                    ),
                ],
            )

            cur.executemany(
                """
                INSERT INTO sesiones
                (id, instructor_id, codigo_cohorte, nombre, departamento, sede, aula, fecha, hora_inicio, hora_fin, activa, geocerca_metros, gracia_minutos)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                [
                    (
                        "ses-2841",
                        "inst-01",
                        "COH-2841",
                        "Análisis y Desarrollo de Software (ADSO)",
                        "Tecnologías de la Información",
                        "SENA Sede Técnica Norte",
                        "Ambiente ADSO B-204",
                        today,
                        "07:00:00",
                        "13:00:00",
                        50,
                        15,
                    ),
                    (
                        "ses-3109",
                        "inst-01",
                        "COH-3109",
                        "Mecatrónica Industrial y Control PLC",
                        "Automatización Industrial",
                        "SENA Sede Central",
                        "Taller Automatización C-102",
                        today,
                        "13:00:00",
                        "18:00:00",
                        50,
                        15,
                    ),
                ],
            )

            cur.execute(
                """
                INSERT INTO asistencias
                (id, sesion_id, aprendiz_id, estado, metodo, distancia_metros, firma_token, nota, fecha_registro)
                VALUES (?, ?, ?, 'PRESENTE', 'Dynamic QR', 12, 'SIG-882194', 'Registro puntual verificado', ?)
                """,
                ("att-init-01", "ses-2841", "lrn-01", today),
            )

        raw.commit()
        _INITIALIZED_PATHS.add(resolved)
    finally:
        raw.close()


class SQLiteDictCursor:
    def __init__(self, conn: sqlite3.Connection):
        self._conn = conn
        self._cur = conn.cursor()
        self.rowcount = -1

    def __enter__(self) -> "SQLiteDictCursor":
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> bool:
        self._cur.close()
        return False

    def execute(self, query: str, params: Optional[Iterable[Any]] = None) -> None:
        sql = _translate_mysql_to_sqlite(query)
        norm = _normalize_params(params)
        self._cur.execute(sql, norm)
        self.rowcount = self._cur.rowcount

    def fetchone(self) -> Optional[Dict[str, Any]]:
        row = self._cur.fetchone()
        if row is None:
            return None
        cols = [d[0] for d in self._cur.description]
        return dict(zip(cols, row))

    def fetchall(self) -> List[Dict[str, Any]]:
        rows = self._cur.fetchall()
        if not rows:
            return []
        cols = [d[0] for d in self._cur.description]
        return [dict(zip(cols, r)) for r in rows]


class SQLiteCompatConnection:
    is_sqlite_fallback = True

    def __init__(self, db_path: Path = SQLITE_DB_PATH):
        ensure_sqlite_initialized(db_path)
        self._conn = sqlite3.connect(str(db_path.resolve()), isolation_level=None)

    def cursor(self) -> SQLiteDictCursor:
        return SQLiteDictCursor(self._conn)

    def close(self) -> None:
        self._conn.close()


def get_sqlite_connection(db_path: Path = SQLITE_DB_PATH) -> SQLiteCompatConnection:
    return SQLiteCompatConnection(db_path)
