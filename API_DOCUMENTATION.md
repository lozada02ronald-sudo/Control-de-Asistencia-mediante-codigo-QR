# API REST de AcadeQR

La aplicación FastAPI del repositorio ofrece [Swagger](http://localhost:4180/docs), [ReDoc](http://localhost:4180/redoc) y el esquema `/openapi.json` cuando se ejecuta con `npm run dev`. En el despliegue unificado, estos recursos se sirven desde el mismo dominio de la aplicación.

## Autenticación y cuentas

Los clientes envían `Authorization: Bearer <token>` en las rutas protegidas. El servidor emite un JWT tras validar la contraseña y consulta el rol registrado. El registro público corresponde a aprendices. Las invitaciones y el alta de instructores se gestionan desde Administración.

| Ruta | Acción |
| --- | --- |
| `GET /api/health` | Estado de la API y de las tablas del motor de datos. |
| `GET /api/network-info` | Detecta la IP local Wi-Fi del servidor para generar enlaces QR accesibles desde celulares. |
| `GET /api/auth/identify` | Identifica nombre y rol (`APRENDIZ`, `INSTRUCTOR`, `ADMIN`) de un correo registrado. |
| `POST /api/auth/register` | Registro público de aprendices con nombre, correo, contraseña y ficha oficial en el portal. |
| `POST /api/auth/register-admin` | Creación de cuenta exclusiva de Administrador desde el portal `/admin`. |
| `POST /api/auth/login` | Inicio de sesión con correo y contraseña. Devuelve `access_token` y `usuario`. |
| `GET /api/auth/me` | Perfil autenticado. |
| `PUT /api/auth/me` | Actualización del perfil de aprendiz con confirmación de contraseña actual. |
| `POST /api/admin/invitaciones` | Emisión de una invitación para un instructor. |
| `POST /api/auth/activar-instructor` | Activación con el token de invitación y la contraseña elegida. |
| `POST /api/auth/recover-account` | Búsqueda de usuario/correo olvidado por nombre, documento, ficha o correo parcial. |
| `POST /api/auth/request-otp` | Envío de código OTP de 6 dígitos por SMTP (o temporal local si SMTP no está configurado). |
| `POST /api/auth/reset-password` | Validación del código OTP y cambio de contraseña en la base de datos. |
| `GET /api/admin/resumen` | Supervisión completa para Administración: métricas, instructores, usuarios, sesiones, asistencias y actividad. |

## Clases, QR y asistencia

El aprendiz consulta clases de su ficha. El instructor consulta sus propias clases. Una clase conserva su ID aunque comparta ficha con otra.

| Ruta | Acción |
| --- | --- |
| `GET /api/sesiones` | Listado con filtros opcionales `activa` y `cohorte`. |
| `POST /api/sesiones` | Crea una clase con código de ficha, nombre, sede y aula. |
| `GET /api/sesiones/{sesion_id}` | Detalle con `sesion`, `aprendices`, `asistencias` y `qr_activo`. |
| `PUT /api/sesiones/{sesion_id}` | Actualiza la configuración de una clase. |
| `DELETE /api/sesiones/{sesion_id}` | Cierra la clase. |
| `POST /api/qr/rotate` | El instructor propietario genera un QR enviando `sesion_id` y `segundos_validez`. Revoca el anterior. |
| `GET /api/qr/active/{sesion_id}` | Devuelve el QR vigente si el usuario tiene acceso a la clase. |
| `POST /api/asistencias/scan` | Comprueba identidad, ficha, clase activa y vigencia del QR. Devuelve el registro existente si ya se marcó. |
| `GET /api/asistencias` | Historial de asistencias según los permisos del usuario. |

Los errores incluyen `detail`. Un `401` indica credenciales o sesión inválidas. Un `403` indica una cuenta sin permisos, inactiva o una ficha que no coincide. El QR inválido, vencido o revocado se rechaza con `400` en la ruta de escaneo.

Consulta el esquema OpenAPI para cuerpos completos, límites y rutas de administración. La instancia de AI Studio se opera por separado, con Node.js y su propia configuración de datos.
