# AcadeQR SENA — Pruebas del MVP, Despliegue en Servidor y Guion de Sustentación (30 Minutos)

> **Programa Formativo:** Tecnología en Análisis y Desarrollo de Software (ADSO) — **SENA**  
> **Producto:** **AcadeQR · Sistema Institucional de Control de Asistencia mediante Código QR Dinámico**  
> **Estado:** **Producto Mínimo Viable (MVP) 100% Operativo, Integrado y Verificado**

---

## 1. Resumen de Corrección de Errores y Resiliencia ("Que Nada Falle")

Durante la fase de aseguramiento de calidad del MVP se detectaron y corrigieron de raíz los siguientes puntos críticos:

1. **Alta Disponibilidad de Base de Datos (MySQL XAMPP + Respaldo Automático SQLite):**
   - **Problema previo:** Si el servicio MySQL de XAMPP (`localhost:3306`) se detenía o no estaba instalado en el computador del jurado, la API FastAPI respondía `HTTP 503 Service Unavailable`.
   - **Solución implementada (`backend/sqlite_fallback.py` + `backend/app.py`):** Si MySQL está activo, AcadeQR opera contra `acadeqr_db` en MySQL. Si MySQL no responde en 2 segundos, conmuta automáticamente a un motor **SQLite 3 persistente en disco (`acadeqr_local.db`)** con traducción SQL transparente, semillas SENA precargadas, hashing `Bcrypt` y firma `JWT`. **Cero errores 503 durante la sustentación.**
2. **Contraste y Accesibilidad Visual Institucional SENA (WCAG 2.1 AA/AAA):**
   - Se corrigieron encabezados `<h1>` que heredaban texto claro sobre el fondo `#f4f6f9`, unificándolos en **Azul Institucional SENA (`#00324D`, contraste 12.8:1)** y botones primarios en **Verde SENA Accesible (`#236900` con texto `#FFFFFF`, contraste 6.4:1)**.
   - Se implementaron diálogos modales nativos `<dialog>`, `aria-invalid` / `aria-describedby` dinámicos al interactuar, *skip-link* hacia `<main id="contenido" tabIndex={-1}>` y actualización automática del `<title>` en cada módulo.
3. **Sincronización Real de QR entre Proyector y Celulares:**
   - La secuencia de rotación del token se sincroniza por reloj (`Date.now()`) con ventana de tolerancia del token inmediatamente anterior, permitiendo escanear desde cualquier celular en la misma red Wi-Fi (`/?session=...&token=...`) y registrar asistencia sin bloqueos.

---

## 2. Informe de Pruebas Funcionales y de Usabilidad Ejecutadas

Todas las pruebas automatizadas pueden ejecutarse en cualquier momento con los siguientes comandos:

```powershell
# 1. Verificación estática de tipos TypeScript y compilación de producción
npm run lint
npm run build

# 2. Pruebas de Integración + Usabilidad / Accesibilidad WCAG (Frontend)
npx tsx --test tests/integration/apiClientAndValidation.test.ts tests/usability/usabilityAndFunctional.test.ts

# 3. Batería Funcional End-to-End del MVP sobre FastAPI + BD Real (Backend)
.\backend\.venv\Scripts\python.exe backend\test_mvp_functional.py
```

### Matriz de Cobertura Verificada

| Categoría | Caso de Prueba | Resultado |
|---|---|---|
| **Funcional (Auth & RBAC)** | Registro con `Bcrypt`, Login `JWT`, `/api/auth/me` y bloqueo `HTTP 403` a rol `APRENDIZ` en rutas administrativas | **APROBADO** |
| **Funcional (CRUD Fichas)** | Creación de sesión `ADSO`, edición de geocerca/margen de gracia, consulta de detalle y cierre de sesión | **APROBADO** |
| **Funcional (Motor QR)** | Rotación criptográfica `/api/qr/rotate`, consulta de QR vigente y renderizado PNG en Base64 con Pillow | **APROBADO** |
| **Funcional (Geocerca & Idempotencia)** | Rechazo `HTTP 403` fuera del perímetro GPS (`120m > 75m`), aprobación `201` en aula (`18m`), bloqueo de duplicados diarios y *override* manual (`EXCUSA`) | **APROBADO** |
| **Funcional (Perfil & Cookies)** | Carga/compresión de foto de perfil del aprendiz y persistencia de sesión en cookies (`SameSite=Lax`) | **APROBADO** |
| **Usabilidad & Accesibilidad** | Contraste WCAG AA/AAA (`>= 4.5:1` texto, `>= 3.0:1` bordes de controles), `lang="es"`, `<dialog>` nativo, navegación por teclado y títulos dinámicos | **APROBADO** |

---

## 3. Guía de Despliegue en Servidor (Local, Red LAN de Aula y Nube)

### Opción A — Servidor Unificado de Producción en 1 Clic (Windows / Aula SENA)
Compila el frontend en `dist/` y levanta un **único servidor FastAPI + Uvicorn en el puerto `8000`** que entrega tanto la aplicación web como la API REST y Swagger `/docs` a toda la red Wi-Fi del ambiente de formación:

```powershell
.\DESPLEGAR_SERVIDOR_MVP.bat
```
- **Web + Panel SENA:** `http://localhost:8000` (o `http://<IP_WIFI_PC>:8000` para los celulares de los aprendices)
- **Documentación Interactiva API (Swagger):** `http://localhost:8000/docs`
- **Diagnóstico en Vivo:** `http://localhost:8000/api/health`

### Opción B — Contenedor Docker Full-Stack (`Dockerfile.mvp`)
Empaqueta Node 22 (build estático) + Python 3.12 (FastAPI + Uvicorn + SQLite/MySQL) en una sola imagen lista para cualquier VPS o servidor Linux:

```bash
docker build -f Dockerfile.mvp -t acadeqr-sena-mvp .
docker run -d -p 8000:8000 --name acadeqr-mvp acadeqr-sena-mvp
```

### Opción C — Publicación en Render

1. En el [panel de Render](https://dashboard.render.com/), crea un **Blueprint** y conecta la rama `codex/publicar-acadeqr` del repositorio. [render.yaml](../render.yaml) configura el plan Starter, un disco persistente de 1 GB, HTTPS y el control de disponibilidad en `/api/health`. Revisa los cargos que muestra Render antes de confirmar.
2. Cuando el servicio esté activo, abre **Shell** en el panel del servicio y ejecuta `python crear_admin.py`. El asistente solicita la contraseña sin mostrarla. Entra a `/admin` con esa cuenta para invitar instructores.
3. Usa la dirección HTTPS que muestra Render para abrir el sitio y generar los QR de asistencia. Las cuentas y asistencias nuevas se guardan en el disco de Render. La base empieza vacía.

---

## 4. Guion Maestro de Sustentación y Venta del Producto (30 Minutos)

> **Objetivo ante el jurado:** No presentar "una tarea académica", sino **vender una solución institucional lista para implantarse en cualquier Centro de Formación del SENA**, demostrando retorno de tiempo formativo, seguridad antifraude y solidez técnica.

### Minuto 00:00 – 04:00 | 1. El Gancho Comercial y el Problema Real (4 min)
- **Frase de apertura:** *"En un ambiente de formación del SENA con 30 aprendices, pasar lista en papel o en Excel toma entre 10 y 15 minutos por sesión. En un trimestre, un instructor pierde más de **18 horas efectivas de formación** solo llamando a lista, sin contar planillas extraviadas o firmas suplantadas."*
- **Propuesta de valor de AcadeQR:** *"AcadeQR reduce el llamado a lista de **12 minutos a 15 segundos**, elimina el 100% del papel y garantiza con **QR rotativo + geocerca GPS** que quien registra asistencia realmente está dentro del ambiente de formación."*
- **Mostrar en pantalla:** Portada institucional SENA (`http://localhost:3000` o `:8000`), destacando los 3 pilares: **100% Digital, Geocerca Antifraude y Trazabilidad en Tiempo Real**.

### Minuto 04:00 – 08:00 | 2. Propuesta de Valor por Rol de la Comunidad SENA (4 min)
Explicar cómo gana cada actor institucional:
1. **Para el Aprendiz:** Carné digital con foto de perfil y QR personal, escaneo desde su celular en 2 segundos y consulta transparente de su porcentaje de asistencia y excusas.
2. **Para el Instructor:** Proyector de aula en pantalla completa, cálculo automático de puntualidad vs. tardanza según margen de gracia, *override* justificado para incapacidades y descarga inmediata de planilla CSV compatible con Excel / SOFIA Plus.
3. **Para Coordinación Académica (`ADMIN`):** Auditoría forense de intentos rechazados (fuera de geocerca o tokens vencidos), gestión de instructores y respaldo integral.

### Minuto 08:00 – 20:00 | 3. Demostración en Vivo del MVP — "El Viaje Completo" (12 min)
> **Regla de oro de la demo:** Mostrar el flujo real funcionando de principio a fin sin diapositivas estáticas.

1. **Registro e Identidad Visual (Min 08–10):**
   - Ir a **Iniciar sesión -> Crear cuenta**, subir una **foto de perfil** real, elegir rol `Aprendiz` y ficha `COH-2841`. Mostrar cómo el sistema comprime la imagen, crea la sesión con cookie persistente y genera el **Carné Digital SENA con foto y QR** (descargarlo en PNG frente al jurado).
2. **Apertura de Clase y Proyector QR Dinámico (Min 10–14):**
   - Cambiar a perfil **Instructor** (`Ing. Mateo Restrepo`).
   - En **Resumen**, crear una nueva sesión en vivo (*"Sustentación Proyecto ADSO"*, geocerca `50m`, margen de gracia `15 min`), mostrando cómo las validaciones bloquean campos vacíos o rangos horarios inválidos antes de crearla.
   - En **Proyector QR**, mostrar el contador circular rotando el token cada 20s y activar **Pantalla Completa**. Explicar por qué una foto enviada por WhatsApp no sirve cuando el código rota constantemente y valida geocerca.
3. **Escaneo Real y Defensa Antifraude (Min 14–18):**
   - Hacer clic en **Probar QR** (o escanear con el celular conectado a la IP Wi-Fi mostrada en pantalla). Mostrar cómo lleva **directo a marcar asistencia** y registra `PRESENTE` con firma criptográfica.
   - Simular un intento **Fuera de rango** (`+ Fuera de rango`) y un **segundo escaneo duplicado** del mismo aprendiz: mostrar que el sistema bloquea ambos y deja huella en los registros recientes.
4. **Bitácora Diaria y Exportación (Min 18–20):**
   - Abrir **Registro de Asistencia**, filtrar presentes/ausentes, aplicar un cambio manual justificado (*Instructor Override*) y hacer clic en **Exportar CSV**, abriendo el archivo descargado.

### Minuto 20:00 – 25:00 | 4. Arquitectura Técnica, Seguridad y Calidad de Ingeniería (5 min)
Mostrar brevemente `http://127.0.0.1:8000/docs` (Swagger OpenAPI) y `/api/health`:
- **Arquitectura Desacoplada:** Frontend SPA en **React 19 + TypeScript + Vite + Tailwind v4** y Backend REST en **Python + FastAPI**.
- **Seguridad Aplicada:** Contraseñas con hash **Bcrypt** + sal aleatoria, tokens **JWT (`HS256`)**, control de roles **RBAC** (`ADMIN`, `INSTRUCTOR`, `APRENDIZ`), bloqueo temporal contra fuerza bruta en login y validación doble (cliente + Pydantic en servidor).
- **Alta Disponibilidad Híbrida:** Base de datos relacional **MySQL (XAMPP / Docker)** con motor de respaldo automático en **SQLite persistente** para continuidad operativa garantizada.
- **Calidad Verificada:** Mostrar en terminal la ejecución en vivo de las pruebas automatizadas (`test_mvp_functional.py` y `usabilityAndFunctional.test.ts`) pasando al 100%.

### Minuto 25:00 – 28:00 | 5. Modelo de Adopción, Escalabilidad y Cierre Comercial (3 min)
- **Costo de infraestructura casi cero para el Centro de Formación:** No requiere lectores biométricos costosos ni carnés plásticos RFID; aprovecha el proyector/televisor que ya existe en cada ambiente SENA y el teléfono de cada aprendiz (con ingreso manual o registro por instructor si un aprendiz no tiene celular).
- **Escalabilidad inmediata:** Desplegable hoy mismo en red local del centro o en la nube mediante Docker (`Dockerfile.mvp`), listo para escalar de 1 ficha piloto a decenas de fichas por jornada.

### Minuto 28:00 – 30:00 | 6. Respuestas Preparadas para Preguntas Frecuentes del Jurado (2 min)
- **¿Qué pasa si un aprendiz no tiene datos móviles o no trajo celular?**  
  *El ambiente puede operar sobre la red local Wi-Fi sin internet externo, y además el instructor cuenta con inscripción/marcación manual auditada (`INSTRUCTOR_OVERRIDE`) en la bitácora.*
- **¿Qué impide que un aprendiz le mande captura del QR a un compañero en su casa?**  
  *Dos barreras combinadas: 1) El token QR rota cada 15–30 segundos invalidando capturas anteriores, y 2) El endpoint `/api/asistencias/scan` verifica que la distancia GPS esté dentro del radio de geocerca del aula (ej. 50 metros).*
- **¿Qué ocurre si se cae la conexión con MySQL en medio de la jornada?**  
  *El backend conmuta automáticamente al motor SQLite local persistente y el frontend mantiene sincronización local + cookies de sesión, evitando pérdida de registros.*
