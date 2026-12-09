# Diccionario de datos

Esta referencia describe el esquema de FastAPI del repositorio. Consulta `backend/sqlite_fallback.py` y `database_acadeqr_xampp.sql` para las definiciones físicas.

| Entidad | Campos principales | Uso |
| --- | --- | --- |
| Usuarios | `id`, `nombre`, `email`, `password_hash`, `rol`, `ficha`, `activo` | Cuenta institucional. La ficha del aprendiz es texto numérico. El servidor conserva solo el hash de la contraseña. |
| Sesiones | `id`, `instructor_id`, `codigo_cohorte`, `nombre`, `aula`, `fecha`, `hora_inicio`, `hora_fin`, `activa` | Clase de un instructor. El número de ficha puede repetirse entre clases. Las cohortes antiguas pueden usar un prefijo seguido de un guion. |
| Códigos QR | `id`, `sesion_id`, `token`, `expira_en`, `revocado` | Código temporal de una clase. La renovación revoca los códigos anteriores. |
| Asistencias | `id`, `sesion_id`, `aprendiz_id`, `fecha_registro`, `estado`, `metodo`, `registrado_en` | Registro individual. La combinación de clase, aprendiz y fecha es única. |

El detalle de una clase calcula su lista con los aprendices activos de la ficha. Las asistencias guardadas se consultan por separado. La interfaz muestra como ausente al integrante que aún no tiene un registro para esa clase.
