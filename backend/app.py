"""
AcadeQR — API REST Completa en Python (FastAPI + MySQL XAMPP)
Control de Asistencia mediante Código QR Dinámico

Incluye:
- Base de datos MySQL (acadeqr_db en XAMPP)
- Autenticación JWT y Hashing seguro con Bcrypt
- Autorización basada en roles (RBAC: ADMIN, INSTRUCTOR, APRENDIZ)
- Operaciones CRUD completas para Usuarios, Sesiones y Asistencias
- Motor de generación y rotación de Códigos QR con Pillow
- Documentación OpenAPI / Swagger automática e interactiva
"""

import base64
import datetime
import hashlib
import hmac
import io
import os
import secrets
import smtplib
import socket
import sqlite3
import ssl
import threading
import uuid
from contextlib import asynccontextmanager
from email.message import EmailMessage
from pathlib import Path
from typing import Annotated, Any, Dict, List, Literal, Optional

import bcrypt
import jwt
import pymysql
import pymysql.cursors
import qrcode
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Security, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageDraw, ImageFont
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from mysql_compat import prepare_mysql_schema
from sqlite_fallback import get_sqlite_connection

# ==========================================================
# Configuración y Variables de Entorno
# ==========================================================
def _load_local_env() -> None:
    root_dir = Path(__file__).resolve().parent.parent
    for env_path in (root_dir / ".env", Path(__file__).resolve().parent / ".env"):
        if not env_path.is_file():
            continue
        try:
            for raw_line in env_path.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                val = val.strip().strip('"').strip("'")
                if key and key not in os.environ:
                    os.environ[key] = val
        except OSError:
            pass


_load_local_env()

DB_HOST = os.getenv("DB_HOST", "localhost")
DB_PORT = int(os.getenv("DB_PORT", "3306"))
DB_USER = os.getenv("DB_USER", "root")
DB_PASSWORD = os.getenv("DB_PASSWORD", "")
DB_NAME = os.getenv("DB_NAME", "acadeqr_db")

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "").strip()
SMTP_FROM = os.getenv("SMTP_FROM", "").strip() or SMTP_USER

JWT_SECRET = os.getenv("JWT_SECRET") or secrets.token_urlsafe(48)
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_HOURS = 24

_OTP_STORE: Dict[str, Dict[str, Any]] = {}
_OTP_LOCK = threading.Lock()
OTP_TTL_SECONDS = 600
OTP_MAX_ATTEMPTS = 5


def _mask_email(email: str) -> str:
    local, _, domain = email.partition("@")
    visible = local[:2] if len(local) > 2 else local[:1]
    return f"{visible}***@{domain}"


def _send_otp_email(recipient: str, user_name: str, code: str) -> tuple[bool, Optional[str]]:
    if not SMTP_USER or not SMTP_PASSWORD:
        return False, "SMTP no configurado"

    msg = EmailMessage()
    msg["Subject"] = f"AcadeQR · Tu código de verificación es {code}"
    msg["From"] = SMTP_FROM or SMTP_USER
    msg["To"] = recipient
    msg.set_content(
        f"Hola {user_name},\n\n"
        f"Tu código de verificación para restablecer la contraseña en AcadeQR es:\n\n"
        f"    {code}\n\n"
        f"Este código vence en 10 minutos. Si no solicitaste este cambio, ignora este mensaje.\n"
    )
    msg.add_alternative(
        f"""
        <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
          <h2 style="color:#00324D;margin:0 0 12px;">AcadeQR · Código de verificación</h2>
          <p style="color:#334155;font-size:14px;">Hola <strong>{user_name}</strong>,</p>
          <p style="color:#334155;font-size:14px;">Usa el siguiente código de 6 dígitos para restablecer tu contraseña:</p>
          <div style="margin:20px 0;padding:16px;background:#f4f6f9;border-radius:10px;text-align:center;font-size:28px;font-weight:800;letter-spacing:6px;color:#00324D;">
            {code}
          </div>
          <p style="color:#64748b;font-size:12px;">Válido por 10 minutos. Si no solicitaste este código, puedes ignorar este correo.</p>
        </div>
        """,
        subtype="html",
    )

    try:
        context = ssl.create_default_context()
        if SMTP_PORT == 465:
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, context=context, timeout=12) as server:
                server.login(SMTP_USER, SMTP_PASSWORD)
                server.send_message(msg)
        else:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=12) as server:
                server.starttls(context=context)
                server.login(SMTP_USER, SMTP_PASSWORD)
                server.send_message(msg)
        return True, None
    except Exception as exc:
        return False, str(exc)

# ==========================================================
# Inicialización de la Aplicación FastAPI con Swagger
# ==========================================================
@asynccontextmanager
async def lifespan(_app: FastAPI):
    conn = get_db_connection()
    try:
        if not getattr(conn, "is_sqlite_fallback", False):
            prepare_mysql_schema(conn)
    finally:
        conn.close()
    yield


app = FastAPI(
    lifespan=lifespan,
    title="AcadeQR — API REST Institucional",
    description="""
API RESTful profesional para el control y verificación de asistencia académica mediante códigos QR dinámicos rotativos.

### Funcionalidades Principales:
* **Autenticación & Autorización:** JWT Tokens con control de acceso basado en roles (`ADMIN`, `INSTRUCTOR`, `APRENDIZ`).
* **CRUD de Usuarios:** Gestión completa de directivos, instructores y aprendices.
* **CRUD de Sesiones:** Creación, monitoreo en vivo, reglas de geocerca y margen de gracia.
* **Motor QR Dinámico:** Rotación de tokens temporales de sesión e imágenes QR personalizadas con Pillow.
* **Registro y Validación de Asistencia:** Verificación en tiempo real de token, proximidad geográfica y cálculo automático de puntualidad o tardanza.
    """,
    version="3.1.0",
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_tags=[
        {"name": "Autenticación", "description": "Endpoints de registro, inicio de sesión y perfil de usuario."},
        {"name": "Usuarios", "description": "CRUD y gestión de aprendices, instructores y administradores."},
        {"name": "Sesiones de Clase", "description": "CRUD de sesiones académicas, parámetros de geocerca y estado en vivo."},
        {"name": "Códigos QR Dinámicos", "description": "Generación visual y rotación de tokens temporales para proyector y escáner."},
        {"name": "Asistencias", "description": "Validación de escaneo, listados, modificaciones manuales y reportes métricos."},
    ],
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

security = HTTPBearer(auto_error=False)


# ==========================================================
# Manejo de Conexión a Base de Datos (MySQL XAMPP + Respaldo SQLite)
# ==========================================================
def get_db_connection():
    if os.getenv("FORCE_SQLITE", "").lower() in ("1", "true", "yes"):
        return get_sqlite_connection()
    require_mysql = os.getenv("ACADEQR_REQUIRE_MYSQL", "").lower() in ("1", "true", "yes")
    try:
        return pymysql.connect(
            host=DB_HOST,
            port=DB_PORT,
            user=DB_USER,
            password=DB_PASSWORD,
            database=DB_NAME,
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=True,
            charset="utf8mb4",
            connect_timeout=2,
        )
    except pymysql.MySQLError as error:
        if require_mysql:
            raise HTTPException(
                status_code=503,
                detail="No se pudo conectar a MySQL de XAMPP. Comprueba que MySQL esté iniciado.",
            ) from error
        # Respaldo transparente en disco (SQLite) cuando XAMPP MySQL no está iniciado
        return get_sqlite_connection()


# ==========================================================
# Utilidades de Seguridad (Bcrypt & JWT)
# ==========================================================
def hash_password(plain_password: str) -> str:
    return bcrypt.hashpw(plain_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False


def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=JWT_EXPIRE_HOURS)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, JWT_SECRET, algorithm=JWT_ALGORITHM)


def get_current_user(credentials: Optional[HTTPAuthorizationCredentials] = Security(security)) -> dict:
    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Se requiere token de autenticación Bearer en el encabezado Authorization.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = credentials.credentials
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token inválido.")
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="El token ha expirado.")
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token no válido o corrupto.")

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT id, nombre, documento, ficha, email, rol, programa, sede, activo FROM usuarios WHERE id = %s", (user_id,))
            user = cursor.fetchone()
            if not user or not user["activo"]:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario inactivo o no encontrado.")
            return user
    finally:
        conn.close()


def require_roles(allowed_roles: List[str]):
    def role_checker(current_user: dict = Depends(get_current_user)):
        if current_user["rol"] not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Acceso denegado. Se requiere uno de los siguientes roles: {', '.join(allowed_roles)}",
            )
        return current_user

    return role_checker


# ==========================================================
# Esquemas Pydantic para Validación y Documentación
# ==========================================================
FichaNumber = Annotated[str, Field(pattern=r"^[0-9]{1,20}$")]


class UserRegisterRequest(BaseModel):
    nombre: str = Field(..., min_length=3, max_length=120, example="Estefanía Olaya")
    documento: Optional[str] = Field(None, example="CC 1.025.889.102")
    ficha: Optional[FichaNumber] = None
    email: EmailStr = Field(..., example="estefania.olaya@soy.sena.edu.co")
    password: str = Field(..., min_length=6, example="ClaveSegura123")
    rol: Literal["ADMIN", "INSTRUCTOR", "APRENDIZ"] = Field(default="APRENDIZ")
    programa: Optional[str] = Field(None, example="Tecnología en Desarrollo de Software")
    sede: Optional[str] = Field(None, example="Sede Central")


class InstructorInvitationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nombre: str = Field(min_length=3, max_length=120)
    email: EmailStr = Field(max_length=160)

    @field_validator("nombre", "email", mode="before")
    @classmethod
    def trim_invitation_fields(cls, value):
        return value.strip() if isinstance(value, str) else value


class InstructorActivationRequest(BaseModel):
    token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")
    password: str = Field(min_length=8, max_length=72)


class InstructorStatusRequest(BaseModel):
    activo: bool


class UserLoginRequest(BaseModel):
    email: EmailStr = Field(..., example="admin@acadeqr.edu.co")
    password: str = Field(..., example="Admin123!")


class LearnerProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nombre: str = Field(min_length=3, max_length=120)
    documento: Optional[str] = Field(max_length=40)
    ficha: Optional[FichaNumber] = None
    email: EmailStr = Field(max_length=160)
    programa: Optional[str] = Field(max_length=160)
    sede: Optional[str] = Field(max_length=120)
    password_actual: str = Field(min_length=1, max_length=72)

    @field_validator("nombre", "documento", "ficha", "email", "programa", "sede", mode="before")
    @classmethod
    def trim_profile_fields(cls, value):
        return value.strip() if isinstance(value, str) else value


class UserUpdateRequest(BaseModel):
    nombre: Optional[str] = Field(None, min_length=3, max_length=120)
    documento: Optional[str] = None
    email: Optional[EmailStr] = None
    password: Optional[str] = Field(None, min_length=6)
    rol: Optional[Literal["ADMIN", "INSTRUCTOR", "APRENDIZ"]] = None
    programa: Optional[str] = None
    sede: Optional[str] = None
    activo: Optional[bool] = None


class SessionCreateRequest(BaseModel):
    instructor_id: Optional[str] = Field(None, description="ID del instructor. Si se omite, se usa el instructor autenticado.")
    codigo_cohorte: str = Field(..., example="COH-2841", max_length=40)
    nombre: str = Field(..., example="Mecatrónica Industrial y Control PLC", max_length=180)
    departamento: Optional[str] = Field("Automatización", max_length=160)
    sede: str = Field("Sede Técnica Norte", max_length=120)
    aula: str = Field("Taller B-204", max_length=80)
    fecha: Optional[str] = Field(None, example="2026-11-24", description="Formato YYYY-MM-DD. Por defecto hoy.")
    hora_inicio: str = Field("08:00:00", example="08:00:00")
    hora_fin: str = Field("12:00:00", example="12:00:00")
    geocerca_metros: int = Field(50, ge=10, le=500, description="Radio máximo permitido de geolocalización en metros.")
    gracia_minutos: int = Field(15, ge=0, le=60, description="Minutos de gracia antes de marcar tardanza.")


class SessionUpdateRequest(BaseModel):
    nombre: Optional[str] = None
    aula: Optional[str] = None
    activa: Optional[bool] = None
    geocerca_metros: Optional[int] = Field(None, ge=10, le=500)
    gracia_minutos: Optional[int] = Field(None, ge=0, le=60)


class QrRotateRequest(BaseModel):
    sesion_id: str = Field(..., example="ses-2841")
    segundos_validez: int = Field(default=30, ge=10, le=300)


class QrGenerateRequest(BaseModel):
    data: str = Field(..., example="ACADEQR:COH-2841:TK-882194:SEC-104")
    fg_color: str = Field("#006948", example="#006948")
    bg_color: str = Field("#ffffff", example="#ffffff")
    size: int = Field(420, ge=180, le=1024)
    badge_text: Optional[str] = Field("ACADEQR", max_length=12)


class AttendanceScanRequest(BaseModel):
    sesion_id: str = Field(..., example="ses-2841")
    token_qr: str = Field(..., example="ACADEQR:COH-2841:TK-882194:SEC-104")
    distancia_metros: Optional[int] = Field(None, ge=0, example=15, description="Distancia medida al aula, cuando está disponible.")
    aprendiz_id: Optional[str] = Field(None, description="ID del aprendiz. Si se omite, se toma del token de usuario autenticado.")


class AttendanceUpdateRequest(BaseModel):
    estado: Literal["PRESENTE", "TARDANZA", "AUSENTE", "EXCUSA"]
    nota: Optional[str] = Field(None, max_length=255)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr = Field(..., example="usuario@sena.edu.co")
    code: Optional[str] = Field(None, example="123456")
    new_password: Optional[str] = Field(None, min_length=6, example="NuevaClave123")


class RequestOtpRequest(BaseModel):
    email: EmailStr = Field(..., example="admin@acadeqr.edu.co")


class ResetPasswordOtpRequest(BaseModel):
    email: EmailStr = Field(..., example="admin@acadeqr.edu.co")
    code: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")
    new_password: str = Field(..., min_length=8, max_length=72)


class RecoverAccountRequest(BaseModel):
    query: str = Field(..., min_length=3, max_length=120)
    portal: Literal["public", "admin"] = "public"


class AttendanceRegisterDirectRequest(BaseModel):
    session_id: str = Field(..., example="ses-2841")
    cohort_code: Optional[str] = Field(None, example="COH-2841")
    learner_id: str = Field(..., example="usr-1")
    learner_name: Optional[str] = Field("Aprendiz", example="Andrés Felipe Morales")
    national_id: Optional[str] = Field("—", example="CC 1.088.341.552")
    token_used: Optional[str] = Field(None, example="ACADEQR:COH-2841:TK-882194:SEC-104")
    method: Optional[str] = Field("Dynamic QR", example="Dynamic QR")
    distance_meters: Optional[int] = Field(None, ge=0, example=15)
    status: Optional[str] = Field("PRESENT", example="PRESENT")


# ==========================================================
# 1. Endpoints de Diagnóstico y Salud
# ==========================================================
@app.get("/api/health", tags=["Autenticación"], summary="Verificar estado del API y Base de Datos")
def health_check():
    """Devuelve el estado operativo del motor Python y la conexión activa (MySQL XAMPP o SQLite local)."""
    db_status = "desconectado"
    db_driver = "MySQL 8 / MariaDB (XAMPP)"
    table_counts = {}
    try:
        conn = get_db_connection()
        is_sqlite = getattr(conn, "is_sqlite_fallback", False)
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
            for tbl in ["usuarios", "sesiones", "codigos_qr", "asistencias"]:
                cur.execute(f"SELECT COUNT(*) as c FROM `{tbl}`")
                table_counts[tbl] = cur.fetchone()["c"]
        conn.close()
        if is_sqlite:
            db_status = "conectado_sqlite_local"
            db_driver = "SQLite 3 Persistente (Respaldo Local SENA)"
        else:
            db_status = "conectado_mysql_xampp"
    except Exception as e:
        db_status = f"error: {str(e)}"

    return {
        "status": "online" if db_status.startswith("conectado_") else "error",
        "api_version": app.version,
        "engine": "Python 3 + FastAPI + JWT + Bcrypt",
        "database": {
            "driver": db_driver,
            "host": f"{DB_HOST}:{DB_PORT}",
            "name": DB_NAME,
            "status": db_status,
            "tables": table_counts,
        },
        "docs_url": "/docs",
    }


@app.get("/api/network-info", tags=["Autenticación"], summary="Detectar IP de red local para escaneo móvil")
def get_network_info():
    lan_ip = "127.0.0.1"
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        lan_ip = sock.getsockname()[0]
        sock.close()
    except Exception:
        try:
            lan_ip = socket.gethostbyname(socket.gethostname())
        except Exception:
            lan_ip = "127.0.0.1"
    return {"lan_ip": lan_ip}


# ==========================================================
# 2. Endpoints de Autenticación (Auth & JWT)
# ==========================================================
@app.post("/api/auth/register", tags=["Autenticación"], status_code=status.HTTP_201_CREATED, summary="Registrar nuevo usuario")
def register_user(req: UserRegisterRequest):
    if req.rol != "APRENDIZ":
        raise HTTPException(status_code=403, detail="Solo un administrador puede crear cuentas de personal.")
    return create_user_account(req)


@app.post("/api/auth/register-admin", tags=["Autenticación"], status_code=status.HTTP_201_CREATED, summary="Crear usuario Administrador desde el portal administrativo")
def register_admin_portal_user(req: UserRegisterRequest):
    """Permite crear cuentas exclusivas de Administrador desde el portal /admin."""
    if req.rol != "ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El registro en el portal administrativo es exclusivo para el rol ADMIN.",
        )
    return create_user_account(req)


def insert_user_account(cursor, req: UserRegisterRequest) -> str:
    cursor.execute("SELECT id FROM usuarios WHERE email = %s", (req.email,))
    if cursor.fetchone():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="El correo ya se encuentra registrado.")

    user_id = f"usr-{uuid.uuid4().hex[:8]}"
    pwd_hash = hash_password(req.password)
    cursor.execute(
        """
        INSERT INTO usuarios (id, nombre, documento, ficha, email, password_hash, rol, programa, sede, activo, actualizado_en)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 1, NOW())
        """,
        (user_id, req.nombre, req.documento, req.ficha, req.email, pwd_hash, req.rol, req.programa, req.sede),
    )
    return user_id


def create_user_account(req: UserRegisterRequest):
    """Crea una cuenta con contraseña encriptada usando Bcrypt."""
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            user_id = insert_user_account(cursor, req)

        token = create_access_token({"sub": user_id, "email": req.email, "rol": req.rol})
        return {
            "mensaje": "Usuario registrado exitosamente.",
            "access_token": token,
            "token_type": "bearer",
            "usuario": {
                "id": user_id,
                "nombre": req.nombre,
                "documento": req.documento,
                "ficha": req.ficha,
                "email": req.email,
                "rol": req.rol,
                "programa": req.programa,
                "sede": req.sede,
            },
        }
    finally:
        conn.close()


@app.get("/api/auth/identify", tags=["Autenticación"], summary="Identificar nombre y rol de un correo registrado")
def identify_account_by_email(email: str = Query(..., min_length=5, max_length=160)):
    normalized = email.strip().lower()
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT nombre, rol, activo
                FROM usuarios
                WHERE LOWER(TRIM(REPLACE(REPLACE(email, '\r', ''), '\n', ''))) = %s
                LIMIT 1
                """,
                (normalized,),
            )
            user = cursor.fetchone()
    finally:
        conn.close()

    if not user:
        return {"found": False}
    return {
        "found": True,
        "nombre": user["nombre"],
        "rol": user["rol"],
        "activo": bool(user["activo"]),
    }


@app.post("/api/auth/login", tags=["Autenticación"], summary="Iniciar sesión y obtener JWT")
def login_user(req: UserLoginRequest):
    """Verifica las credenciales en MySQL y retorna un token JWT Bearer válido por 24 horas."""
    normalized_email = str(req.email).strip().lower()
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT id, nombre, documento, ficha, TRIM(REPLACE(REPLACE(email, '\r', ''), '\n', '')) AS email,
                       password_hash, rol, programa, sede, activo
                FROM usuarios
                WHERE LOWER(TRIM(REPLACE(REPLACE(email, '\r', ''), '\n', ''))) = %s
                """,
                (normalized_email,),
            )
            user = cursor.fetchone()

            if not user or not verify_password(req.password, user["password_hash"]):
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Credenciales incorrectas (correo o contraseña).")

            if not user["activo"]:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="El usuario se encuentra inactivo.")

            token = create_access_token({"sub": user["id"], "email": user["email"], "rol": user["rol"]})

            return {
                "access_token": token,
                "token_type": "bearer",
                "usuario": {
                    "id": user["id"],
                    "nombre": user["nombre"],
                    "documento": user.get("documento"),
                    "ficha": user.get("ficha"),
                    "email": user["email"],
                    "rol": user["rol"],
                    "programa": user["programa"],
                    "sede": user["sede"],
                },
            }
    finally:
        conn.close()


@app.post("/api/auth/forgot-password", tags=["Autenticación"], summary="Consultar disponibilidad de recuperación")
def forgot_password(req: ForgotPasswordRequest):
    # El portal no tiene un canal de entrega de códigos verificados para cuentas del servidor.
    raise HTTPException(status_code=503, detail="Solicita la recuperación de tu cuenta a administración.")


@app.post("/api/auth/request-otp", tags=["Autenticación"], summary="Enviar código OTP de verificación al correo")
def request_password_otp(req: RequestOtpRequest):
    email = str(req.email).strip().lower()
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT id, nombre, email, rol, activo FROM usuarios WHERE LOWER(TRIM(REPLACE(REPLACE(email, '\r', ''), '\n', ''))) = %s",
                (email,),
            )
            user = cursor.fetchone()
    finally:
        conn.close()

    if not user or not user["activo"]:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No encontramos una cuenta activa asociada a ese correo.",
        )

    code = f"{100000 + secrets.randbelow(900000)}"
    code_hash = hashlib.sha256(code.encode("utf-8")).hexdigest()
    expires_at = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=OTP_TTL_SECONDS)

    with _OTP_LOCK:
        _OTP_STORE[email] = {
            "hash": code_hash,
            "expires_at": expires_at,
            "attempts": 0,
        }

    sent, smtp_error = _send_otp_email(email, user["nombre"], code)
    if sent:
        return {
            "enviado": True,
            "canal": "smtp",
            "smtp_configured": True,
            "mensaje": f"Enviamos un código de verificación de 6 dígitos a {email}. Revisa tu bandeja o spam.",
        }

    return {
        "enviado": False,
        "canal": "local",
        "smtp_configured": bool(SMTP_USER and SMTP_PASSWORD),
        "demo_code": code,
        "smtp_error": smtp_error if (SMTP_USER and SMTP_PASSWORD) else None,
        "mensaje": (
            f"No se pudo enviar por SMTP ({smtp_error}). Código temporal local (10 min): {code}"
            if (SMTP_USER and SMTP_PASSWORD)
            else f"Correo SMTP no configurado en .env todavía. Código temporal (10 min): {code}"
        ),
    }


@app.post("/api/auth/reset-password", tags=["Autenticación"], summary="Verificar código OTP y restablecer contraseña")
def reset_password_with_otp(req: ResetPasswordOtpRequest):
    email = str(req.email).strip().lower()
    if len(req.new_password.encode("utf-8")) > 72:
        raise HTTPException(status_code=400, detail="La contraseña admite hasta 72 bytes.")
    if (
        not any(c.isupper() for c in req.new_password)
        or not any(c.islower() for c in req.new_password)
        or not any(c.isdigit() for c in req.new_password)
    ):
        raise HTTPException(
            status_code=400,
            detail="La contraseña debe incluir mayúscula, minúscula y número.",
        )

    now = datetime.datetime.now(datetime.timezone.utc)
    with _OTP_LOCK:
        entry = _OTP_STORE.get(email)
        if not entry or now > entry["expires_at"]:
            _OTP_STORE.pop(email, None)
            raise HTTPException(status_code=400, detail="El código de verificación expiró o no fue solicitado.")
        if entry["attempts"] >= OTP_MAX_ATTEMPTS:
            _OTP_STORE.pop(email, None)
            raise HTTPException(status_code=429, detail="Demasiados intentos. Solicita un código nuevo.")
        candidate_hash = hashlib.sha256(req.code.strip().encode("utf-8")).hexdigest()
        if not hmac.compare_digest(candidate_hash, entry["hash"]):
            entry["attempts"] += 1
            raise HTTPException(status_code=400, detail="El código de verificación es incorrecto.")
        _OTP_STORE.pop(email, None)

    new_hash = hash_password(req.new_password)
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "UPDATE usuarios SET password_hash = %s, actualizado_en = CURRENT_TIMESTAMP WHERE LOWER(TRIM(REPLACE(REPLACE(email, '\r', ''), '\n', ''))) = %s AND activo = 1",
                (new_hash, email),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="No se encontró la cuenta activa.")
    finally:
        conn.close()

    return {
        "actualizado": True,
        "mensaje": "Contraseña actualizada correctamente en la base de datos. Ya puedes iniciar sesión.",
    }


@app.post("/api/auth/recover-account", tags=["Autenticación"], summary="Recuperar usuario/correo institucional olvidado")
def recover_account_hint(req: RecoverAccountRequest):
    raw_query = req.query.strip()
    digits_only = "".join(ch for ch in raw_query if ch.isdigit())
    words = [w for w in raw_query.split() if len(w) >= 2]
    if not words:
        words = [raw_query]

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            conditions = ["activo = 1"]
            params: List[Any] = []
            if req.portal == "admin":
                conditions.append("rol = 'ADMIN'")

            if len(digits_only) >= 4 and len(digits_only) == len(raw_query.replace(".", "").replace("-", "").replace(" ", "")):
                digits_term = f"%{digits_only}%"
                conditions.append(
                    "(REPLACE(REPLACE(COALESCE(documento, ''), '.', ''), ' ', '') LIKE %s OR COALESCE(ficha, '') LIKE %s)"
                )
                params.extend([digits_term, digits_term])
            else:
                for word in words:
                    w_term = f"%{word}%"
                    conditions.append(
                        "(LOWER(nombre) LIKE LOWER(%s) OR LOWER(COALESCE(documento, '')) LIKE LOWER(%s) OR COALESCE(ficha, '') LIKE %s OR LOWER(email) LIKE LOWER(%s))"
                    )
                    params.extend([w_term, w_term, w_term, w_term])

            sql = f"""
                SELECT nombre, documento, ficha, TRIM(REPLACE(REPLACE(email, '\r', ''), '\n', '')) AS email, rol
                FROM usuarios
                WHERE {' AND '.join(conditions)}
                ORDER BY creado_en DESC
                LIMIT 5
            """
            cursor.execute(sql, tuple(params))
            rows = cursor.fetchall()
    finally:
        conn.close()

    if not rows:
        raise HTTPException(
            status_code=404,
            detail="No se encontró ninguna cuenta activa asociada a ese nombre o documento.",
        )

    matches = [
        {
            "nombre": r["nombre"],
            "rol": r["rol"],
            "masked_email": _mask_email(r["email"]),
            "email": r["email"] if (digits_only and len(digits_only) >= 6 and "".join(ch for ch in (r.get("documento") or "") if ch.isdigit()) == digits_only) else None,
        }
        for r in rows
    ]
    primary = matches[0]
    return {
        "nombre": primary["nombre"],
        "rol": primary["rol"],
        "masked_email": primary["masked_email"],
        "email": primary["email"],
        "matches": matches,
    }


@app.get("/api/auth/me", tags=["Autenticación"], summary="Obtener perfil del usuario autenticado")
def get_current_user_profile(current_user: dict = Depends(get_current_user)):
    """Retorna los datos del usuario logueado extrayendo su identidad del Bearer Token."""
    return {"usuario": current_user}


@app.put("/api/auth/me", tags=["Autenticación"], summary="Actualizar datos propios de aprendiz")
def update_learner_profile(req: LearnerProfileUpdate, current_user: dict = Depends(require_roles(["APRENDIZ"]))):
    user_id = current_user["id"]
    email = str(req.email).lower()
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT password_hash FROM usuarios WHERE id = %s AND rol = 'APRENDIZ' AND activo = 1", (user_id,))
            credentials = cursor.fetchone()
            if not credentials or not verify_password(req.password_actual, credentials["password_hash"]):
                raise HTTPException(status_code=403, detail="La contraseña actual es incorrecta.")

            fields = (
                req.nombre, req.documento or None, email, req.programa or None, req.sede or None,
                "ficha" in req.model_fields_set, req.ficha,
            )
            cursor.execute(
                """
                UPDATE usuarios SET nombre = %s, documento = %s, email = %s, programa = %s, sede = %s,
                    ficha = CASE WHEN %s THEN %s ELSE ficha END, actualizado_en = NOW()
                WHERE id = %s AND rol = 'APRENDIZ' AND activo = 1 AND password_hash = %s
                """,
                (*fields, user_id, credentials["password_hash"]),
            )
            cursor.execute(
                """
                SELECT id, nombre, documento, ficha, email, rol, programa, sede, activo
                FROM usuarios
                WHERE id = %s AND rol = 'APRENDIZ' AND activo = 1 AND password_hash = %s
                """,
                (user_id, credentials["password_hash"]),
            )
            updated = cursor.fetchone()
            if not updated:
                raise HTTPException(status_code=403, detail="La cuenta cambió. Vuelve a iniciar sesión.")
            return {"usuario": updated}
    except pymysql.err.IntegrityError as exc:
        if exc.args[0] != 1062:
            raise
        raise HTTPException(status_code=409, detail="El correo ya está en uso.") from exc
    except sqlite3.IntegrityError as exc:
        if getattr(exc, "sqlite_errorcode", None) != sqlite3.SQLITE_CONSTRAINT_UNIQUE:
            raise
        raise HTTPException(status_code=409, detail="El correo ya está en uso.") from exc
    finally:
        conn.close()


# ==========================================================
# 3. Operaciones CRUD: Usuarios
# ==========================================================
@app.get("/api/usuarios", tags=["Usuarios"], summary="Listar usuarios (con filtros)")
def list_users(
    rol: Optional[str] = Query(None, description="Filtrar por ADMIN, INSTRUCTOR o APRENDIZ"),
    q: Optional[str] = Query(None, description="Búsqueda por nombre, documento o email"),
    current_user: dict = Depends(require_roles(["ADMIN", "INSTRUCTOR"])),
):
    """Permite listar los usuarios registrados. Protegido: Requiere rol ADMIN o INSTRUCTOR."""
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            query = "SELECT id, nombre, documento, email, rol, programa, sede, avatar_color, activo, creado_en FROM usuarios WHERE 1=1"
            params = []
            if rol:
                query += " AND rol = %s"
                params.append(rol.upper())
            if q:
                query += " AND (nombre LIKE %s OR documento LIKE %s OR email LIKE %s)"
                term = f"%{q}%"
                params.extend([term, term, term])

            query += " ORDER BY creado_en DESC"
            cursor.execute(query, tuple(params))
            usuarios = cursor.fetchall()
            return {"total": len(usuarios), "usuarios": usuarios}
    finally:
        conn.close()


@app.get("/api/usuarios/{usuario_id}", tags=["Usuarios"], summary="Obtener detalle de un usuario")
def get_user_detail(usuario_id: str, current_user: dict = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT id, nombre, documento, email, rol, programa, sede, avatar_color, activo, creado_en FROM usuarios WHERE id = %s",
                (usuario_id,),
            )
            user = cursor.fetchone()
            if not user:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado.")
            return {"usuario": user}
    finally:
        conn.close()


@app.post("/api/usuarios", tags=["Usuarios"], status_code=status.HTTP_201_CREATED, summary="Crear usuario (Solo ADMIN)")
def create_user_admin(req: UserRegisterRequest, current_user: dict = Depends(require_roles(["ADMIN"]))):
    return create_user_account(req)


@app.put("/api/usuarios/{usuario_id}", tags=["Usuarios"], summary="Actualizar usuario (Solo ADMIN)")
def update_user(usuario_id: str, req: UserUpdateRequest, current_user: dict = Depends(require_roles(["ADMIN"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT id FROM usuarios WHERE id = %s", (usuario_id,))
            if not cursor.fetchone():
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado.")

            fields, values = [], []
            if req.nombre is not None:
                fields.append("nombre = %s")
                values.append(req.nombre)
            if req.documento is not None:
                fields.append("documento = %s")
                values.append(req.documento)
            if req.email is not None:
                fields.append("email = %s")
                values.append(req.email)
            if req.password is not None:
                fields.append("password_hash = %s")
                values.append(hash_password(req.password))
            if req.rol is not None:
                fields.append("rol = %s")
                values.append(req.rol)
            if req.programa is not None:
                fields.append("programa = %s")
                values.append(req.programa)
            if req.sede is not None:
                fields.append("sede = %s")
                values.append(req.sede)
            if req.activo is not None:
                fields.append("activo = %s")
                values.append(1 if req.activo else 0)

            if not fields:
                return {"mensaje": "No se enviaron campos para actualizar."}

            values.append(usuario_id)
            cursor.execute(f"UPDATE usuarios SET {', '.join(fields)} WHERE id = %s", tuple(values))

            return {"mensaje": f"Usuario {usuario_id} actualizado con éxito."}
    finally:
        conn.close()


@app.delete("/api/usuarios/{usuario_id}", tags=["Usuarios"], summary="Eliminar/Desactivar usuario (Solo ADMIN)")
def delete_user(usuario_id: str, current_user: dict = Depends(require_roles(["ADMIN"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute("UPDATE usuarios SET activo = 0 WHERE id = %s", (usuario_id,))
            if cursor.rowcount == 0:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado.")
            return {"mensaje": f"Usuario {usuario_id} desactivado correctamente."}
    finally:
        conn.close()


@app.get("/api/admin/resumen", tags=["Administración"])
def get_admin_dashboard(current_user: dict = Depends(require_roles(["ADMIN"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT
                    (SELECT COUNT(*) FROM usuarios WHERE rol = 'APRENDIZ' AND activo = 1) AS aprendices,
                    (SELECT COUNT(*) FROM usuarios WHERE rol = 'INSTRUCTOR' AND activo = 1) AS instructores,
                    (SELECT COUNT(*) FROM sesiones WHERE activa = 1) AS sesiones_activas,
                    (SELECT COUNT(*) FROM asistencias WHERE fecha_registro = CURDATE()
                        AND estado IN ('PRESENTE', 'TARDANZA')) AS asistencias_hoy
                """
            )
            metrics = cursor.fetchone()
            cursor.execute(
                """
                SELECT id, nombre, email, activo, invitacion_vence
                FROM usuarios WHERE rol = 'INSTRUCTOR' ORDER BY nombre, id
                """
            )
            instructors = cursor.fetchall()
            for instructor in instructors:
                expires = instructor["invitacion_vence"]
                if expires:
                    instructor["invitacion_vence"] = datetime.datetime.fromisoformat(str(expires)).astimezone().isoformat()
            cursor.execute(
                """
                SELECT a.id, u.nombre AS aprendiz, s.nombre AS sesion, a.estado,
                       a.metodo, a.distancia_metros, a.nota, a.registrado_en
                FROM asistencias a
                JOIN usuarios u ON u.id = a.aprendiz_id
                JOIN sesiones s ON s.id = a.sesion_id
                ORDER BY a.registrado_en DESC, a.id DESC LIMIT 50
                """
            )
            recent = cursor.fetchall()

            cursor.execute(
                """
                SELECT id, nombre, documento, ficha, email, rol, programa, sede, activo, creado_en
                FROM usuarios
                ORDER BY creado_en DESC, nombre ASC
                LIMIT 100
                """
            )
            all_users = cursor.fetchall()

            cursor.execute(
                """
                SELECT s.id, s.codigo_cohorte, s.nombre, u.nombre AS instructor_nombre,
                       s.sede, s.aula, s.fecha, s.hora_inicio, s.hora_fin, s.activa, s.creado_en
                FROM sesiones s
                LEFT JOIN usuarios u ON u.id = s.instructor_id
                ORDER BY s.fecha DESC, s.creado_en DESC
                LIMIT 50
                """
            )
            all_sessions = cursor.fetchall()

            cursor.execute(
                """
                SELECT q.id, q.token, q.creado_en, s.nombre AS sesion_nombre, s.codigo_cohorte
                FROM codigos_qr q
                LEFT JOIN sesiones s ON s.id = q.sesion_id
                ORDER BY q.creado_en DESC
                LIMIT 20
                """
            )
            recent_qrs = cursor.fetchall()

            actividad: List[Dict[str, Any]] = []
            for u in all_users[:20]:
                actividad.append({
                    "tipo": "USUARIO",
                    "titulo": f"Usuario registrado: {u['nombre']} ({u['rol']})",
                    "detalle": u["email"],
                    "fecha": str(u["creado_en"]),
                })
            for s in all_sessions[:20]:
                actividad.append({
                    "tipo": "SESION",
                    "titulo": f"Sesión {s['codigo_cohorte']}: {s['nombre']}",
                    "detalle": f"{s['instructor_nombre'] or 'Instructor'} · {s['aula']} ({'Activa' if s['activa'] else 'Cerrada'})",
                    "fecha": str(s["creado_en"]),
                })
            for q in recent_qrs:
                actividad.append({
                    "tipo": "QR",
                    "titulo": f"QR rotado en {q['sesion_nombre'] or q['codigo_cohorte'] or 'sesión'}",
                    "detalle": q["token"],
                    "fecha": str(q["creado_en"]),
                })
            for a in recent[:25]:
                dist_txt = f" · {a['distancia_metros']}m" if a.get("distancia_metros") is not None else ""
                actividad.append({
                    "tipo": "ASISTENCIA",
                    "titulo": f"{a['aprendiz']} marcó {a['estado']}",
                    "detalle": f"{a['sesion']} ({a.get('metodo') or 'QR'}{dist_txt})",
                    "fecha": str(a["registrado_en"]),
                })

            actividad.sort(key=lambda item: item["fecha"], reverse=True)

            return {
                "metricas": metrics,
                "instructores": instructors,
                "asistencias_recientes": recent,
                "usuarios": all_users,
                "sesiones": all_sessions,
                "actividad": actividad[:60],
            }
    finally:
        conn.close()


@app.post("/api/admin/invitaciones", tags=["Administración"], status_code=201)
def invite_instructor(req: InstructorInvitationRequest, current_user: dict = Depends(require_roles(["ADMIN"]))):
    email = str(req.email).lower()
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode("ascii")).hexdigest()
    expires = datetime.datetime.now() + datetime.timedelta(hours=24)
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT id, rol, activo, invitacion_hash FROM usuarios WHERE email = %s", (email,))
            existing = cursor.fetchone()
            if existing:
                if existing["rol"] != "INSTRUCTOR" or existing["activo"] or not existing["invitacion_hash"]:
                    raise HTTPException(status_code=409, detail="El correo ya pertenece a una cuenta registrada.")
                cursor.execute(
                    """
                    UPDATE usuarios SET nombre = %s, invitacion_hash = %s, invitacion_vence = %s, actualizado_en = NOW()
                    WHERE id = %s AND rol = 'INSTRUCTOR' AND activo = 0 AND invitacion_hash = %s
                    """,
                    (req.nombre, digest, expires, existing["id"], existing["invitacion_hash"]),
                )
                if cursor.rowcount != 1:
                    raise HTTPException(status_code=409, detail="La invitación cambió. Actualiza el listado.")
            else:
                cursor.execute(
                    """
                    INSERT INTO usuarios
                    (id, nombre, email, password_hash, rol, activo, invitacion_hash, invitacion_vence, actualizado_en)
                    VALUES (%s, %s, %s, '!', 'INSTRUCTOR', 0, %s, %s, NOW())
                    """,
                    (str(uuid.uuid4()), req.nombre, email, digest, expires),
                )
            return {"token": token, "vence_en": expires.astimezone().isoformat()}
    except pymysql.err.IntegrityError as exc:
        if exc.args[0] != 1062:
            raise
        raise HTTPException(status_code=409, detail="El correo ya pertenece a una cuenta registrada.") from exc
    except sqlite3.IntegrityError as exc:
        if getattr(exc, "sqlite_errorcode", None) != sqlite3.SQLITE_CONSTRAINT_UNIQUE:
            raise
        raise HTTPException(status_code=409, detail="El correo ya pertenece a una cuenta registrada.") from exc
    finally:
        conn.close()


@app.post("/api/auth/activar-instructor", tags=["Autenticación"])
def activate_instructor(req: InstructorActivationRequest):
    password = req.password
    if (
        len(password.encode("utf-8")) > 72
        or not any(c.isupper() for c in password)
        or not any(c.islower() for c in password)
        or not any(c.isdecimal() for c in password)
    ):
        raise HTTPException(status_code=422, detail="Usa una contraseña con mayúscula, minúscula y número, de hasta 72 bytes.")
    digest = hashlib.sha256(req.token.encode("ascii")).hexdigest()
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT id FROM usuarios
                WHERE invitacion_hash = %s AND invitacion_vence > NOW() AND rol = 'INSTRUCTOR' AND activo = 0
                """,
                (digest,),
            )
            account = cursor.fetchone()
            if account:
                cursor.execute(
                    """
                    UPDATE usuarios
                    SET password_hash = %s, activo = 1, invitacion_hash = NULL, invitacion_vence = NULL, actualizado_en = NOW()
                    WHERE id = %s AND invitacion_hash = %s AND invitacion_vence > NOW()
                      AND rol = 'INSTRUCTOR' AND activo = 0
                    """,
                    (hash_password(password), account["id"], digest),
                )
                if cursor.rowcount == 1:
                    return {"mensaje": "Acceso activado. Ya puedes iniciar sesión como instructor."}
            raise HTTPException(status_code=400, detail="La invitación venció, ya se usó o no es válida.")
    finally:
        conn.close()


@app.put("/api/admin/instructores/{usuario_id}/estado", tags=["Administración"])
def set_instructor_status(usuario_id: str, req: InstructorStatusRequest, current_user: dict = Depends(require_roles(["ADMIN"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                UPDATE usuarios SET activo = %s, actualizado_en = NOW()
                WHERE id = %s AND rol = 'INSTRUCTOR' AND invitacion_hash IS NULL
                """,
                (req.activo, usuario_id),
            )
            cursor.execute(
                "SELECT activo FROM usuarios WHERE id = %s AND rol = 'INSTRUCTOR' AND invitacion_hash IS NULL",
                (usuario_id,),
            )
            account = cursor.fetchone()
            if not account:
                raise HTTPException(status_code=404, detail="El instructor no existe o su invitación aún está pendiente.")
            return {"activo": bool(account["activo"])}
    finally:
        conn.close()


# ==========================================================
# 4. Operaciones CRUD: Sesiones de Clase
# ==========================================================
def session_ficha(cohort_code: str) -> str:
    return cohort_code.strip().rsplit("-", 1)[-1]


def require_session_access(session: dict, user: dict) -> None:
    if user["rol"] == "APRENDIZ":
        ficha = user.get("ficha")
        if not ficha or ficha != session_ficha(session["codigo_cohorte"]):
            raise HTTPException(status_code=403, detail="Esta clase pertenece a otra ficha. Revisa el número de ficha en tu perfil.")
    elif user["rol"] == "INSTRUCTOR" and session["instructor_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Esta clase pertenece a otro instructor.")


def check_session_access(cursor, session_id: str, user: dict) -> None:
    cursor.execute("SELECT codigo_cohorte, instructor_id FROM sesiones WHERE id = %s", (session_id,))
    session = cursor.fetchone()
    if not session:
        raise HTTPException(status_code=404, detail="Sesión no encontrada.")
    require_session_access(session, user)


@app.get("/api/sesiones", tags=["Sesiones de Clase"], summary="Listar sesiones de clase")
def list_sessions(
    activa: Optional[bool] = Query(None, description="Filtrar por sesiones activas"),
    cohorte: Optional[str] = Query(None, description="Filtrar por código de cohorte/ficha"),
    current_user: dict = Depends(get_current_user),
):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            query = """
                SELECT s.id, s.instructor_id, u.nombre as instructor_nombre, s.codigo_cohorte,
                       s.nombre, s.departamento, s.sede, s.aula, s.fecha, s.hora_inicio, s.hora_fin,
                       s.activa, s.geocerca_metros, s.gracia_minutos, s.creado_en
                FROM sesiones s
                LEFT JOIN usuarios u ON s.instructor_id = u.id
                WHERE 1=1
            """
            params = []
            if current_user["rol"] == "APRENDIZ":
                ficha = current_user.get("ficha")
                if not ficha:
                    return {"total": 0, "sesiones": []}
                query += " AND (TRIM(s.codigo_cohorte) = %s OR TRIM(s.codigo_cohorte) LIKE %s)"
                params.extend((ficha, f"%-{ficha}"))
            elif current_user["rol"] == "INSTRUCTOR":
                query += " AND s.instructor_id = %s"
                params.append(current_user["id"])
            if activa is not None:
                query += " AND s.activa = %s"
                params.append(1 if activa else 0)
            if cohorte:
                query += " AND s.codigo_cohorte = %s"
                params.append(cohorte)

            query += " ORDER BY s.fecha DESC, s.hora_inicio DESC"
            cursor.execute(query, tuple(params))
            sesiones = cursor.fetchall()
            return {"total": len(sesiones), "sesiones": sesiones}
    finally:
        conn.close()


@app.get("/api/sesiones/{sesion_id}", tags=["Sesiones de Clase"], summary="Detalle completo de sesión con asistencias")
def get_session_detail(sesion_id: str, current_user: dict = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT s.*, u.nombre as instructor_nombre, u.email as instructor_email
                FROM sesiones s
                LEFT JOIN usuarios u ON s.instructor_id = u.id
                WHERE s.id = %s
                """,
                (sesion_id,),
            )
            session = cursor.fetchone()
            if not session:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sesión no encontrada.")
            require_session_access(session, current_user)

            roster = []
            if current_user["rol"] != "APRENDIZ":
                cursor.execute(
                    """
                    SELECT id AS aprendiz_id, nombre AS aprendiz_nombre, documento
                    FROM usuarios WHERE rol = 'APRENDIZ' AND activo = 1 AND ficha = %s
                    ORDER BY nombre, id
                    """,
                    (session_ficha(session["codigo_cohorte"]),),
                )
                roster = cursor.fetchall()

            # Obtener registros de asistencia asociados
            learner_id = current_user["id"] if current_user["rol"] == "APRENDIZ" else None
            cursor.execute(
                """
                SELECT a.id, a.aprendiz_id, u.nombre as aprendiz_nombre, u.documento, u.email,
                       a.estado, a.metodo, a.distancia_metros, a.firma_token, a.nota, a.registrado_en
                FROM asistencias a
                LEFT JOIN usuarios u ON a.aprendiz_id = u.id
                WHERE a.sesion_id = %s AND (%s IS NULL OR a.aprendiz_id = %s)
                ORDER BY a.registrado_en ASC
                """,
                (sesion_id, learner_id, learner_id),
            )
            asistencias = cursor.fetchall()

            # Obtener último QR token activo
            cursor.execute(
                """
                SELECT token, expira_en, revocado 
                FROM codigos_qr 
                WHERE sesion_id = %s AND revocado = 0 AND expira_en > NOW()
                ORDER BY creado_en DESC LIMIT 1
                """,
                (sesion_id,),
            )
            qr_actual = cursor.fetchone()

            return {
                "sesion": session,
                "qr_activo": qr_actual,
                "aprendices": roster,
                "total_asistencias": len(asistencias),
                "asistencias": asistencias,
            }
    finally:
        conn.close()


@app.post("/api/sesiones", tags=["Sesiones de Clase"], status_code=status.HTTP_201_CREATED, summary="Crear sesión de clase")
def create_session(req: SessionCreateRequest, current_user: dict = Depends(require_roles(["ADMIN", "INSTRUCTOR"]))):
    instructor_id = req.instructor_id if (req.instructor_id and current_user["rol"] == "ADMIN") else current_user["id"]
    fecha_sesion = req.fecha or datetime.date.today().isoformat()
    sesion_id = f"ses-{uuid.uuid4().hex[:6]}"

    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                INSERT INTO sesiones 
                (id, instructor_id, codigo_cohorte, nombre, departamento, sede, aula, fecha, hora_inicio, hora_fin, activa, geocerca_metros, gracia_minutos, actualizado_en)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 1, %s, %s, NOW())
                """,
                (
                    sesion_id,
                    instructor_id,
                    req.codigo_cohorte,
                    req.nombre,
                    req.departamento,
                    req.sede,
                    req.aula,
                    fecha_sesion,
                    req.hora_inicio,
                    req.hora_fin,
                    req.geocerca_metros,
                    req.gracia_minutos,
                ),
            )

        return {
            "mensaje": "Sesión creada exitosamente.",
            "sesion_id": sesion_id,
        }
    finally:
        conn.close()


@app.put("/api/sesiones/{sesion_id}", tags=["Sesiones de Clase"], summary="Actualizar parámetros de sesión")
def update_session(sesion_id: str, req: SessionUpdateRequest, current_user: dict = Depends(require_roles(["ADMIN", "INSTRUCTOR"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            check_session_access(cursor, sesion_id, current_user)
            fields, values = [], []
            if req.nombre is not None:
                fields.append("nombre = %s")
                values.append(req.nombre)
            if req.aula is not None:
                fields.append("aula = %s")
                values.append(req.aula)
            if req.activa is not None:
                fields.append("activa = %s")
                values.append(1 if req.activa else 0)
            if req.geocerca_metros is not None:
                fields.append("geocerca_metros = %s")
                values.append(req.geocerca_metros)
            if req.gracia_minutos is not None:
                fields.append("gracia_minutos = %s")
                values.append(req.gracia_minutos)

            if not fields:
                return {"mensaje": "Sin cambios a aplicar."}

            values.append(sesion_id)
            cursor.execute(f"UPDATE sesiones SET {', '.join(fields)} WHERE id = %s", tuple(values))

            return {"mensaje": f"Sesión {sesion_id} actualizada correctamente."}
    finally:
        conn.close()


@app.delete("/api/sesiones/{sesion_id}", tags=["Sesiones de Clase"], summary="Cerrar/Eliminar sesión")
def delete_session(sesion_id: str, current_user: dict = Depends(require_roles(["ADMIN", "INSTRUCTOR"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            check_session_access(cursor, sesion_id, current_user)
            cursor.execute("UPDATE sesiones SET activa = 0 WHERE id = %s", (sesion_id,))
            return {"mensaje": f"Sesión {sesion_id} finalizada y cerrada."}
    finally:
        conn.close()


# ==========================================================
# 5. Motor de Códigos QR Dinámicos (Pillow + QR)
# ==========================================================
@app.post("/api/qr/rotate", tags=["Códigos QR Dinámicos"], summary="Rotar token QR de la sesión en tiempo real")
def rotate_session_qr(req: QrRotateRequest, current_user: dict = Depends(require_roles(["INSTRUCTOR"]))):
    """
    Revoca los tokens anteriores e inserta un nuevo token criptográfico con expiración en segundos.
    Ideal para la proyección continua en clase y evitar compartir capturas de pantalla fijas.
    """
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            is_sqlite = getattr(conn, "is_sqlite_fallback", False)
            cursor.execute("BEGIN IMMEDIATE" if is_sqlite else "START TRANSACTION")
            lock = "" if is_sqlite else " FOR UPDATE"
            cursor.execute("SELECT id, instructor_id, codigo_cohorte, activa FROM sesiones WHERE id = %s" + lock, (req.sesion_id,))
            session = cursor.fetchone()
            if not session or not session["activa"]:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Sesión no encontrada o inactiva.")

            if session["instructor_id"] != current_user["id"]:
                raise HTTPException(status_code=403, detail="Solo el instructor de la sesión puede generar su QR.")

            # Revocar tokens anteriores
            cursor.execute("UPDATE codigos_qr SET revocado = 1 WHERE sesion_id = %s", (req.sesion_id,))

            new_token = f"ACADEQR:{session['codigo_cohorte']}:TK-{uuid.uuid4().hex[:24].upper()}"
            expires = datetime.datetime.now() + datetime.timedelta(seconds=req.segundos_validez)
            qr_id = f"qr-{uuid.uuid4().hex[:6]}"

            cursor.execute(
                "INSERT INTO codigos_qr (id, sesion_id, token, expira_en, revocado) VALUES (%s, %s, %s, %s, 0)",
                (qr_id, req.sesion_id, new_token, expires),
            )

            cursor.execute("COMMIT")
            return {
                "mensaje": "Token QR rotado con éxito.",
                "sesion_id": req.sesion_id,
                "token": new_token,
                "expira_en": expires.astimezone().isoformat(),
                "validez_segundos": req.segundos_validez,
            }
    finally:
        conn.close()


@app.get("/api/qr/active/{sesion_id}", tags=["Códigos QR Dinámicos"], summary="Obtener el QR activo de una sesión")
def get_active_qr(sesion_id: str, current_user: dict = Depends(get_current_user)):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            check_session_access(cursor, sesion_id, current_user)
            cursor.execute(
                """
                SELECT q.token, q.expira_en, q.creado_en
                FROM codigos_qr q JOIN sesiones s ON s.id = q.sesion_id
                WHERE q.sesion_id = %s AND s.activa = 1 AND q.revocado = 0 AND q.expira_en > NOW()
                ORDER BY q.creado_en DESC LIMIT 1
                """,
                (sesion_id,),
            )
            qr = cursor.fetchone()
            if not qr:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No hay token QR activo para esta sesión. Rótalo.")
            expires = datetime.datetime.fromisoformat(str(qr["expira_en"])).astimezone().isoformat()
            return {"sesion_id": sesion_id, "qr": {**qr, "expira_en": expires}}
    finally:
        conn.close()


@app.post("/api/qr/generate", tags=["Códigos QR Dinámicos"], summary="Generar imagen QR personalizada (PNG en Base64)")
def generate_qr_image(req: QrGenerateRequest):
    """
    Genera la imagen PNG del código QR aplicando estilos visuales institucionales,
    colores personalizados y badge opcional mediante la librería Pillow.
    """
    try:
        qr = qrcode.QRCode(
            version=None,
            error_correction=qrcode.constants.ERROR_CORRECT_H,
            box_size=10,
            border=2,
        )
        qr.add_data(req.data)
        qr.make(fit=True)

        img = qr.make_image(fill_color=req.fg_color, back_color=req.bg_color).convert("RGBA")
        img = img.resize((req.size, req.size), Image.Resampling.LANCZOS)

        # Insignia central institucional
        if req.badge_text:
            draw = ImageDraw.Draw(img)
            badge_w = int(req.size * 0.32)
            badge_h = int(req.size * 0.12)
            bx1 = (req.size - badge_w) // 2
            by1 = (req.size - badge_h) // 2
            bx2 = bx1 + badge_w
            by2 = by1 + badge_h

            draw.rounded_rectangle([bx1, by1, bx2, by2], radius=8, fill=(15, 23, 42, 240), outline=(255, 255, 255, 255), width=2)
            try:
                font = ImageFont.load_default()
            except Exception:
                font = None
            draw.text(((bx1 + bx2) // 2, (by1 + by2) // 2), req.badge_text, fill=(255, 255, 255, 255), anchor="mm", font=font)

        buffer = io.BytesIO()
        img.save(buffer, format="PNG")
        b64 = base64.b64encode(buffer.getvalue()).decode("utf-8")

        return {
            "token": req.data,
            "mime": "image/png",
            "base64": f"data:image/png;base64,{b64}",
            "image_base64": f"data:image/png;base64,{b64}",
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Error generando código QR: {str(exc)}")


# ==========================================================
# 6. Operaciones CRUD: Asistencias y Validación en Vivo
# ==========================================================
@app.get("/api/asistencias", tags=["Asistencias"], summary="Listar registros de asistencia (con filtros)")
def list_attendances(
    sesion_id: Optional[str] = Query(None, description="Filtrar por sesión"),
    aprendiz_id: Optional[str] = Query(None, description="Filtrar por aprendiz"),
    estado: Optional[str] = Query(None, description="PRESENTE, TARDANZA, AUSENTE, EXCUSA"),
    current_user: dict = Depends(get_current_user),
):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            query = """
                SELECT a.id, a.sesion_id, s.nombre as sesion_nombre, s.codigo_cohorte,
                       a.aprendiz_id, u.nombre as aprendiz_nombre, u.documento,
                       a.estado, a.metodo, a.distancia_metros, a.firma_token, a.nota, a.fecha_registro, a.registrado_en
                FROM asistencias a
                LEFT JOIN sesiones s ON a.sesion_id = s.id
                LEFT JOIN usuarios u ON a.aprendiz_id = u.id
                WHERE 1=1
            """
            params = []
            if sesion_id:
                query += " AND a.sesion_id = %s"
                params.append(sesion_id)
            if aprendiz_id:
                query += " AND a.aprendiz_id = %s"
                params.append(aprendiz_id)
            if estado:
                query += " AND a.estado = %s"
                params.append(estado.upper())

            # Si es aprendiz, solo ve sus propias asistencias
            if current_user["rol"] == "APRENDIZ":
                query += " AND a.aprendiz_id = %s"
                params.append(current_user["id"])
            elif current_user["rol"] == "INSTRUCTOR":
                query += " AND s.instructor_id = %s"
                params.append(current_user["id"])

            query += " ORDER BY a.registrado_en DESC"
            cursor.execute(query, tuple(params))
            records = cursor.fetchall()
            return {"total": len(records), "asistencias": records}
    finally:
        conn.close()


@app.post("/api/asistencias/scan", tags=["Asistencias"], status_code=status.HTTP_201_CREATED, summary="Escanear y validar asistencia QR en tiempo real")
def scan_and_verify_attendance(req: AttendanceScanRequest, current_user: dict = Depends(require_roles(["APRENDIZ"]))):
    """
    Valida el token QR escaneado:
    1. Verifica que la sesión esté activa.
    2. Valida la vigencia y no-revocación del token en la base de datos.
    3. Valida el radio de geocerca permitido (GPS).
    4. Determina si el registro entra en margen puntual (PRESENTE) o en margen de gracia (TARDANZA).
    5. Registra o actualiza la asistencia en MySQL.
    """
    if current_user["rol"] != "APRENDIZ":
        raise HTTPException(status_code=403, detail="El registro personal por QR requiere una cuenta de aprendiz.")
    aprendiz_id = current_user["id"]
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            # 1. Obtener la sesión
            cursor.execute("SELECT * FROM sesiones WHERE id = %s", (req.sesion_id,))
            session = cursor.fetchone()
            if not session:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sesión no encontrada.")
            require_session_access(session, current_user)
            if not session["activa"]:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="La sesión ya no está activa para registros.")

            # 2. Validar token QR
            cursor.execute(
                """
                SELECT * FROM codigos_qr 
                WHERE sesion_id = %s AND token = %s AND revocado = 0 AND expira_en > NOW()
                """,
                (req.sesion_id, req.token_qr),
            )
            qr = cursor.fetchone()
            if not qr:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Código QR inválido, vencido o revocado.")

            # 3. Validar geocerca
            if req.distancia_metros is not None and req.distancia_metros > session["geocerca_metros"]:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Fuera del radio permitido. Distancia: {req.distancia_metros}m. Máximo permitido: {session['geocerca_metros']}m.",
                )

            # 4. Calcular puntualidad o tardanza
            now = datetime.datetime.now()
            today_str = datetime.date.today().isoformat()
            estado = "PRESENTE"
            nota = None

            # Si la hora actual supera la hora de inicio + minutos de gracia -> TARDANZA
            try:
                hora_inicio = datetime.datetime.combine(datetime.date.today(), datetime.time.fromisoformat(str(session["hora_inicio"])))
                minutos_transcurridos = (now - hora_inicio).total_seconds() / 60
                if minutos_transcurridos > session["gracia_minutos"]:
                    estado = "TARDANZA"
                    nota = f"Registro tardío ({int(minutos_transcurridos)} min transcurridos)"
            except Exception:
                pass

            att_id = f"att-{uuid.uuid4().hex[:6]}"
            token_sig = f"SIG-{req.token_qr[-6:]}"

            # Una lectura repetida conserva la asistencia ya registrada y los cambios del personal.
            cursor.execute(
                """
                INSERT INTO asistencias 
                (id, sesion_id, aprendiz_id, estado, metodo, distancia_metros, firma_token, nota, fecha_registro, registrado_en)
                VALUES (%s, %s, %s, %s, 'Dynamic QR', %s, %s, %s, %s, NOW())
                ON DUPLICATE KEY UPDATE 
                    distancia_metros = CASE WHEN asistencias.estado = 'AUSENTE' THEN VALUES(distancia_metros) ELSE asistencias.distancia_metros END,
                    firma_token = CASE WHEN asistencias.estado = 'AUSENTE' THEN VALUES(firma_token) ELSE asistencias.firma_token END,
                    nota = CASE WHEN asistencias.estado = 'AUSENTE' THEN VALUES(nota) ELSE asistencias.nota END,
                    registrado_en = CASE WHEN asistencias.estado = 'AUSENTE' THEN NOW() ELSE asistencias.registrado_en END,
                    estado = CASE WHEN asistencias.estado = 'AUSENTE' THEN VALUES(estado) ELSE asistencias.estado END
                """,
                (att_id, req.sesion_id, aprendiz_id, estado, req.distancia_metros, token_sig, nota, today_str),
            )

            cursor.execute(
                """
                SELECT id, estado, distancia_metros, firma_token
                FROM asistencias
                WHERE sesion_id = %s AND aprendiz_id = %s AND fecha_registro = %s
                """,
                (req.sesion_id, aprendiz_id, today_str),
            )
            record = cursor.fetchone()
            message = "Asistencia registrada con éxito" if record["id"] == att_id else "Ya tienes un registro de asistencia"
            return {
                "verificado": True,
                "mensaje": f"{message}: {record['estado']}",
                "estado": record["estado"],
                "distancia_metros": record["distancia_metros"],
                "firma_token": record["firma_token"],
                "fecha": today_str,
            }
    finally:
        conn.close()


@app.post("/api/attendance/register", tags=["Asistencias"], status_code=status.HTTP_201_CREATED, summary="Registro directo desde la interfaz de escaneo")
def register_attendance_direct(
    req: AttendanceRegisterDirectRequest,
    current_user: dict = Depends(get_current_user),
):
    """Valida los enlaces de clientes anteriores con las mismas reglas del escáner."""
    if not req.token_used:
        raise HTTPException(status_code=400, detail="Se requiere un código QR vigente.")
    result = scan_and_verify_attendance(
        AttendanceScanRequest(
            sesion_id=req.session_id,
            token_qr=req.token_used,
            distancia_metros=req.distance_meters,
            aprendiz_id=req.learner_id,
        ),
        current_user,
    )
    return {"ok": True, **result}


def check_attendance_access(cursor, attendance_id: str, user: dict) -> None:
    cursor.execute("SELECT sesion_id FROM asistencias WHERE id = %s", (attendance_id,))
    attendance = cursor.fetchone()
    if not attendance:
        raise HTTPException(status_code=404, detail="Registro de asistencia no encontrado.")
    check_session_access(cursor, attendance["sesion_id"], user)


@app.put("/api/asistencias/{asistencia_id}", tags=["Asistencias"], summary="Modificar estado de asistencia (Instructor Override)")
def update_attendance_status(asistencia_id: str, req: AttendanceUpdateRequest, current_user: dict = Depends(require_roles(["ADMIN", "INSTRUCTOR"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            check_attendance_access(cursor, asistencia_id, current_user)
            cursor.execute(
                """
                UPDATE asistencias 
                SET estado = %s, nota = COALESCE(%s, nota), metodo = 'INSTRUCTOR_OVERRIDE'
                WHERE id = %s
                """,
                (req.estado, req.nota, asistencia_id),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Registro de asistencia no encontrado.")

            return {"mensaje": f"Asistencia {asistencia_id} actualizada a {req.estado}."}
    finally:
        conn.close()


@app.delete("/api/asistencias/{asistencia_id}", tags=["Asistencias"], summary="Eliminar registro de asistencia")
def delete_attendance(asistencia_id: str, current_user: dict = Depends(require_roles(["ADMIN", "INSTRUCTOR"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            check_attendance_access(cursor, asistencia_id, current_user)
            cursor.execute("DELETE FROM asistencias WHERE id = %s", (asistencia_id,))
            if cursor.rowcount == 0:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asistencia no encontrada.")
            return {"mensaje": f"Registro de asistencia {asistencia_id} eliminado."}
    finally:
        conn.close()


@app.get("/api/asistencias/resumen/{sesion_id}", tags=["Asistencias"], summary="Obtener métricas y resumen de asistencia de una sesión")
def get_session_attendance_summary(sesion_id: str, current_user: dict = Depends(require_roles(["ADMIN", "INSTRUCTOR"]))):
    conn = get_db_connection()
    try:
        with conn.cursor() as cursor:
            check_session_access(cursor, sesion_id, current_user)
            cursor.execute(
                """
                SELECT estado, COUNT(*) as cantidad 
                FROM asistencias 
                WHERE sesion_id = %s 
                GROUP BY estado
                """,
                (sesion_id,),
            )
            counts = {row["estado"]: row["cantidad"] for row in cursor.fetchall()}
            presentes = counts.get("PRESENTE", 0)
            tardanzas = counts.get("TARDANZA", 0)
            ausentes = counts.get("AUSENTE", 0)
            excusas = counts.get("EXCUSA", 0)
            total = presentes + tardanzas + ausentes + excusas
            tasa = round(((presentes + tardanzas) / total) * 100, 1) if total > 0 else 0.0

            return {
                "sesion_id": sesion_id,
                "metricas": {
                    "total_registros": total,
                    "presentes": presentes,
                    "tardanzas": tardanzas,
                    "ausentes": ausentes,
                    "excusas": excusas,
                    "tasa_asistencia_pct": tasa,
                },
            }
    finally:
        conn.close()


# ==========================================================
# Despliegue Integrado SPA (Sirve ../dist en Producción)
# ==========================================================
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "dist"
if (FRONTEND_DIST / "index.html").exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa_frontend(full_path: str, request: Request):
        if full_path.startswith(("api/", "docs", "redoc", "openapi.json")):
            raise HTTPException(status_code=404, detail="Ruta no encontrada")
        candidate = (FRONTEND_DIST / full_path).resolve()
        if full_path and candidate.is_file() and str(candidate).startswith(str(FRONTEND_DIST.resolve())):
            return FileResponse(str(candidate))
        headers = {"X-Robots-Tag": "noindex"} if full_path or "token" in request.query_params else None
        return FileResponse(str(FRONTEND_DIST / "index.html"), headers=headers)


# ==========================================================
# Ejecución Directa con Uvicorn
# ==========================================================
if __name__ == "__main__":
    import uvicorn

    print("=" * 60)
    print("Iniciando AcadeQR Backend REST API en Python...")
    print(f"Documentación Swagger interactiva: http://localhost:8000/docs")
    print(f"Documentación ReDoc: http://localhost:8000/redoc")
    print(f"Base de datos conectada: MySQL en {DB_HOST}:{DB_PORT}/{DB_NAME}")
    print("=" * 60)
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
