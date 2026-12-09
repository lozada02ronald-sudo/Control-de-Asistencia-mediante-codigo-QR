# Operación de la API Python

La API de AcadeQR sirve el acceso institucional, la gestión de clases y el registro de asistencia. La [referencia de endpoints](../API_DOCUMENTATION.md) describe el contrato usado por React.

## Arranque y datos

Desde la raíz del proyecto instala `backend/requirements.txt` y ejecuta `npm run dev`, o inicia FastAPI directamente con `python -m uvicorn --app-dir backend app:app --host 127.0.0.1 --port 4180`. El endpoint `/api/health` indica si la API usa MySQL o SQLite. FastAPI ofrece la referencia interactiva en `/docs`.

Para un entorno institucional define el motor y las credenciales con variables del servidor. Configura `JWT_SECRET` con un valor privado y estable, desactiva `ACADEQR_SEED_DEMO` y monta almacenamiento persistente cuando uses SQLite. Los datos sintéticos de pruebas se crean en una base independiente.

## Operaciones de soporte

- Una cuenta de instructor se activa a partir de una invitación de Administración.
- El número de ficha es parte del perfil del aprendiz. Verifica que coincida con el que registró el instructor en la clase.
- La recuperación mediante códigos OTP depende de SMTP. Cuando el servicio no está configurado, informa al usuario que Administración debe revisar su acceso.
- Si las cuentas existen en otra instalación, confirma su origen y prepara una migración autorizada. Reiniciar una instancia con memoria volátil no recupera cuentas de una ejecución anterior.

## Verificación

Ejecuta la [batería funcional](04-casos-prueba.md) sobre SQLite temporal antes del despliegue. Después de publicar, comprueba la salud de la API, la entrada por rol y un QR leído desde el dominio HTTPS. Una respuesta de salud satisfactoria solo confirma que el servicio responde.
