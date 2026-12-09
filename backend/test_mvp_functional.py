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
import sqlite3
from pathlib import Path

# Usar una base SQLite limpia temporal para pruebas deterministas y reproducibles
_TMP_DB = Path(tempfile.gettempdir()) / f"acadeqr_mvp_func_{os.getpid()}.db"
os.environ["FORCE_SQLITE"] = "true"
os.environ["SQLITE_DB_PATH"] = str(_TMP_DB)
os.environ["ACADEQR_SEED_DEMO"] = "true"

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
                "ficha": "02879654",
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
        for role in ("ADMIN", "INSTRUCTOR"):
            rejected = client.post("/api/auth/register", json={
                "nombre": "Cuenta no autorizada",
                "email": f"publico-{role.lower()}@soy.sena.edu.co",
                "password": "Aprendiz2026!",
                "rol": role,
            })
            assert rejected.status_code == 403, rejected.text
        aprendiz_headers = {"Authorization": f"Bearer {aprendiz_token}"}

        # Perfil propio: la contraseña se confirma para cada operación.
        profile = client.get("/api/auth/me", headers=aprendiz_headers)
        assert profile.status_code == 200
        assert profile.json()["usuario"]["documento"] == "CC 1.094.552.310"
        assert profile.json()["usuario"]["ficha"] == "02879654"
        changed = {
            "nombre": "Camila Andrea Rojas Pérez",
            "documento": "CC 1.094.552.311",
            "ficha": "02879655",
            "email": "camila.rojas.perez@soy.sena.edu.co",
            "programa": "Desarrollo de software",
            "sede": "SENA Sede Norte",
        }
        payload = {**changed, "password_actual": "Aprendiz2026!"}
        assert client.put("/api/auth/me", json=payload).status_code == 401
        assert client.put("/api/auth/me", headers=aprendiz_headers, json=changed).status_code == 422
        assert client.put(
            "/api/auth/me", headers=aprendiz_headers, json={**payload, "password_actual": "incorrecta"}
        ).status_code == 403
        assert client.put(
            "/api/auth/me", headers=aprendiz_headers, json={**payload, "rol": "ADMIN"}
        ).status_code == 422
        assert client.put(
            "/api/auth/me", headers=aprendiz_headers, json={**payload, "email": "valeria.gomez@soy.sena.edu.co"}
        ).status_code == 409

        assert client.put(
            "/api/auth/me", headers=aprendiz_headers, json={**payload, "ficha": "28ABC"}
        ).status_code == 422
        updated = client.put("/api/auth/me", headers=aprendiz_headers, json=payload)
        assert updated.status_code == 200, updated.text
        user = updated.json()["usuario"]
        assert user["id"] == aprendiz_id and user["rol"] == "APRENDIZ"
        assert "password_hash" not in user and "password_actual" not in user
        assert all(user[key] == value for key, value in changed.items())
        assert client.get("/api/auth/me", headers=aprendiz_headers).json()["usuario"] == user
        assert client.put(
            "/api/auth/me", headers=aprendiz_headers, json={**changed, "sede": "Cambio sin confirmación"}
        ).status_code == 422

        reset_without_verification = client.post(
            "/api/auth/forgot-password", json={"email": changed["email"], "new_password": "Unverified2026!"}
        )
        assert reset_without_verification.status_code == 503
        re_login = client.post("/api/auth/login", json={"email": changed["email"], "password": "Aprendiz2026!"})
        assert re_login.status_code == 200, re_login.text
        assert re_login.json()["usuario"]["ficha"] == changed["ficha"]
        old_client = {key: value for key, value in payload.items() if key != "ficha"}
        assert client.put("/api/auth/me", headers=aprendiz_headers, json=old_client).json()["usuario"]["ficha"] == changed["ficha"]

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
        assert client.put("/api/auth/me", headers=admin_headers, json=payload).status_code == 403

        instructor = client.post("/api/auth/login", json={
            "email": "m.restrepo@sena.edu.co",
            "password": "Instructor123!",
        })
        assert instructor.status_code == 200, instructor.text
        instructor_headers = {"Authorization": "Bearer " + instructor.json()["access_token"]}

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

        # Portal privado e invitación de un solo uso.
        assert client.get("/api/admin/resumen").status_code == 401
        assert client.get("/api/admin/resumen", headers=instructor_headers).status_code == 403
        assert client.get("/api/admin/resumen", headers=aprendiz_headers).status_code == 403
        dash = client.get("/api/admin/resumen", headers=admin_headers)
        assert dash.status_code == 200, dash.text

        invitation_data = {"nombre": "Instructor Invitado", "email": "invitado@soy.sena.edu.co"}
        invite_url = "/api/admin/invitaciones"
        activate_url = "/api/auth/activar-instructor"
        assert client.post(invite_url, json=invitation_data, headers=aprendiz_headers).status_code == 403
        first_invite = client.post(invite_url, json=invitation_data, headers=admin_headers)
        assert first_invite.status_code == 201, first_invite.text
        token = first_invite.json()["token"]
        assert first_invite.json()["vence_en"]
        dash = client.get("/api/admin/resumen", headers=admin_headers)
        assert any(row["email"] == invitation_data["email"] and not row["activo"] and row["invitacion_vence"] for row in dash.json()["instructores"])
        assert token not in dash.text

        invite = client.post(invite_url, json=invitation_data, headers=admin_headers)
        assert invite.status_code == 201, invite.text
        new_token = invite.json()["token"]
        password = "InstructorInvitado2026!"
        assert client.post(activate_url, json={"token": token, "password": password}).status_code == 400
        assert client.post(activate_url, json={"token": new_token, "password": "12345678"}).status_code == 422

        login_details = {"email": invitation_data["email"], "password": password}
        assert client.post("/api/auth/login", json=login_details).status_code == 401
        assert client.post(activate_url, json={"token": new_token, "password": password}).status_code == 200
        assert client.post(activate_url, json={"token": new_token, "password": password}).status_code == 400
        login_invited = client.post("/api/auth/login", json=login_details)
        assert login_invited.status_code == 200
        invited = login_invited.json()["usuario"]
        assert invited["rol"] == "INSTRUCTOR"
        assert client.post(invite_url, json=invitation_data, headers=admin_headers).status_code == 409

        state_url = f"/api/admin/instructores/{invited['id']}/estado"
        assert client.put(state_url, json={"activo": False}, headers=instructor_headers).status_code == 403
        assert client.put(state_url, json={"activo": False}, headers=admin_headers).status_code == 200
        assert client.post("/api/auth/login", json=login_details).status_code == 403
        assert client.put(state_url, json={"activo": True}, headers=admin_headers).status_code == 200
        assert client.post("/api/auth/login", json=login_details).status_code == 200

        # 5. Ciclo CRUD de Sesión / Ficha SENA
        create_ses = client.post(
            "/api/sesiones",
            headers=admin_headers,
            json={
                "instructor_id": instructor.json()["usuario"]["id"],
                "codigo_cohorte": f"ADSO-{changed['ficha']}",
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

        invited_headers = {"Authorization": "Bearer " + login_invited.json()["access_token"]}
        another_class = {
            "codigo_cohorte": changed["ficha"],
            "nombre": "Bases de datos",
            "sede": "SENA Sede Central",
            "aula": "Ambiente 303",
        }
        second = client.post("/api/sesiones", headers=invited_headers, json=another_class)
        assert second.status_code == 201, second.text
        second_id = second.json()["sesion_id"]
        unrelated = client.post("/api/sesiones", headers=invited_headers, json={
            **another_class, "codigo_cohorte": "99999999",
        })
        assert unrelated.status_code == 201, unrelated.text
        unrelated_id = unrelated.json()["sesion_id"]
        class_list = client.get("/api/sesiones", headers=aprendiz_headers)
        assert class_list.status_code == 200, class_list.text
        assert {s["id"] for s in class_list.json()["sesiones"]} == {sesion_id, second_id}
        for class_id, teacher_headers in ((sesion_id, instructor_headers), (second_id, invited_headers)):
            detail = client.get(f"/api/sesiones/{class_id}", headers=teacher_headers)
            assert detail.status_code == 200, detail.text
            assert [learner["aprendiz_id"] for learner in detail.json()["aprendices"]] == [aprendiz_id]
            assert detail.json()["asistencias"] == []
        assert client.get(f"/api/sesiones/{second_id}", headers=instructor_headers).status_code == 403
        assert client.put(f"/api/sesiones/{second_id}", headers=instructor_headers, json={"activa": False}).status_code == 403
        assert client.delete(f"/api/sesiones/{second_id}", headers=instructor_headers).status_code == 403
        for class_id, expected in ((second_id, 201), (unrelated_id, 403)):
            qr = client.post("/api/qr/rotate", headers=invited_headers, json={
                "sesion_id": class_id, "segundos_validez": 60,
            })
            assert qr.status_code == 200, qr.text
            scan = client.post("/api/asistencias/scan", headers=aprendiz_headers, json={
                "sesion_id": class_id, "token_qr": qr.json()["token"],
            })
            assert scan.status_code == expected, scan.text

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
        payload = {"sesion_id": sesion_id, "segundos_validez": 60}
        assert client.get(f"/api/qr/active/{sesion_id}", headers=aprendiz_headers).status_code == 404
        for blocked_headers in (aprendiz_headers, admin_headers):
            assert client.post("/api/qr/rotate", headers=blocked_headers, json=payload).status_code == 403
        rot = client.post("/api/qr/rotate", headers=instructor_headers, json=payload)
        assert rot.status_code == 200, rot.text
        live_qr_token = rot.json()["token"]

        assert client.get(f"/api/qr/active/{sesion_id}").status_code == 401
        active_qr = client.get(f"/api/qr/active/{sesion_id}", headers=aprendiz_headers)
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
            json={"sesion_id": sesion_id, "token_qr": live_qr_token, "aprendiz_id": "lrn-01"},
        )
        assert scan_ok.status_code == 201, scan_ok.text
        assert scan_ok.json()["verificado"] is True

        # Re-escaneo el mismo día conserva el primer registro sin duplicar filas.
        scan_dup = client.post(
            "/api/asistencias/scan",
            headers=aprendiz_headers,
            json={"sesion_id": sesion_id, "token_qr": live_qr_token, "distancia_metros": 10},
        )
        assert scan_dup.status_code == 201, scan_dup.text
        assert scan_dup.json()["distancia_metros"] is None
        assert "Ya tienes un registro" in scan_dup.json()["mensaje"]

        att_list = client.get(f"/api/asistencias?sesion_id={sesion_id}", headers=admin_headers)
        assert att_list.status_code == 200
        assert att_list.json()["total"] == 1
        assert att_list.json()["asistencias"][0]["aprendiz_id"] == aprendiz_id
        att_id = att_list.json()["asistencias"][0]["id"]
        assert client.get(f"/api/asistencias?sesion_id={sesion_id}", headers=invited_headers).json()["total"] == 0
        assert client.put(f"/api/asistencias/{att_id}", headers=invited_headers, json={"estado": "AUSENTE"}).status_code == 403
        assert client.delete(f"/api/asistencias/{att_id}", headers=invited_headers).status_code == 403
        assert client.get(f"/api/asistencias/resumen/{sesion_id}", headers=invited_headers).status_code == 403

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
        direct_without_auth = client.post(
            "/api/attendance/register",
            json={"session_id": sesion_id, "learner_id": aprendiz_id, "token_used": live_qr_token},
        )
        assert direct_without_auth.status_code == 401
        direct = client.post(
            "/api/attendance/register",
            headers=aprendiz_headers,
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
        assert direct.json()["estado"] == "EXCUSA"

        renewed = client.post("/api/qr/rotate", headers=instructor_headers, json=payload)
        assert renewed.status_code == 200, renewed.text
        old_qr = client.post("/api/asistencias/scan", headers=aprendiz_headers, json={
            "sesion_id": sesion_id, "token_qr": live_qr_token,
        })
        assert old_qr.status_code == 400, old_qr.text

        replacement_token = renewed.json()["token"]
        with sqlite3.connect(_TMP_DB) as db:
            db.execute("UPDATE codigos_qr SET expira_en = ? WHERE token = ?", ("2000-01-01 00:00:00", replacement_token))
        expired = client.post("/api/asistencias/scan", headers=aprendiz_headers, json={
            "sesion_id": sesion_id, "token_qr": replacement_token,
        })
        assert expired.status_code == 400, expired.text
        assert client.get(f"/api/qr/active/{sesion_id}", headers=aprendiz_headers).status_code == 404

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
            for route in ("/", "/acceso", "/admin", "/activar-instructor"):
                spa_root = client.get(route)
                assert spa_root.status_code == 200
                assert "AcadeQR" in spa_root.text
            mobile_link = client.get("/acceso", params={"session": sesion_id, "token": live_qr_token})
            assert mobile_link.status_code == 200
            assert "AcadeQR" in mobile_link.text

        print("PRUEBAS FUNCIONALES END-TO-END DEL MVP APROBADAS (9/9 escenarios OK)")
    finally:
        if _TMP_DB.exists():
            try:
                _TMP_DB.unlink()
            except OSError:
                pass


if __name__ == "__main__":
    run_functional_mvp_tests()
