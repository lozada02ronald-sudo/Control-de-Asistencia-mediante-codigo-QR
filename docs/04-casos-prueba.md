# Pruebas funcionales y de usabilidad

Ejecutar los casos con una base temporal y cuentas sintéticas. Para revisar producción, usar primero la salud de la API y el formulario público, y reservar las operaciones de escritura para cuentas de prueba autorizadas.

| Caso | Resultado esperado |
| --- | --- |
| Ingreso de aprendiz e instructor | El servidor devuelve el rol guardado y la interfaz abre el panel correspondiente. |
| Perfil y ficha | Se preservan el número y sus ceros iniciales en el perfil y al consultar clases. |
| Dos instructores para una ficha | El aprendiz ve ambas clases y figura en las dos listas. Las asistencias se guardan por separado. |
| Ficha ajena | La clase no aparece en el listado y su QR no registra asistencia. |
| QR de clase | El enlace permite iniciar sesión y conserva la clase seleccionada. |
| QR revocado, vencido y clase cerrada | El servidor rechaza el intento sin guardar asistencia. |
| Reescaneo | Continúa existiendo un solo registro para la clase, el aprendiz y el día. |
| Accesibilidad | El documento está en español, hay enlace de salto, etiquetas y contraste legible. |
| Uso en celular | El formulario y la selección de clase caben en pantalla. El QR puede abrirse desde la cámara del teléfono. |
| Persistencia | Una cuenta y su asistencia siguen disponibles después de reiniciar el servicio. |

```powershell
npm run lint
npm run build
npx tsx --test tests/integration/apiClientAndValidation.test.ts tests/usability/usabilityAndFunctional.test.ts
$env:ACADEQR_SEED_DEMO = 'true'
python backend/test_mvp_functional.py
```

La batería Python utiliza una base SQLite temporal, independiente de las cuentas reales. Para ejecutarla instala las dependencias indicadas en `backend/requirements.txt` y `httpx`.

## Resultados del 9 de diciembre de 2026

- FastAPI con SQLite temporal: 9 de 9 escenarios aprobados, incluidos los permisos entre instructores.
- Integración y usabilidad automatizadas: 8 de 8 pruebas aprobadas. La comprobación de tipos y la compilación finalizaron correctamente.
- Formulario publicado: ingreso y registro a 390 px sin desbordamiento horizontal.
- Uvicorn local con SQLite: registro, acceso HTTP y nuevo ingreso de la misma cuenta tras el reinicio.
- Uvicorn local con XAMPP: `/acceso` respondió HTTP 200 y `/api/health` confirmó `conectado_mysql_xampp` en `acadeqr_db`. En una prueba aislada, un fallo de conexión en modo MySQL obligatorio devolvió HTTP 503 sin consultar SQLite.
- Perfiles existentes: los aprendices sin ficha pueden abrir el formulario de perfil desde el enlace QR y regresar a la misma clase al guardarla. La ficha debe coincidir con la que registró el instructor.
- Servidor público: el enlace de AI Studio responde y su API informa almacenamiento en memoria. La prueba de persistencia local no acredita persistencia en ese dominio.
