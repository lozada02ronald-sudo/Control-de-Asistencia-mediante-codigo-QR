"""Actualizaciones aditivas para bases AcadeQR creadas por el servidor anterior."""

COLUMNS = {
    "usuarios": {
        "documento": "VARCHAR(40) NULL",
        "ficha": "VARCHAR(20) NULL",
        "invitacion_hash": "CHAR(64) NULL",
        "invitacion_vence": "DATETIME NULL",
        "empresa": "VARCHAR(160) NULL",
        "programa": "VARCHAR(160) NULL",
        "sede": "VARCHAR(120) NULL",
        "avatar_color": "VARCHAR(20) DEFAULT '#006948'",
    },
    "sesiones": {
        "codigo_cohorte": "VARCHAR(40) NULL",
        "departamento": "VARCHAR(160) NULL",
        "sede": "VARCHAR(120) NOT NULL DEFAULT 'Sede Central'",
        "aula": "VARCHAR(80) NOT NULL DEFAULT 'Por asignar'",
        "hora_inicio": "TIME NOT NULL DEFAULT '08:00:00'",
        "hora_fin": "TIME NOT NULL DEFAULT '12:00:00'",
        "geocerca_metros": "INT NOT NULL DEFAULT 50",
        "gracia_minutos": "INT NOT NULL DEFAULT 15",
    },
    "asistencias": {
        "metodo": "VARCHAR(40) NOT NULL DEFAULT 'Dynamic QR'",
        "distancia_metros": "INT NULL",
        "firma_token": "VARCHAR(64) NULL",
        "nota": "VARCHAR(255) NULL",
        "fecha_registro": "DATE NULL",
    },
}

REQUIRED_TABLES = (*COLUMNS, "codigos_qr")


def prepare_mysql_schema(conn) -> None:
    """Añade solo columnas faltantes y completa los campos derivados de filas antiguas."""
    with conn.cursor() as cursor:
        cursor.execute("SELECT GET_LOCK(CONCAT(DATABASE(), ':acadeqr-schema-v1'), 10) AS acquired")
        if cursor.fetchone()["acquired"] != 1:
            raise RuntimeError("No se pudo obtener el bloqueo de inicialización de AcadeQR.")
        try:
            cursor.execute(
                """
                SELECT TABLE_NAME AS name, COLUMN_NAME AS column_name, IS_NULLABLE AS nullable
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE()
                  AND TABLE_NAME IN ('usuarios', 'sesiones', 'asistencias', 'codigos_qr')
                """
            )
            tables = {}
            for row in cursor.fetchall():
                tables.setdefault(row["name"], {})[row["column_name"]] = row["nullable"] == "YES"
            if any(table not in tables for table in REQUIRED_TABLES):
                raise RuntimeError("La base MySQL de AcadeQR está incompleta. Inicialízala con backend/init_db.py.")

            for table, definitions in COLUMNS.items():
                missing = [
                    f"ADD COLUMN `{column}` {definition}"
                    for column, definition in definitions.items()
                    if column not in tables[table]
                ]
                if missing:
                    cursor.execute(f"ALTER TABLE `{table}` " + ", ".join(missing))

            if tables["sesiones"].get("codigo_cohorte", True):
                cursor.execute(
                    "UPDATE sesiones SET codigo_cohorte = CONCAT('COH-', LEFT(id, 36)) WHERE codigo_cohorte IS NULL"
                )
            if tables["asistencias"].get("fecha_registro", True):
                cursor.execute(
                    "UPDATE asistencias SET fecha_registro = DATE(registrado_en) WHERE fecha_registro IS NULL"
                )
        finally:
            cursor.execute("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':acadeqr-schema-v1'))")
