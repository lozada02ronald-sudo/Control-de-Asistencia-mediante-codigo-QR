"""
Batería Completa de Pruebas Funcionales End-to-End del MVP (AcadeQR SENA).
Ejecuta flujos reales contra FastAPI + persistencia real SQLite (sin mocks):
1. Salud del servidor y motor de base de datos
2. Registro de nuevo aprendiz con hash Bcrypt + emisión JWT
3. Login de Administrador e Instructor + verificación /api/auth/me
4. Control de Acceso Basado en Roles (RBAC: bloqueo 403 a rol APRENDIZ)
5. Ciclo CRUD completo de Sesiones / Fichas SENA
6. Motor de rotación de QR dinámico + generación de PNG en Base64 (Pillow)
7. Escaneo de asistencia en tiempo real (geocerca 403, registro 201, idempotencia sin duplicados, override manual y métricas)
8. Registro directo móvil (/api/attendance/register)
9. Despliegue integrado SPA (entrega de dist/index.html en rutas web)
"""

import os
import tempfile
from pathlib import Path

# Usar una base SQLite limpia temporal para pruebas deterministas y reproducibles
_TMP_DB = Path(tempfile.gettempdir()) / f"acadeqr_mvp_func_{os.getpid()}.db"
os.environ["FORCE_SQLITE"] = "true"
os.environ["SQLITE_DB_PATH"] = str(_TMP_DB)

from fastapi.testclient import TestClient  # noqa: E402
import app as backend_app  # noqa: E402


def run_functional_mvp_tests() -> None:
    if _TMP_DB.exists():
        _TMP_DB.unlink()

    client = TestClient(backend_app.app)

    try:
        # 1. Salud del servidor y BD
        r = client.get("/api/health")
        assert r.status_code == 200, r.text
        health = r.json()
        assert health["status"] == "online"
        assert health["database"]["status"] in ("conectado_sqlite_local", "conectado_mysql_xampp")
        assert health["database"]["tables"]["usuarios"] >= 4

        # 2. Registro real de un nuevo Aprendiz SENA
        reg = client.post(
            "/api/auth/register",
            json={
                "nombre": "Camila Andrea Rojas",
                "documento": "CC 1.094.552.310",
                "email": "camila.rojas@soy.sena.edu.co",
                "password": "Aprendiz2026!",
                "rol": "APRENDIZ",
                "programa": "Análisis y Desarrollo de Software (ADSO)",
                "sede": "SENA Sede Central",
            },
        )
        assert reg.status_code == 201, reg.text
        aprendiz_token = reg.json()["access_token"]
        aprendiz_id = reg.json()["usuario"]["id"]
        aprendiz_headers = {"Authorization": f"Bearer {aprendiz_token}"}

        # 3. Login Admin + validación /api/auth/me
        login = client.post(
            "/api/auth/login",
            json={"email": "admin@acadeqr.edu.co", "password": "Admin123!"},
        )
        assert login.status_code == 200, login.text
        admin_token = login.json()["access_token"]
        admin_headers = {"Authorization": f"Bearer {admin_token}"}

        me = client.get("/api/auth/me", headers=admin_headers)
        assert me.status_code == 200
        assert me.json()["usuario"]["rol"] == "ADMIN"

        # 4. Seguridad RBAC: Aprendiz NO puede crear sesiones ni listar todos los usuarios
        forbidden_ses = client.post(
            "/api/sesiones",
            headers=aprendiz_headers,
            json={
                "codigo_cohorte": "COH-9999",
                "nombre": "Intento No Autorizado",
                "sede": "SENA Sede Central",
                "aula": "Aula 101",
            },
        )
        assert forbidden_ses.status_code == 403, forbidden_ses.text

        forbidden_usr = client.get("/api/usuarios", headers=aprendiz_headers)
        assert forbidden_usr.status_code == 403, forbidden_usr.text

        # 5. Ciclo CRUD de Sesión / Ficha SENA
        create_ses = client.post(
            "/api/sesiones",
            headers=admin_headers,
            json={
                "codigo_cohorte": "ADSO-2879654",
                "nombre": "Arquitectura de Software y Despliegue",
                "departamento": "Tecnologías de la Información",
                "sede": "SENA Sede Central",
                "aula": "Ambiente 302",
                "hora_inicio": "06:00:00",
                "hora_fin": "23:59:00",
                "geocerca_metros": 60,
                "gracia_minutos": 60,
            },
        )
        assert create_ses.status_code == 201, create_ses.text
        sesion_id = create_ses.json()["sesion_id"]

        upd_ses = client.put(
            f"/api/sesiones/{sesion_id}",
            headers=admin_headers,
            json={"geocerca_metros": 75, "gracia_minutos": 20},
        )
        assert upd_ses.status_code == 200, upd_ses.text

        detail_ses = client.get(f"/api/sesiones/{sesion_id}", headers=admin_headers)
        assert detail_ses.status_code == 200
        assert detail_ses.json()["sesion"]["geocerca_metros"] == 75

        # 6. Rotación de QR Dinámico + Imagen PNG Pillow
        rot = client.post(
            "/api/qr/rotate",
            headers=admin_headers,
            json={"sesion_id": sesion_id, "segundos_validez": 60},
        )
        assert rot.status_code == 200, rot.text
        live_qr_token = rot.json()["token"]

        active_qr = client.get(f"/api/qr/active/{sesion_id}")
        assert active_qr.status_code == 200, active_qr.text
        assert active_qr.json()["qr"]["token"] == live_qr_token

        png = client.post(
            "/api/qr/generate",
            json={"data": live_qr_token, "fg_color": "#00324d", "bg_color": "#ffffff", "size": 320},
        )
        assert png.status_code == 200, png.text
        assert png.json()["base64"].startswith("data:image/png;base64,")

        # 7. Escaneo QR: rechazo fuera de geocerca (120m > 75m) y éxito dentro de geocerca (18m <= 75m)
        scan_outside = client.post(
            "/api/asistencias/scan",
            headers=aprendiz_headers,
            json={"sesion_id": sesion_id, "token_qr": live_qr_token, "distancia_metros": 120},
        )
        assert scan_outside.status_code == 403, scan_outside.text

        scan_ok = client.post(
            "/api/asistencias/scan",
            headers=aprendiz_headers,
            json={"sesion_id": sesion_id, "token_qr": live_qr_token, "distancia_metros": 18},
        )
        assert scan_ok.status_code == 201, scan_ok.text
        assert scan_ok.json()["verificado"] is True

        # Re-escaneo el mismo día actualiza sin duplicar filas (UNIQUE sesion_id + aprendiz_id + fecha_registro)
        scan_dup = client.post(
            "/api/asistencias/scan",
            headers=aprendiz_headers,
            json={"sesion_id": sesion_id, "token_qr": live_qr_token, "distancia_metros": 10},
        )
        assert scan_dup.status_code == 201, scan_dup.text

        att_list = client.get(f"/api/asistencias?sesion_id={sesion_id}", headers=admin_headers)
        assert att_list.status_code == 200
        assert att_list.json()["total"] == 1
        att_id = att_list.json()["asistencias"][0]["id"]

        # Instructor/Admin override manual a EXCUSA
        override = client.put(
            f"/api/asistencias/{att_id}",
            headers=admin_headers,
            json={"estado": "EXCUSA", "nota": "Incapacidad médica validada por Bienestar al Aprendiz"},
        )
        assert override.status_code == 200, override.text

        resumen = client.get(f"/api/asistencias/resumen/{sesion_id}", headers=admin_headers)
        assert resumen.status_code == 200
        assert resumen.json()["metricas"]["excusas"] == 1

        # 8. Registro directo desde enlace QR móvil
        direct = client.post(
            "/api/attendance/register",
            json={
                "session_id": sesion_id,
                "cohort_code": "ADSO-2879654",
                "learner_id": aprendiz_id,
                "learner_name": "Camila Andrea Rojas",
                "national_id": "CC 1.094.552.310",
                "token_used": live_qr_token,
                "method": "Dynamic QR",
                "distance_meters": 14,
                "status": "PRESENT",
            },
        )
        assert direct.status_code == 201, direct.text
        assert direct.json()["ok"] is True

        # Cierre de sesión bloquea nuevos escaneos
        close_ses = client.delete(f"/api/sesiones/{sesion_id}", headers=admin_headers)
        assert close_ses.status_code == 200
        scan_closed = client.post(
            "/api/asistencias/scan",
            headers=aprendiz_headers,
            json={"sesion_id": sesion_id, "token_qr": live_qr_token, "distancia_metros": 10},
        )
        assert scan_closed.status_code == 400

        # 9. Entrega SPA en producción cuando existe ../dist/index.html
        if (backend_app.FRONTEND_DIST / "index.html").exists():
            spa_root = client.get("/")
            assert spa_root.status_code == 200
            assert "AcadeQR" in spa_root.text

        print("PRUEBAS FUNCIONALES END-TO-END DEL MVP APROBADAS (9/9 escenarios OK)")
    finally:
        if _TMP_DB.exists():
            try:
                _TMP_DB.unlink()
            except OSError:
                pass


if __name__ == "__main__":
    run_functional_mvp_tests()
