# AcadeQR SENA

AcadeQR registra la asistencia a clases con códigos QR temporales. El aprendiz usa su cuenta institucional y su número oficial de ficha. Los instructores pueden impartir cursos diferentes para una misma ficha y conservar una lista de asistencia por clase.

## Documentos del proyecto

- [Requisitos y alcance](01-srs-ieee830.md)
- [Diccionario de datos](02-diccionario-datos.md)
- [Contrato de la API](03-api-contract.md)
- [Pruebas funcionales y de usabilidad](04-casos-prueba.md)
- [Despliegue y sustentación](05-despliegue-pruebas-y-sustentacion-30min.md)
- [Referencia FastAPI](DOCUMENTACION_API_REST_PYTHON.md)
- [Informe del MVP en Word](Documento_Proyecto_AcadeQR.docx)

## Aplicaciones y datos

La rama `main` contiene React y Vite para la interfaz y FastAPI para cuentas, clases y asistencia. Para operar en servidor usa una base MySQL administrada o SQLite en disco persistente. Las bases locales de los desarrolladores son independientes.

La aplicación publicada en AI Studio utiliza su propia revisión de Node.js. La comprobación pública de esa instancia reportó almacenamiento en memoria. El despliegue de `main` en otro servidor no comparte automáticamente sus cuentas o asistencias.

## Ejecución local

Instala las dependencias con `npm ci --legacy-peer-deps` y `python -m pip install -r backend/requirements.txt`. Configura las variables de la API en el entorno (incluyendo `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` y `SMTP_PASSWORD` en `.env` si deseas envío real de códigos OTP por correo) y ejecuta `npm run dev`. El portal se abre en `http://localhost:3000/acceso` y el proxy de Vite usa el puerto `4180` de la API (escuchando en `0.0.0.0` para permitir escaneo desde celulares en la misma red Wi-Fi mediante `GET /api/network-info`). Para usar una API existente define `VITE_API_TARGET` antes de iniciar Vite.

Para volver a usar la base existente de XAMPP, inicia MySQL y configura `backend/.env` con los valores de `backend/.env.xampp.example`. Conserva `ACADEQR_REQUIRE_MYSQL=true` si las cuentas están en MySQL. Así, si XAMPP deja de responder, el acceso indica que el servicio no está disponible. En `http://localhost:3000/api/health`, confirma que el estado de la base sea `conectado_mysql_xampp`.
