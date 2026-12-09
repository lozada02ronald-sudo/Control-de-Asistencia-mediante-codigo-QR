# Despliegue y sustentación del MVP

## Servidor del repositorio

El proyecto incluye `Dockerfile.mvp` y `render.yaml`. La imagen compila React y sirve los archivos estáticos y la API FastAPI en el mismo origen. La configuración de Render utiliza el puerto 8000 y un disco montado en `/var/data`. SQLite almacena la base en `/var/data/acadeqr.db`.

Mantén `ACADEQR_SEED_DEMO=false` en producción. Configura una clave de sesión estable mediante `JWT_SECRET` y usa el almacenamiento persistente antes de habilitar el registro público. Protege las copias de seguridad y comprueba una restauración en una instancia aislada. Si se usa MySQL, verifica el esquema y configura el acceso mediante variables de entorno.

## Servidor local con XAMPP

Con MySQL iniciado en XAMPP, configura `backend/.env` a partir de `backend/.env.xampp.example`. Mantén `ACADEQR_REQUIRE_MYSQL=true` para conservar el vínculo con la base donde están las cuentas. El inicio unificado usa `npm run build` y `backend/.venv/Scripts/python.exe -m uvicorn --app-dir backend app:app --host 127.0.0.1 --port 4180`. Desde ese equipo abre `http://127.0.0.1:4180/acceso` y confirma el motor en `/api/health`.

Un celular no puede abrir el `127.0.0.1` del computador. La prueba con cámara requiere que proyector y teléfono puedan acceder al mismo servidor web. En nube, comprueba el dominio HTTPS y el almacenamiento de esa instancia antes de registrar cuentas reales.

## Verificación del despliegue

1. Confirma que el servidor desplegó el commit de `main` y abre `/api/health`.
2. Comprueba qué motor de almacenamiento informa la API. Un estado en memoria indica que el reinicio puede perder datos.
3. Abre `/acceso` desde el dominio HTTPS. Valida el ingreso de aprendiz e instructor con cuentas habilitadas para la prueba.
4. Crea dos clases con una misma ficha, prueba un QR desde un celular y revisa la asistencia desde el instructor correcto.
5. Comprueba que los registros sobreviven a un reinicio controlado.

## Instancia de AI Studio

La URL [AcadeQR](https://acadeqr-control-de-asistencia-sena.ai.studio/acceso) ejecuta una variante Node.js. En la revisión pública la API informó almacenamiento en memoria. Conectar almacenamiento persistente y comprobar la migración son condiciones para tratar esa instancia como un entorno de uso institucional. Un despliegue de FastAPI desde GitHub requiere su propio servidor o la migración aprobada del dominio y los datos.

## Sustentación de 30 minutos

Dedica cinco minutos al problema y los roles, diez a demostrar ficha compartida y QR, ocho a explicar las pruebas y el almacenamiento y siete a revisar resultados y responder preguntas. Usa datos ficticios y evita exponer credenciales o documentos de aprendices.
