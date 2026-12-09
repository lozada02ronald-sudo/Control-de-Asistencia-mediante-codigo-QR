# Contrato de la API del MVP

La referencia interactiva de FastAPI está en `/docs` y el esquema completo en `/openapi.json`. Las rutas protegidas reciben `Authorization: Bearer <token>`. Los errores de la API incluyen un campo `detail`.

| Método y ruta | Resultado esperado |
| --- | --- |
| `GET /api/health` | Estado del servicio y del motor de datos. |
| `POST /api/auth/register` | Cuenta pública de aprendiz, con `email`, `password`, `nombre` y `ficha` del formulario institucional. |
| `POST /api/auth/login` | Token de sesión y perfil cuando las credenciales son válidas. |
| `GET /api/auth/me` | Perfil y rol de la cuenta autenticada. |
| `POST /api/admin/invitaciones` | Invitación a instructor emitida por Administración. |
| `POST /api/auth/activar-instructor` | Activación con invitación vigente y contraseña. |
| `GET /api/sesiones` | Clases de la ficha del aprendiz o clases del instructor autenticado. |
| `POST /api/sesiones` | Creación de clase con `codigo_cohorte`, `nombre`, `sede` y `aula`, entre otros campos. |
| `GET /api/sesiones/{sesion_id}` | Detalle de clase, lista de aprendices para el personal y asistencias autorizadas. |
| `POST /api/qr/rotate` | Genera un token para la clase de su instructor. Recibe `sesion_id` y `segundos_validez`. |
| `GET /api/qr/active/{sesion_id}` | QR vigente para un usuario autorizado. |
| `POST /api/asistencias/scan` | Registra asistencia con `sesion_id` y `token_qr`. Un reescaneo conserva el registro previo. |
| `GET /api/asistencias` | Consulta de asistencias autorizadas. |

Consulta la [referencia completa](../API_DOCUMENTATION.md) para perfiles, recuperación, usuarios y operaciones administrativas.
