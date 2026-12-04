"""Crea el primer administrador activo desde la terminal del servidor."""

import os
from getpass import getpass

from fastapi import HTTPException
from pydantic import ValidationError

from app import UserRegisterRequest, get_db_connection, insert_user_account
from mysql_compat import prepare_mysql_schema
from sqlite_fallback import demo_seed_enabled


def main() -> int:
    connection = get_db_connection()
    try:
        sqlite = getattr(connection, "is_sqlite_fallback", False)
        if sqlite and (demo_seed_enabled() or os.getenv("FORCE_SQLITE", "").lower() not in ("1", "true", "yes")):
            print("Conecta MySQL o selecciona explícitamente una base SQLite sin datos de demostración.")
            return 1

        if not sqlite:
            prepare_mysql_schema(connection)
        with connection.cursor() as cursor:
            cursor.execute("SELECT id FROM usuarios WHERE rol = 'ADMIN' AND activo = 1 LIMIT 1")
            if cursor.fetchone():
                print("Ya hay un administrador activo. Usa esa cuenta para ingresar al portal.")
                return 1

            name = input("Nombre del administrador: ").strip()
            email = input("Correo del administrador: ").strip().lower()
            password = getpass("Contraseña del administrador: ")
            confirmation = getpass("Confirma la contraseña: ")
            if password != confirmation:
                print("Las contraseñas no coinciden.")
                return 1
            if (
                len(password) < 12
                or len(password.encode("utf-8")) > 72
                or not any(c.isupper() for c in password)
                or not any(c.islower() for c in password)
                or not any(c.isdecimal() for c in password)
            ):
                print("Usa al menos 12 caracteres con mayúscula, minúscula y número, hasta 72 bytes.")
                return 1
            try:
                account = UserRegisterRequest(nombre=name, email=email, password=password, rol="ADMIN")
            except ValidationError:
                print("Revisa el nombre y el correo de la cuenta.")
                return 1

            if sqlite:
                cursor.execute("BEGIN IMMEDIATE")
            else:
                cursor.execute("SELECT GET_LOCK(CONCAT(DATABASE(), ':acadeqr-first-admin'), 5) AS acquired")
                if cursor.fetchone()["acquired"] != 1:
                    print("Ya se está preparando otra cuenta. Intenta nuevamente.")
                    return 1
            try:
                cursor.execute("SELECT id FROM usuarios WHERE rol = 'ADMIN' AND activo = 1 LIMIT 1")
                if cursor.fetchone():
                    print("Ya hay un administrador activo.")
                    return 1
                insert_user_account(cursor, account)
                if sqlite:
                    cursor.execute("COMMIT")
            finally:
                if not sqlite:
                    cursor.execute("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':acadeqr-first-admin'))")
    except HTTPException as exc:
        print(exc.detail)
        return 1
    finally:
        connection.close()

    print("Administrador creado. Ingresa en /admin con tu correo y contraseña.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (KeyboardInterrupt, EOFError):
        print("\nCreación cancelada.")
        raise SystemExit(1)
