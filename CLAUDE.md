# BRS - Batería de Riesgo Psicosocial

## RESUMEN DEL PROYECTO

Plataforma SaaS multi-empresa para la evaluación de factores de riesgo psicosocial basada en la **Batería oficial del Ministerio de la Protección Social de Colombia** (Resolución 2646 de 2008). Los psicólogos se auto-registran, crean sus propias empresas y gestionan múltiples baterías de forma independiente. Desplegada en producción en DigitalOcean App Platform.

**URL Producción**: https://bateriariesgopsicosocial.com (alias: https://brs-abaxh.ondigitalocean.app)
**Repositorio**: https://github.com/dtalero78/BRS

## ARQUITECTURA

```
Frontend (Next.js + TypeScript + Tailwind CSS)
    ↓  (exportado estático, servido por Express)
Backend (Node.js/Express + Knex.js)
    ↓
PostgreSQL (DigitalOcean Managed Database, SSL requerido)
```

**Modelo de despliegue**: Single-service en DigitalOcean App Platform. El backend Express sirve el frontend como archivos estáticos desde `frontend/out/`. No hay servicio separado de frontend en producción.

## INFRAESTRUCTURA DE PRODUCCIÓN

- **DO App ID**: `420e1df4-744a-4442-a9b9-87c8b8603eb7`
- **DB Host**: `brs-do-user-19197755-0.l.db.ondigitalocean.com`
- **DB Port**: `25060` | **DB Name**: `defaultdb` | **DB User**: `doadmin`
- **DB Password**: (ver variable de entorno en DigitalOcean) (SSL requerido, `rejectUnauthorized: false`)
- **doctl**: `~/bin/doctl`

### Usuarios de Prueba
| Rol | Email | Password |
|-----|-------|----------|
| Admin | admin@brsdigital.com | (en gestor de contraseñas) |
| Evaluador | evaluator@test.com | (en gestor de contraseñas) |
| Participante | carlos.ruiz@techcorp.com | (acceso por token) |

> ⚠️ Las contraseñas NO se documentan aquí (repo público). Guárdalas en un gestor
> de contraseñas. Este archivo antes exponía `admin123`/`evaluator123`: **rótalas**.

### Datos de Prueba
- Participante Carlos Ruiz: `participant_id=5`, `participant_evaluation_id=5`
- Tiene 4 respuestas completadas: estres, extralaboral, intralaboral_a, ficha_datos
- Tiene resultados calculados: 34 dimensiones/dominios

## ESTRUCTURA DEL PROYECTO

```
BRS/
├── .do/app.yaml              # Config DigitalOcean (no se usa, deploy es single-service)
├── backend/
│   ├── server.js             # Express server principal (sirve frontend estático)
│   ├── package.json          # `start` chain: `knex migrate:latest && node server.js`
│   ├── knexfile.js           # Config Knex (SSL DENTRO de connection en production)
│   ├── config/
│   │   └── database.js       # Conexión PostgreSQL con Knex.js (SSL)
│   ├── middleware/
│   │   ├── auth.js           # JWT verification, role-based auth, getOwnedCompanyIds()
│   │   └── api-key.js        # Auth por X-Api-Key (integración server-to-server, timing-safe)
│   ├── migrations/           # Migraciones Knex (corren auto en cada deploy)
│   │   ├── 20241201*.js      # Esquema inicial (companies, users, evaluations, …)
│   │   ├── 20250903*.js      # access_token + ficha_datos questionnaire_type
│   │   ├── 20260420000001_scope_participants_email_per_company.js
│   │   ├── 20260526000001_add_integration_metadata_to_participant_evaluations.js
│   │   ├── 20260730000001_add_face_verification.js  # foto de referencia + bitácora de intentos
│   │   ├── 20260731000001_add_questionnaire_type_to_face_verifications.js  # verificación por cuestionario
│   │   ├── 20260731000002_allow_coping_questionnaire_type.js  # deriva: coping faltaba en las CHECK
│   │   ├── 20260902000001_add_include_coping_to_evaluations.js  # Brief COPE opcional por evaluación
│   │   ├── 20260903000001_add_wompi_payments.js  # payments + payment_items + PE.paid_at (pago por prueba)
│   │   ├── 20261026000001_add_sofi_questionnaire.js  # 'sofi' en las CHECK + evaluations.include_sofi
│   │   └── 20261127000001_add_language_to_evaluations.js  # evaluations.language ('es'|'en')
│   ├── routes/
│   │   ├── auth.js           # Login, register (self-service evaluador), refresh, logout
│   │   ├── companies.js      # CRUD empresas (admin + evaluador con ownership)
│   │   ├── users.js          # CRUD usuarios (admin)
│   │   ├── evaluations.js    # Gestión de evaluaciones + import/preview Excel
│   │   ├── participants.js   # Gestión de participantes (filtrado por ownership)
│   │   ├── participant-access.js # Acceso público por token
│   │   ├── integration.js    # Provisión server-to-server de participantes (BSL-PLATAFORMA2)
│   │   ├── questionnaires.js # Servir cuestionarios
│   │   ├── responses.js      # Guardar/recuperar respuestas
│   │   ├── results.js        # Calcular y consultar resultados (filtrado por ownership)
│   │   ├── reports.js        # Generación de PDF (PDFKit)
│   │   ├── payments.js       # Pago por prueba con Wompi (pendientes, checkout, verify, webhook)
│   │   └── system.js         # Config, health, baremos
│   ├── services/
│   │   ├── webhook-emitter.js # Webhook evaluation.completed (HMAC-SHA256) a sistemas externos
│   │   └── wompi.js           # Firma de integridad, checksum de eventos, consulta y aplicación de transacciones
│   └── utils/
│       ├── rekognition.js            # Verificación facial AWS (DetectFaces + CompareFaces)
│       ├── calculate-results.js      # Motor de cálculo BRS oficial
│       ├── calculate-sofi.js         # Motor del SOFI-SM (fatiga laboral, opcional)
│       ├── baremos-completos.js      # Baremos Tablas 29-34 del Ministerio
│       ├── excel-import-detector.js  # Detector header-aware + parser de respuestas Excel
│       ├── pdf-charts.js             # Gráficas PDF: pie, bar, grouped bar, tablas
│       ├── presentation-pptx.js      # Presentación de PowerPoint del informe organizacional (pptxgenjs)
│       ├── report-templates.js       # Textos estáticos, mapeos dimensiones, intervenciones
│       └── report-data-aggregator.js # Agregación demográfica y resultados por forma A/B
├── frontend/
│   ├── config/
│   │   └── api.ts            # API_URL config (relativa en prod, localhost en dev)
│   ├── components/
│   │   ├── FaceCapture.tsx    # Captura de selfie (getUserMedia + canvas) para verificación facial
│   │   ├── FlowLayout.tsx     # Layout Typeform-style: header + content (reemplaza Layout para la mayoría de páginas)
│   │   ├── FlowOption.tsx     # Card-option con letra, icono, badge, arrow (para hubs)
│   │   ├── FlowQuestion.tsx   # Título de pregunta estilo Typeform
│   │   ├── FlowStats.tsx      # Barra de estadísticas compactas
│   │   ├── Layout.tsx         # Sidebar + topbar legacy (solo participantes y páginas específicas)
│   │   ├── QuestionnaireForm.tsx # Formulario progresivo de cuestionarios
│   │   ├── ReportGenerator.tsx   # UI para generar reportes PDF
│   │   ├── ResultsDimensionCard.tsx
│   │   ├── ResultsDomainsChart.tsx
│   │   ├── ResultsInterpretation.tsx
│   │   └── RiskSummaryChart.tsx
│   ├── hooks/
│   │   └── useFlowKeyboard.ts # Hook para navegación por teclado (A-Z) en hubs
│   ├── public/
│   │   └── fonts/
│   │       └── ibrand.otf     # Font personalizado para branding
│   ├── pages/
│   │   ├── index.tsx                    # Landing page (auto-redirect si logueado)
│   │   ├── _app.tsx                     # App wrapper
│   │   ├── auth/
│   │   │   ├── login.tsx                # Login (con link a registro)
│   │   │   └── register.tsx             # Auto-registro de evaluadores (sin empresa)
│   │   ├── admin/
│   │   │   ├── dashboard.tsx            # Dashboard admin (FlowLayout hub)
│   │   │   ├── companies.tsx            # CRUD empresas (FlowLayout full)
│   │   │   └── users.tsx                # CRUD usuarios (FlowLayout full)
│   │   ├── evaluator/
│   │   │   ├── dashboard.tsx            # Dashboard evaluador (FlowLayout hub)
│   │   │   ├── companies.tsx            # CRUD empresas del evaluador (FlowLayout full)
│   │   │   ├── evaluations.tsx          # Gestión evaluaciones + selector empresa
│   │   │   ├── participants.tsx         # Gestión participantes (FlowLayout full)
│   │   │   ├── results.tsx              # Lista de resultados
│   │   │   ├── results/[participantId].tsx # Resultados detallados por participante
│   │   │   ├── results-dashboard/       # Dashboard visual de resultados
│   │   │   ├── organizational-dashboard/ # Dashboard organizacional
│   │   │   ├── payments.tsx             # Pruebas pendientes de pago + checkout Wompi + historial
│   │   │   ├── payments/result.tsx      # Retorno de Wompi: verifica la transacción y muestra el estado
│   │   │   └── reports.tsx              # Generador de reportes PDF
│   │   └── participant/
│   │       ├── questionnaires.tsx       # Lista de cuestionarios
│   │       ├── questionnaires/[id].tsx  # Completar cuestionario
│   │       └── evaluation/[token].tsx   # Acceso público por token
│   └── out/                             # Build estático exportado
└── database/
    └── schema.sql                       # Schema inicial
```

## BASE DE DATOS

```sql
-- Gestión de usuarios y empresas
users (id, email, phone [nullable], password_hash, role, company_id [nullable], active, created_at, updated_at)
companies (id, name, nit, contact_email, contact_phone, active, created_by [FK→users], created_at, updated_at)
participants (id, company_id, email, demographic_data, active, created_at, updated_at)

-- Sistema de evaluaciones
evaluations (id, company_id, name, description, start_date, end_date, status, created_by, created_at)
participant_evaluations (id, evaluation_id, participant_id, status, assigned_at, completed_at, updated_at)

-- Respuestas y resultados
responses (id, participant_evaluation_id, questionnaire_type, responses, completed_at, created_at)
results (id, participant_evaluation_id, questionnaire_type, results, calculated_at, created_at)

-- Pagos por prueba (Wompi)
payments (id, user_id, reference [unique], kind ['tests'|'presentation'], presentation_key, amount_in_cents, currency, unit_price_in_cents, quantity, status, wompi_transaction_id, payment_method, wompi_payload, approved_at, created_at, updated_at)
payment_items (id, payment_id, participant_evaluation_id)
-- participant_evaluations también tiene paid_at + payment_id (prueba liberada)
-- evaluations tiene paid/paid_at/paid_by (interruptor manual del admin para toda la evaluación)

-- Configuración del sistema
system_configs (id, config_key, config_value, description, updated_at)
audit_logs (id, user_id, action, table_name, record_id, old_values, new_values, created_at)
```

### Modelo SaaS Multi-Empresa
- `companies.created_by` vincula cada empresa al evaluador que la creó (ownership)
- `users.company_id` es nullable — evaluadores nuevos se registran sin empresa
- Filtrado por ownership: `getOwnedCompanyIds(userId)` → `whereIn('company_id', ownedIds)`
- JWT payload: `{userId, role}` — sin companyId fijo
- Admin ve todo; evaluador solo ve sus empresas y datos asociados
- **Constraint `participants.email`**: único por `(company_id, email)`, no global (migración `20260420000001`). Esto permite que dos empresas importen el mismo documento de identidad sin colisionar.

### Migraciones Knex
- Corren automáticamente al arrancar el container: `npm start` = `knex migrate:latest && node server.js`
- Idempotentes: knex registra cada migración aplicada en `knex_migrations`, no las re-ejecuta
- Si una migración falla, el container no arranca → DigitalOcean hace rollback automático al deploy anterior
- Para crear una nueva: archivo en `backend/migrations/<timestamp>_<nombre>.js` con `exports.up` y `exports.down`

**Formato de `results.results`** (JSONB array):
```json
[
  {"dimension": "sintomas_fisiologicos", "rawScore": 6, "transformedScore": 25, "percentile": 25, "riskLevel": "sin_riesgo"},
  {"dimension": "demandas_del_trabajo_total", "rawScore": null, "transformedScore": 45.2, "percentile": null, "riskLevel": "riesgo_alto"}
]
```
Dimensiones con sufijo `_total` son totales de dominio.

**Formato de `responses.responses`** (JSONB array):
```json
[{"questionNumber": 1, "responseValue": 3}, {"questionNumber": 2, "responseValue": 1}]
```

## API REST - ENDPOINTS

### Autenticación (`/api/auth`)
- `POST /login` - JWT login (devuelve token + user data + lista de empresas)
- `POST /register` - Auto-registro evaluador (email, password, nombre y celular — sin empresa). El celular es obligatorio y se guarda normalizado en `users.phone` (sin espacios ni guiones, `+` opcional, 7-15 dígitos); se ve en la pestaña de evaluadores de `/evaluator/admin-clients`. Los registrados antes del 2026-10-12 no lo tienen.
- `POST /refresh` - Renovar token
- `POST /logout` - Cerrar sesión

### Empresas (`/api/companies`)
- `GET /mine` - Empresas del evaluador (ownership via `created_by`)
- `POST /` - Crear empresa (admin o evaluador, set `created_by = userId`)
- `PUT /:id` - Editar empresa (admin: cualquiera, evaluador: solo propias)
- `DELETE /:id` - Eliminar empresa (admin: cualquiera, evaluador: solo propias)
- `GET /` - Listar todas (solo admin)

### Usuarios (`/api/users`) - Solo admin
- `GET /` | `POST /` | `PUT /:id` | `DELETE /:id`

### Evaluaciones (`/api/evaluations`)
- `GET /` - Listar (filtrado por ownership para evaluadores)
- `POST /` - Crear (requiere `companyId` en body, evaluador elige empresa; `includeCoping` opcional, default `true`)
- `PUT /:id` (acepta `includeCoping`) | `POST /:id/assign`
- `GET /:id/consent-text` | `PUT /:id/consent-text` - Texto del consentimiento informado por evaluación
- `POST /:id/preview-excel` - Analiza el Excel y devuelve layout detectado + muestra de filas, sin persistir nada (multipart `file`)
- `POST /:id/import-excel` - Crea participantes + respuestas + resultados desde Excel (multipart `file`, máx 10MB)

### Participantes (`/api/participants`)
- `GET /` - Listar (filtrado por ownership)
- `POST /` | `PUT /:id` | `GET /evaluation/:evalId`
- `DELETE /:id?evaluationId=N` - Quita a la persona **solo de esa evaluación** (borra ese PE con sus responses/results); si se queda sin evaluaciones, borra también al participante. Es lo que usa el botón de la tabla.
- `DELETE /:id` (sin evaluationId) - Borra a la persona entera, de **todas** sus evaluaciones, con cascada. Ningún botón lo usa ya. Reportado el 2026-12-02 (Petroworks): la evaluadora quitó un duplicado de "PW 160" y perdió las respuestas que esa persona tenía en "PW 130"; se recuperaron con un fork PITR. El aviso de confirmación ahora dice si esa asignación ya tiene respuestas.
- `GET /face-verification-status` - Probe: ¿esta instancia tiene verificación facial? (va ANTES de `/:id`)
- `GET /:id/face` - Estado del enrolamiento + últimos 10 intentos
- `POST /:id/reset-face` - Borra la foto de referencia (válvula de escape del modo bloqueante)

### Cuestionarios (`/api/questionnaires`)
- `GET /` - Listar tipos | `GET /:type` - Obtener (forma_a, forma_b, extralaboral, estres)

### Respuestas (`/api/responses`)
- `POST /` | `GET /evaluation/:evalId/participant/:partId` | `PUT /:id`

### Resultados (`/api/results`)
- `POST /calculate/:participantEvaluationId` - Calcula y guarda resultados
- `GET /participant/:participantEvaluationId` - Resultados por participante
- `GET /evaluation/:evalId` - Resultados por evaluación

### Reportes (`/api/reports`)
- `POST /individual` - PDF individual (`{participantEvaluationId}`)
- `POST /organizational` - PDF organizacional (`{evaluationId}`)
- `POST /presentation` - Presentación de PowerPoint del informe organizacional (`{evaluationId, evaluationIds?, texts?}`); `400 NO_RESULTS` si no hay resultados; `403 PRESENTATION_NOT_PURCHASED` si no se ha pagado

### Acceso Participante (`/api/participant-access`)
- `POST /lookup` - **Puerta general**: `{documentNumber}` → lista de tokens de esa persona. Público, con límite de intentos fallidos.
- `POST /token/validate` - Validar token de acceso (devuelve `company: {name, logoUrl}` para la co-marca)
- `GET /token/:token/questionnaires` - Cuestionarios disponibles
- `POST /token/:token/responses` - Guardar respuestas
- `GET /:token/consent` - Texto del consentimiento + si ya aceptó/rechazó
- `POST /:token/consent` - Registra la decisión (`{accepted: boolean}`)
- `GET /:token/face-status` - ¿Esta instancia exige verificación facial? ¿ya está enrolado/verificado?
- `POST /:token/face` - Enrola (1er ingreso) o verifica la selfie. Rate limit por token.

### Pagos (`/api/payments`) - Evaluador
- `GET /config` - ¿Está activo el cobro? precio por prueba, ambiente (sandbox/producción)
- `GET /pending` - Pruebas sin pagar de sus empresas (agrupables por evaluación) + totales
- `POST /checkout` - `{participantEvaluationIds}` → crea la orden y devuelve `checkoutUrl` de Wompi con el monto firmado
- `GET /presentation` | `POST /presentation/checkout` - Presentación de PowerPoint ($45.000): estado + portada para la vista previa, y orden de pago (`{evaluationId, evaluationIds?}`)
- `POST /verify` - `{transactionId}` (tras el redirect) o `{reference}` → consulta a Wompi y aplica el estado
- `GET /` - Historial de órdenes | `GET /:reference` - Detalle con las pruebas incluidas
- `POST /wompi/events` - **Webhook público** de Wompi (verifica el checksum con `WOMPI_EVENTS_SECRET`)

### Integración server-to-server (`/api/integration`) - Auth por `X-Api-Key`
- `POST /participant` - Provisiona participant + participant_evaluation y devuelve token de acceso + URL. Idempotente por `externalRef`.

### Sistema (`/api/system`)
- `GET /health` | `POST /load-questionnaires` | `POST /load-baremos` | `GET /baremos-summary`

## MOTOR DE CÁLCULO BRS

**Archivo**: `backend/utils/calculate-results.js`
**Firma**: `calculateResults(questionnaireType, responses, options)` donde `responses` es `[{question_number, response_value}]` y `options` puede incluir `{ occupationalGroup: 'jefes' | 'auxiliares' }`

- **Fórmula oficial**: `(Puntaje obtenido / Factor de transformación) * 100`
- **Escala Likert intralaboral/extralaboral**: Siempre (4), Casi siempre (3), Algunas veces (2), Casi nunca (1), Nunca (0)
- **Escala Likert estrés**: Siempre (3), Casi siempre (2), A veces (1), Nunca (0) → con puntuación variable por ítem
- **Ítems invertidos**: Tablas 21, 22, 11 del documento oficial. Ítems protectores usan `score = 4 - responseValue`
- **5 niveles de riesgo**: sin_riesgo, riesgo_bajo, riesgo_medio, riesgo_alto, riesgo_muy_alto
- Retorna array de objetos: `{dimension, rawScore, transformedScore, percentile, riskLevel}`
- Incluye totales de dominio (`*_total`) y puntaje total (`puntaje_total_*`)

### Dimensiones implementadas (Tabla 23):
- **Forma A Intralaboral**: 19 dimensiones + 4 dominios + 1 total general (items NO secuenciales por dimensión)
- **Forma B Intralaboral**: 16 dimensiones + 4 dominios + 1 total general
- **Extralaboral**: 7 dimensiones + 1 total (con baremos duales: Tabla 17 jefes / Tabla 18 auxiliares)
- **Estrés**: Solo puntaje total con metodología de promedios ponderados (×4, ×3, ×2, ×1) y factor 61.16

### Baremos (`backend/utils/baremos-completos.js`)
- Intralaboral: Tablas 29-33 del documento oficial (verificados correctos)
- Extralaboral: Tabla 17 (jefes/profesionales) y Tabla 18 (auxiliares/operarios) - baremos duales
- Estrés: Tabla 6 - baremos duales por grupo ocupacional (solo puntaje total)
- Total general: Tabla 34 (intralaboral + extralaboral combinado)

## IMPORTACIÓN MASIVA POR EXCEL

**Módulo**: `backend/utils/excel-import-detector.js`
**Endpoints**: `POST /api/evaluations/:id/preview-excel` y `POST /api/evaluations/:id/import-excel`
**UI**: Modal de 3 pasos en `frontend/pages/evaluator/evaluations.tsx` (select → preview → result)

### Detección por header (no por posición fija)
El detector tolera layouts no estándar de cualquier empresa:
- `findHeaderRow(data)` — escanea las primeras 3 filas y elige la que más matches tiene con keywords conocidos (documento, nombre, sexo, cargo, etc.)
- `detectSectionBanners(data, headerRow)` — detecta filas-bandera (`SOCIODEMOGRÁFICO`, `INTRALABORAL`, etc.) que dividen secciones (formato fundacionsanmartin)
- `detectLayout(headers, banners)` — 3 pasadas:
  1. Asigna campos socio cuyo header tiene prefijo de pregunta numerada (`13. ¿Cuál es el nombre del cargo?`)
  2. Asigna campos socio restantes con cualquier match (metadata como `PUESTO DE TRABAJO`)
  3. Asigna items de cuestionario por número embebido (`..114. Mi trabajo me exige…`) y los clasifica por sección via banners o keywords del header
- Salta columnas filtro (no son items): `Soy jefe de otras personas`, `Las siguientes preguntas relacionadas con la atención a clientes y usuarios`, `Si su respuesta fue SI por favor responda` (sin item embebido)

### Parser de respuestas
`parseResponseValue(val, scale)` acepta dos formatos:
- **Numérico** 0-4 (intra/extra) o 0-3 (estrés): asume escala invertida del Excel oficial (Siempre=0..Nunca=4) → convierte a BRS (Siempre=4..Nunca=0)
- **Texto** literal: `"Siempre"`, `"Casi siempre"`, `"Algunas veces"`, `"Casi nunca"`, `"Nunca"` → mapea directamente a la escala BRS
Los valores no parseables (textos sueltos, vacíos) se marcan como inválidos en el preview pero no rompen la importación.

### Generación del email sintético
Como los Excel no traen email, el importador minta `cc_<documento>@temp.com` por participante. El constraint único es `(company_id, email)` (no global), así que múltiples empresas pueden importar el mismo documento sin colisionar. Lookup dual reconoce el formato legacy con sufijo `_c<companyId>` (workaround temporal previo a la migración).

### Layout esperado vs detectado
| Forma | Items intralaboral | Items extralaboral | Items estrés |
|---|---|---|---|
| FA (jefes/profesionales) | 123 | 31 | 31 |
| FB (auxiliares/operarios) | 97 | 31 | 31 |

El preview muestra cuántos items detectó vs los esperados, columnas filtro, items faltantes y muestra de los primeros 5 participantes con conteo de respuestas válidas.

### Un Excel "mínimo" (sin columnas de ítems) ya no marca a todos como completados

Reportado el 2026-10-31 (empresa Cristal Vision Optica): la evaluadora subió un Excel con solo nombre/cargo/Forma A-B (sin columnas de preguntas — pensaba completar la batería después escaneando los cuadernillos por foto). El importador creaba los 3 `participant_evaluations` con **`status: 'completed'` incondicional**, seteado al insertar la fila, antes incluso de leer una sola celda de respuesta. Como el detector no encontró columnas de ítems, `intraResponses`/`extraResponses`/`stressResponses` quedaban en `{}`, pero el PE igual quedaba "100% completado" con `completed_at` real — sin una sola respuesta ni fila en `results`. Si el evaluador exporta o cuenta "completados" para esa evaluación, contaba personas que en realidad no tienen nada respondido.

Ahora el status se decide **fila por fila, después de** intentar leer las respuestas: arrancan en `assigned`, y solo pasan a `completed` (con `completed_at`) si las 3 piezas de la batería oficial (intralaboral, extralaboral, estrés) trajeron algo; con alguna pero no todas quedan en `in_progress` — mismo criterio que `finalizePeStatus()` en el import por foto. Una fila de `responses` vacía tampoco se inserta: antes una fila `{}` se leía como "la contestó con cero respuestas válidas", cuando en realidad es que el Excel no traía esa sección.

**No se tocó el caso contrario** (Excel completo con todas las columnas de ítems, el uso normal del importador): sigue quedando `completed` exactamente igual que antes, porque las 3 piezas sí traen datos.

#### Archivos
- `backend/routes/evaluations.js` — bloque `POST /:evaluationId/import-excel`, `peStatusUpdates` + el `UPDATE` agrupado por status al final de la transacción

## INTEGRACIÓN SERVER-TO-SERVER (BSL-PLATAFORMA2)

Permite que un sistema externo (ej. BSL-PLATAFORMA2 / Platzi) provisione participantes en BRS y reciba notificación cuando completan la batería. Sin intervención manual del evaluador.

**Auth**: header `X-Api-Key` validado (timing-safe) contra `BRS_INTEGRATION_API_KEY` en `middleware/api-key.js`. Si la env var no está configurada, el endpoint responde 503 (fail-closed).

### Flujo de provisión — `POST /api/integration/participant`
Body: `{ externalRef, documentNumber, firstName, lastName, formType ('A'|'B'), email?, phone?, tenantId?, evaluatorEmail?, companyName?, callbackUrl?, returnUrl? }`. El evaluador y la empresa deben existir (no se auto-crean); se resuelven del body o de `BRS_INTEGRATION_DEFAULT_EVALUATOR` / `BRS_INTEGRATION_DEFAULT_COMPANY`.

1. **Idempotencia por `externalRef`**: si ya hay un PE con ese `externalRef` (columna `integration_metadata`), lo devuelve sin crear otro. Reintentos seguros.
2. Auto-crea una evaluación contenedora `"<Empresa> - Integración BSL"` por empresa (no editar manualmente).
3. Upsert de participant por `(company_id, email)`. Si no viene email, minta `cc_<documento>@temp.com` (mismo patrón que el importador de Excel).
4. PE con `access_token` de 64 chars y TTL de 90 días. Si ya existe un PE para `(evaluation_id, participant_id)`: **reusa** el token si sigue válido (regenerar dejaría la orden previa apuntando a 404); solo regenera si expiró.
5. Race-safe: la UNIQUE parcial `uniq_pe_external_ref` sobre `integration_metadata->>'externalRef'` previene PEs duplicados en POSTs concurrentes; la violación se maneja re-queryando al ganador.

Devuelve `{ token, url, participantId, participantEvaluationId, evaluationId, expiresAt, status, isNew }`. La `url` es `<BRS_PUBLIC_URL>/participant/evaluation/<token>`.

### Webhook de finalización (`services/webhook-emitter.js`)
Cuando el participante completa **toda** la batería, `participant-access.js` llama (sin await, fire-and-forget) a `notifyEvaluationCompleted(peId)`:
- No-op si el PE no tiene `integration_metadata.callbackUrl` (flujos no-integration son silenciosos).
- POST a `callbackUrl` con payload `evaluation.completed` (`externalRef`, `tenantId`, IDs, `status`, `completedAt`).
- Firma `X-Brs-Signature` = HMAC-SHA256(`BRS_WEBHOOK_SECRET`, body). Header `X-Brs-Event: evaluation.completed`.
- Timeout 8s, 1 reintento con backoff de 2s.

### `integration_metadata` (JSONB en `participant_evaluations`)
`{ source, externalRef, tenantId, callbackUrl, returnUrl, createdAt }`. Migración `20260526000001`. Índice GIN + UNIQUE parcial sobre `externalRef`.

### Redirect de retorno — DESACTIVADO
El `returnUrl` se sigue guardando y exponiendo en el API, pero el frontend **ya no redirige** al participante a la app externa al terminar (se quitó el `window.location.href` de `participant/evaluation/[token].tsx`). Ahora todos los participantes se quedan en la pantalla de éxito de BRS. El webhook sí sigue notificando a BSL.

### Env vars de integración
`BRS_INTEGRATION_API_KEY` (requerida), `BRS_WEBHOOK_SECRET` (requerida para webhooks), `BRS_PUBLIC_URL` (base de la URL del token), `BRS_INTEGRATION_DEFAULT_EVALUATOR`, `BRS_INTEGRATION_DEFAULT_COMPANY` (fallbacks).

## PAGO POR PRUEBA CON WOMPI

El evaluador paga por su cuenta las pruebas que aplicó y con eso se liberan los informes. Antes el único mecanismo era que el admin marcara `evaluations.paid` a mano desde `/evaluator/admin-clients`; ese interruptor **sigue existiendo** como cortesía/convenio y libera la evaluación completa aunque ninguna prueba tenga pago.

### La unidad de cobro es la prueba, no la evaluación
Una "prueba" es un `participant_evaluation` (una persona en una evaluación). El total del checkout lo fija **siempre el backend** a partir de las pruebas seleccionadas: el frontend nunca manda un monto ni un precio.

**Tarifa: tramos por volumen, y acuerdos por evaluador.** La tabla `pricing_tiers` define tramos del tipo "desde N pruebas, cada prueba cuesta X". El precio del tramo aplica a **toda la orden**, no solo a las pruebas que exceden el umbral.

- `user_id NULL` → tarifa de la instancia.
- `user_id` con valor → acuerdo negociado con ese evaluador, que **reemplaza por completo** a la global. No se mezclan: combinar tramos de dos tarifas daría precios que nadie negoció.
- Sin filas en la tabla, el cálculo cae a las env vars de siempre (`BRS_TEST_PRICE_COP` / `BRS_TEST_PRICE_BULK_COP` / `BRS_TEST_BULK_MIN_QTY`), así que una instancia que no use la tabla cobra exactamente igual que antes. Ese camino conserva el comportamiento viejo de bajar el precio al **superar** el umbral (en 251 con 250), no al alcanzarlo; los tramos de la tabla aplican desde `min_qty` inclusive.

`GET /api/payments/config` devuelve `tiers` y `pricingSource` (`'user' | 'global' | 'env'`), y la pantalla de Pagos lista los tramos; con un acuerdo propio muestra "Tarifa acordada contigo".

Se cargan con `node backend/scripts/set-pricing-tiers.js --user <email> 1:5000 50:4500 ...` (simula por defecto; escribe con `--apply`).

**Salvaguardas**, porque una tarifa mal cargada cobra mal dinero real:
- Un tramo cuyo precio **no baja** respecto al anterior se ignora: cobraría más por comprar más.
- Una tarifa que **no arranca en `min_qty = 1`** se descarta entera y el cálculo cae al nivel siguiente: sin tramo base no hay precio para una orden chica. Cargar solo `250 → 3500` para un evaluador no le da descuento, lo deja en la tarifa global.
- Un fallo de base al leer los tramos **no** cae en silencio a la tarifa global, que es más cara: solo se tolera que la tabla no exista todavía (`42P01`). En `/checkout` eso revienta con 500 antes que cobrar mal; en `/config` y `/pending` se **degrada** (`enabled: false` + `pricingUnavailable: true`), porque la lista de pendientes sirve para seguimiento operativo aunque no se sepa el precio, y dejar al evaluador sin ella le rompe el día por algo ajeno al cobro.
- Una tarifa descartada deja rastro en los logs, una vez por alcance y problema (no en cada request); si se arregla y reincide, vuelve a avisar.

> ⚠️ **Cada umbral es un salto, y es deliberado.** Como el precio aplica a toda la orden, pagar 50 pruebas ($225.000) cuesta **menos** que pagar 49 ($245.000); lo mismo en 100 y en 250. La UI avisa cuando faltan pocas para el siguiente tramo ("agrega N y pagas $X menos"): un descuento que solo encuentra quien tropieza con él deja a dos evaluadores con la misma cantidad pagando distinto. El umbral se cuenta **por orden de checkout**, no acumulado.

> ⚠️ **Todavía no hay UI para cargar tramos.** Se hace con el script o por SQL. Si se agrega una pantalla, las escrituras tienen que ser solo de super-admin: un evaluador que pueda editar su propio tramo se auto-descuenta.

La orden guarda en `payments.unit_price_in_cents` el precio que efectivamente se aplicó, así que el histórico queda auditable aunque la tarifa cambie después.

### Qué se bloquea sin pago (con `BRAND_REQUIRE_PAID_EVALUATION` activo)
- **Informe individual** (`POST /reports/individual`): `403 payment_required` si la prueba no tiene `paid_at` y la evaluación no está `paid`.
- **Informe organizacional** (`POST /reports/organizational`): `403` mientras exista alguna prueba **con resultados** sin pagar. Las pruebas sin resultados no cuentan: no aportan nada al informe.
- **Exportación de la pantalla de Resultados** (`/evaluator/results`): candado por fila vía `evaluationPaid` ("pagada por prueba **o** evaluación liberada por el admin"). Este archivo sí trae el deliverable pagado — nivel de riesgo general y si hay resultados calculados — así que sigue bloqueado por prueba. El botón "Exportar Excel" existió por mucho tiempo con el `onClick` vacío (un TODO), así que no exportaba nada y se leía como "el botón no sirve"; al implementarlo había que traer `evaluationPaid` también en `GET /api/participants/evaluation/:id`, o esa pantalla quedaba como la puerta de atrás del cobro.
- **El Excel de Resultados trae el nivel por cuestionario y por dimensión** (pedido Shaddai, 2026-12-17: la psicóloga necesita ubicar a quién intervenir). Hoja "Resultados": columnas Riesgo intralaboral / extralaboral / estrés (antes una sola "Nivel de riesgo general", que era solo el intralaboral). Hoja "Detalle por dimensión": cada dominio y dimensión intra, cada dimensión extra, totales y estrés, solo columnas con algún dato. Sale de `GET /api/participants/evaluation/:id?detail=1` (`riskDetail` por fila + `riskDetailColumns`; sin `detail=1` solo `riskTotals`, para no engordar la lista) y `utils/risk-export.js`. Mismo candado de pago de siempre. Desde el 2026-12-18 cada nivel va acompañado de su **puntaje transformado** (0-100, el que se compara con el baremo; como número para que Excel ordene): columnas "Puntaje X" en la hoja 1 y "<dimensión> (puntaje)" / "(nivel)" en la hoja 2 (`riskTotalScores` siempre, `riskScores` con `detail=1`).
- **Ese endpoint pagina de a 1000 y Resultados, el selector del informe individual (`reports.tsx`) y el dashboard de resultados pedían solo la primera página**: en Alliance (1309 personas) 309 no aparecían en ninguna de las tres pantallas. Ahora las tres usan `frontend/lib/evaluationParticipants.ts` (`fetchAllEvaluationParticipants`, pide las páginas en paralelo; el orden `created_at, id` es estable).
- **Exportación CSV de `/evaluator/participants`** — SIN candado de pago, a propósito. Ese archivo solo trae avance (estado, % completado, fechas de inicio/fin) y datos demográficos; **no** trae nivel de riesgo ni resultados. Reportado el 2026-10-27: el evaluador necesita hacer seguimiento operativo de quién ha respondido **antes** de pagar — exigir el pago para ver quién falta por completar invertía el orden (primero se completa la campaña, después se paga lo completado). Hasta esa fecha filtraba por `evaluationPaid` igual que el export de Resultados; se quitó ese filtro en `handleExportXls` de `participants.tsx`. La insignia ámbar "Sin pagar" en la tabla (nota de arriba) sigue señalando qué pruebas completadas tienen el informe bloqueado — el candado real sigue en el informe y en la exportación de Resultados, no aquí.
- Responder la batería **nunca** se bloquea: el participante no es quien paga, y la campaña no puede depender de que el evaluador pague antes.
- Super-admin y las instancias con `BRAND_REQUIRE_PAID_EVALUATION=false` (licenciatarios) pasan siempre; en esas el menú "Pagos" ni se muestra (`paymentsEnabled` en el dashboard). Tampoco la insignia de pago de cada evaluación en `/evaluator/evaluations` (`paymentsEnabled` en la lista de `GET /api/evaluations`): hasta el 2026-12-18 mostraba "N por pagar" en Shaddai, y la psicóloga creyó que el Excel estaba bloqueado.

### Flujo
1. `/evaluator/payments` lista las pruebas sin pagar agrupadas por evaluación. Por defecto quedan marcadas las **completadas** (son las que bloquean) con filtro "Solo completadas"; se pueden agregar las demás para pagar por adelantado.
2. `POST /checkout` valida que **todas** las pruebas sean del usuario y sigan sin pagar (si alguna no, `409 ITEMS_NOT_PAYABLE` y se recarga la lista: cobrar de menos en silencio dejaría al evaluador creyendo que pagó algo que sigue bloqueado). Crea la orden `payments` con referencia `BRS-<userId>-<ts36>-<hex>` **antes** de redirigir: el webhook la busca por esa referencia.
3. Redirige al Web Checkout (`https://checkout.wompi.co/p/`) con `amount-in-cents`, `reference`, `signature:integrity` = SHA256(`ref+monto+moneda+WOMPI_INTEGRITY_SECRET`) y `redirect-url` = `<BRS_PUBLIC_URL>/evaluator/payments/result/`. Sin la firma cualquiera editaría el monto en la URL.
4. Dos caminos confirman, y ambos terminan en `applyTransaction()` (idempotente):
   - **Webhook** `POST /api/payments/wompi/events`: verifica el checksum (SHA256 de los `signature.properties` + `timestamp` + `WOMPI_EVENTS_SECRET`, comparación en tiempo constante). Firma inválida → `401` (Wompi **no** reintenta); error de DB → `500` (Wompi reintenta a los 30 min, 3 h y 24 h).
   - **Verificación post-redirect**: Wompi vuelve con `?id=<transacción>`; `POST /verify` consulta esa transacción **directamente a Wompi** (`GET /v1/transactions/:id`) y la aplica. Nunca se confía en lo que trae el navegador. Es la red cuando el webhook aún no llegó o no está configurado. La página reintenta 6 veces cada 5 s (PSE tarda) y deja un botón manual.
5. `APPROVED` con monto y moneda iguales a la orden → `paid_at` + `payment_id` en cada prueba de `payment_items`. Si el monto **no** cuadra, la orden queda en `error` con el payload guardado y **no** libera: es el caso de un checkout manipulado que Wompi igual cobró.
6. Una orden `approved` no retrocede (los eventos pueden llegar fuera de orden). Una orden `pending` abandonada se queda así; la misma prueba puede aparecer en varias órdenes pendientes y se libera con la primera que se apruebe.

### El Web Checkout rechaza un `redirect-url` a localhost

Probar el checkout desde `localhost` **no funciona**, y el modo de falla no dice por qué: el navegador aterriza en un **403 de CloudFront** ("Request blocked") antes de llegar a la aplicación de Wompi.

No es la firma, ni la llave, ni el monto, ni la IP de salida. Es una regla anti-SSRF del WAF que se dispara por el **contenido del parámetro `redirect-url`**:

| `redirect-url` | Respuesta |
|---|---|
| (ausente) | 200 |
| `https://bateriariesgopsicosocial.com/...` | 200 |
| `http://localhost:3000/...` | **403** |
| `https://localhost:3000/...` | **403** |
| `http://127.0.0.1:3000/...` | **403** |

Se comprueba con `curl` a la URL del checkout, sin navegador. La misma IP y la misma llave dan 200 quitando ese parámetro, así que descarta VPN y entorno.

Para probar el flujo completo en local hace falta una **URL pública** (un túnel tipo cloudflared/ngrok) en `BRS_PUBLIC_URL`. Sin túnel se puede validar igual el ciclo: pagar con el `redirect-url` de producción y aplicar la transacción a mano con `POST /api/payments/verify` pasándole el `id` que Wompi deja en la URL de retorno.

### Sandbox vs producción
Lo decide el **prefijo de la llave pública**: `pub_test_` → `https://sandbox.wompi.co/v1`, `pub_prod_` → `https://production.wompi.co/v1`. No hay una env var aparte para el ambiente: con dos variables la app podría firmar con el secreto de un ambiente y cobrar en el otro. La UI muestra una insignia morada "sandbox" cuando aplica.

### Configuración en el dashboard de Wompi
- **URL de eventos**: `https://<dominio>/api/payments/wompi/events`.
- Copiar de allí `WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET` (firma de integridad) y `WOMPI_EVENTS_SECRET` (secreto de eventos). La llave privada **no** hace falta: el checkout y la consulta de transacciones no la usan.
- Sin `WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET` o precio, `GET /config` devuelve `enabled: false`, la página lo explica y `POST /checkout` responde `503` (fail-closed).

### Env vars
`WOMPI_PUBLIC_KEY`, `WOMPI_INTEGRITY_SECRET`, `WOMPI_EVENTS_SECRET`, `BRS_TEST_PRICE_COP` (entero en pesos), `BRS_TEST_PRICE_BULK_COP` (precio por volumen, opcional), `BRS_TEST_BULK_MIN_QTY` (umbral, default 250), `BRS_PRESENTATION_PRICE_COP` (presentación de PowerPoint, default 45000), `BRS_PUBLIC_URL` (base del `redirect-url`; fallback `FRONTEND_URL` y luego el host del request).

### Archivos
- `backend/migrations/20260903000001_add_wompi_payments.js`
- `backend/services/wompi.js` — firmas, consulta a Wompi, `applyTransaction()`
- `backend/routes/payments.js` — rutas + webhook
- `backend/routes/reports.js`, `participants.js`, `evaluations.js` — guardas y campos `paidAt` / `paidParticipants` / `unpaidCompletedParticipants`
- `backend/tests/wompi.test.js` — firma de integridad (ejemplo oficial de la doc) y checksum de eventos
- `frontend/pages/evaluator/payments.tsx`, `payments/result.tsx`, `components/PaymentShared.tsx`
- `frontend/pages/evaluator/dashboard.tsx` (opción G "Pagos" con "N por pagar"), `evaluations.tsx` (insignia por evaluación), `participants.tsx` (insignia "Sin pagar" en completadas)

## TIEMPO QUE TARDÓ CADA PERSONA EN LA BATERÍA (Excel de Participantes)

Pedido de Manuela Beltrán (2026-12-14). El Excel de `/evaluator/participants` agrega: hora en que **autorizó** participar, **tiempo total** (de autorizar a completar la batería, en minutos), **tiempo respondiendo** (suma, por cuestionario oficial, de su primer guardado a su cierre) y los minutos de ficha, intralaboral, extralaboral y estrés. Lo calcula `calcularTiempos()` en `backend/utils/battery-timing.js` y viaja en `GET /api/participants` como `tiempos`.

- **Las dos medidas dicen cosas distintas.** El total incluye pausas: en VATCO 145 de 437 personas tardaron más de un día entre autorizar y terminar. El tiempo respondiendo es el útil (mediana VATCO 22 min, Manuela Beltrán 18 min). Aun así suma la pausa de quien deja un cuestionario a medias y lo retoma.
- **No se mide** (casillas vacías) lo cargado por foto o Excel: no pasa por el consentimiento y cada cuestionario se guarda de golpe. Señales: sin `consent_accepted_at`, o algún cuestionario cerrado en menos de 10 s. COPE, ICL y SOFI no suman.
- De paso, las fechas del Excel salen en **hora local** del evaluador; antes salían en UTC (5 horas corridas).

## ENVÍO MASIVO DE WHATSAPP: NORMALIZACIÓN DE CELULAR Y REINTENTOS DE RED

`normalizarCelular()` en `backend/services/whatsapp-sender.js` convierte el campo libre `demographic_data.phone` (viene de Excels de cliente, con formatos variados) a E.164 colombiano antes de pedirle a Twilio que mande la plantilla.

**El campo a veces trae DOS números** (la persona dio su celular y el de un familiar, o quedó un número viejo sin borrar). La función toma el primero que sea un móvil colombiano válido. El separador entre los dos números **no es solo `/`**: en los Excel reales aparecen guion (`-`), guion largo (`–`, de copiar/pegar desde Word) y hasta basura de OCR en medio. Antes solo se reconocía `/`; con cualquier otro separador se perdía al limpiar no-dígitos, los dos números quedaban pegados en una cadena de 20 dígitos que nunca calzaba, y se reportaba **"Celular inválido"** aunque el primer número estuviera perfectamente bien.

Reportado el 2026-10-16 (VATCO GROUP, instancia Shaddai): de 500 invitaciones intentadas, 44 salieron "con error" — la mayoría eran estos falsos positivos. Ahora `normalizarCelular()` prueba primero el string completo (formatos de un solo número, con espacios o prefijo de país), y si eso falla, separa por **cualquier carácter que no sea dígito** y prueba cada pedazo hasta encontrar uno válido.

### Un enlace vencido ya no bloquea el envío: se renueva

Reportado el 2026-11-25 (Alliance Risk, eval "BRS 2026", shaddai): "no me deja enviar links a pesar de que actualizo la fecha". 1.034 de 1.160 enlaces estaban vencidos (el enlace vence a los 90 días de asignado; la fecha de cierre de la evaluación es otra cosa y no lo alarga). `POST /send-whatsapp` rechazaba cada uno con "El link ya vencio, regeneralo antes de enviar", pero **en la UI no existe forma de regenerarlo**, y con 100% de fallos el envío masivo se detenía solo.

Ahora el envío le corre la fecha 90 días (mismo token, igual que la puerta `/acceso`) y manda la invitación: enviarla es la decisión explícita del evaluador. `POST /:id/generate-token` hace lo mismo (antes devolvía el token vencido y se copiaba un enlace muerto).

De paso: el envío resolvía la fila solo por `participantId` e ignoraba el `evaluationId` que manda el frontend. Con una persona en dos evaluaciones podía salir el enlace de la otra. Ahora la clave es (participante, evaluación).

### Un fallo de red en un lote detenía TODO el envío restante
`enviarWhatsAppMasivo()` en `frontend/pages/evaluator/participants.tsx` manda las invitaciones en lotes y se detiene si un lote sale mal — a propósito: si WhatsApp empieza a rechazar al remitente, insistir solo empeora su reputación. Pero esa misma regla se aplicaba también a un `fetch()` que ni siquiera llegó a tener respuesta (`catch`, p. ej. "Failed to fetch" por un hipo de wifi) — una caída de red de 2 segundos en CUALQUIER lote frenaba en seco a todos los que quedaban detrás, sin relación alguna con el lote fallido. Caso real: lote 20 de 20 de VATCO, "Failed to fetch", 44 personas se quedaron sin invitación por un problema de conexión del evaluador, no de WhatsApp.

Ahora el `catch` (fallo de red, no respuesta del servidor) reintenta el **mismo lote** hasta 2 veces más con una pausa creciente antes de darse por vencido. Un `!res.ok` (el servidor respondió que no) o una respuesta con `fatal`/`tasaFallo` (WhatsApp de verdad está bloqueando) **no se reintentan** — esas son señales reales, no un hipo de conexión, y siguen deteniendo el envío igual que antes.

> ⚠️ El backend no tiene protección contra duplicados: si el servidor SÍ alcanzó a procesar un lote pero la respuesta no llegó al navegador, un reintento manda ese lote otra vez y algunas personas podrían recibir la invitación dos veces. Es un riesgo menor (mismo enlace, sin daño) frente al problema que resuelve — antes esas personas no recibían nada.

### Archivos
- `backend/services/whatsapp-sender.js` — `normalizarCelular()`
- `backend/routes/participants.js` — `POST /send-whatsapp` (renovación de enlace vencido, clave participante+evaluación)
- `backend/tests/send-whatsapp-enlace-vencido.test.js`
- `backend/tests/whatsapp-sender.test.js` — los números reales de VATCO que fallaban
- `frontend/pages/evaluator/participants.tsx` — `enviarWhatsAppMasivo()`, reintentos de red por lote

### Línea 315 por Meta (interruptor `WHATSAPP_PROVIDER_315`)

La instancia `brs-shaddai` manda las invitaciones por la línea 315 de BSL (`TWILIO_WHATSAPP_FROM=whatsapp:+573153369631`). Cuando ese número salga de Twilio, `WHATSAPP_PROVIDER_315=meta` hace que `enviarInvitacion()` mande por la API de Meta (`backend/services/whatsapp-meta.js`) en vez de Twilio. **Por defecto es `twilio`**: sin la variable, todo igual que antes. Solo aplica si el remitente es la 315; la instancia `brs` (u otro número) sigue por Twilio aunque la variable diga `meta`. Volver atrás = `WHATSAPP_PROVIDER_315=twilio` en DO.

- Variables: `META_WA_ACCESS_TOKEN`, `META_WA_LINEA_315_PHONE_ID`, `META_WA_API_VERSION` (opcional, `v21.0`). Las `TWILIO_*` se dejan puestas: `isConfigured()` las sigue pidiendo y `TWILIO_TEMPLATE_BRS_INVITACION` es la llave del mapa.
- Mapa fijo SID de Twilio → plantilla de Meta en `PLANTILLAS_META` (hoy solo `HXb368f…` → `shaddai_saludo_hxb368f…`). Un SID nuevo hay que agregarlo ahí o el envío falla con `META_PLANTILLA_SIN_MAPEO`.
- Sin respaldo por Twilio: si falta una credencial o variable, la invitación falla con el motivo en `error`.
- Los códigos de bloqueo de Meta (131031, 368, 131048) frenan el envío masivo igual que los de Twilio (`ERRORES_FATALES`).
- Pruebas: `backend/tests/whatsapp-meta.test.js`.

## CO-MARCA POR EMPRESA (logo en la pantalla del participante)

`companies.logo_url` guarda el logo de la empresa, que se muestra **junto** al de la plataforma en el header del participante. NULL = solo la plataforma (comportamiento de siempre).

**Es distinto de `config/brand.ts`.** Esa marca es de la INSTANCIA y se hornea en build (`NEXT_PUBLIC_BRAND`), así que no sirve aquí: dentro de una misma instancia cada empresa necesita su propio logo. Por eso va en la base y no en una env var.

- Se guarda una **ruta o URL**, no la imagen. Los assets propios viven en `frontend/public/brand/<marca>/`.
- El backend lo devuelve en `GET /api/participant-access/validate/:token` como `company: { name, logoUrl }`.
- Lo pinta `ParticipantLayout` en `participant/evaluation/[token].tsx`, con un separador y `rounded` — el archivo de REGIS trae su propio fondo sólido y sin esquinas se ve como una calcomanía pegada al header.
- El `alt` va **vacío a propósito**: el logotipo trae su propia razón social, que no tiene por qué coincidir con `companies.name` (en el caso de Manuela Beltrán el logo es de la consultora que aplica la medición, no de la empresa evaluada). Un alt armado con el nombre de la base leería mal.
- **No aparece en la barra del cuestionario a pantalla completa** ni en `/acceso`: en la primera no hay logo de nadie (es back + nombre + progreso) y en la segunda todavía no se sabe de qué empresa es la persona.

> ⚠️ **Todavía no hay UI para asignarlo.** Se setea por SQL: `UPDATE companies SET logo_url = '/brand/<marca>/logo.jpeg' WHERE nit = '<nit>'`. Usar el **NIT** y no el id: el mismo id es otra empresa distinta en cada instancia.

Hoy configurado: `Universidad Manuela Beltran` (NIT 860.517.647-5) → `/brand/regis/logo.jpeg`.

## LOGO DE LA EMPRESA EVALUADORA EN EL PDF (opcional)

`users.logo_image` guarda el logo de la **consultora que firma el informe** y se imprime en la portada del informe individual y del organizacional. Sin logo cargado la portada queda exactamente como estaba: es opcional, no hay default.

**No confundir con las otras dos marcas del sistema**, que son cosas distintas:
- `config/brand.ts` — marca de la INSTANCIA, horneada en build (`NEXT_PUBLIC_BRAND`). Sirve para un licenciatario con su propia app, no para los muchos evaluadores de una instancia compartida.
- `companies.logo_url` — logo de la empresa **evaluada**, en la pantalla del participante (sección anterior).
- `users.logo_image` — logo de la empresa **evaluadora**. Va en `users` porque es del mismo registro que ya aporta el nombre, el título profesional y la firma que cierran el informe.

**Se guarda como data URL en TEXT, igual que `signature_image`.** El disco de App Platform es efímero: un archivo subido a `/uploads` desaparecería en el siguiente deploy. Tope de 700.000 caracteres (~500 KB) validado en el backend, y el navegador ya lo reescala a 400×200 px antes de subirlo.

Se convierte a **PNG** al reescalar, no a JPEG: los logos suelen traer fondo transparente y en JPEG ese fondo sale negro sobre la portada blanca.

En la portada se encaja en una caja fija de 170×70 pt y se centra a mano (`doc.image` no entiende `align: 'center'` con `fit`), así que un logo apaisado y uno cuadrado ocupan un alto parecido y la portada no se descuadra según lo que suba cada consultora. `doc.image` **no mueve el cursor**: hay que fijar `doc.y` después o el título se imprime encima. Una imagen corrupta se ignora en silencio — el informe sale sin logo en vez de fallar.

### Archivos
- `backend/migrations/20260904000001_add_logo_image_to_users.js`
- `backend/routes/auth.js` — `POST|DELETE /api/auth/profile/logo` + `logo_image` en `GET /profile`
- `backend/routes/reports.js` — `drawEvaluatorLogo()` y las dos portadas
- `frontend/pages/evaluator/profile.tsx` — tarjeta de carga con vista previa

## IMPORTACIÓN POR FOTO: AVISO ANTES DE PISAR LO YA CARGADO

Subir dos veces el mismo cuadernillo **no duplica** a la persona: el commit la resuelve por documento (`cc_<cédula>@temp.com` dentro de la empresa) y reusa su `participant_evaluation`. Lo que hace es **reemplazar**: para intralaboral, extralaboral y estrés el guardado borra e inserta, y recalcula resultados. Solo la ficha se fusiona campo a campo (`fusionarFicha`).

Eso hacía silencioso el peor caso: si el segundo escaneo salió peor que el primero —una página mal leída, una foto movida— pisaba datos buenos sin dejar rastro. Y con cientos de cuadernillos en papel el evaluador no tenía forma de saber cuáles ya había procesado.

`GET /api/photo-import/:evaluationId/existing-summary?documentNumber=…` (o `?participantId=…`) responde quién es esa persona y qué cuestionarios ya tiene, con número de respuestas y fecha. `PhotoImportModal` lo consulta en el paso de previsualización —cuando el OCR ya leyó el documento, y otra vez si el evaluador lo corrige— y pinta el aviso; si lo detectado choca con lo guardado, el botón pasa a **"Reemplazar lo ya cargado"** en naranja. El aviso **no bloquea**: si la consulta falla, la importación sigue disponible.

> El documento lo lee el OCR de un manuscrito. Un dígito mal leído crea **otra** persona, porque el correo sintético es la identidad. Por eso el campo del documento es editable en el preview y la consulta se repite al cambiarlo.

### Subir la otra forma intralaboral retira la anterior

Reportado el 2026-11-21 (Freightwise, eval 545): "en el intralaboral me sale una persona de más, tienen que salir 80". Había 80 personas y **81 resultados intralaborales** (19 A + 62 B). Juan Pablo Ayala Rojas se escaneó primero como Forma B (74 ítems) y 26 minutos después como Forma A (123): la segunda subida cambiaba `demo.formType` a A, pero **no tocaba** el `intralaboral_b` ya guardado. Como `aggregateResultsByForm()` deduce la forma de lo que hay en `results`, la persona contaba en las dos formas.

El filtro `completed_at IS NOT NULL` del cálculo (caso "forma fantasma" de sept-2026, que era un borrador del flujo por token) **no lo ataja**: la importación por foto marca cada cuestionario como terminado al guardarlo, aunque traiga 74 de 97.

Ahora `retirarOtraFormaIntralaboral()` (`photo-import.js`) borra respuestas y resultados de la otra forma al guardar un intralaboral, en `/commit` (también lo usa la entrada manual) y en `/commit-multi`. **La subida más reciente manda**, igual que ya mandaba sobre `formType`. Como eso borra datos, el aviso de `PhotoImportModal` pasa a naranja y lo dice: "Ya tiene cargado el Intra B… si confirmas, se borra". Antes decía "no chocan, se suman".

Al cambiar de forma, además, `recalcularPorGrupoOcupacional()` recalcula el extralaboral y el estrés ya guardados: se califican con baremos distintos para jefes (A) y auxiliares (B), y sin esto quedaban con el de la forma anterior.

**Sin cubrir todavía:** `POST /api/responses` (carga manual heredada) y el flujo por token no retiran la otra forma; si alguien llega a B por uno y a A por otro, se sigue contando doble.

Mismo caso encontrado de paso: Jairo Rojas (distribuiora de pollos, eval 534), A y luego B.

#### Archivos
- `backend/routes/photo-import.js` — `retirarOtraFormaIntralaboral()`, `recalcularPorGrupoOcupacional()`
- `frontend/components/PhotoImportModal.tsx` — `otraFormaARetirar` / `hayReemplazo`
- `backend/tests/photo-import-otra-forma.test.js`

### Sesgo de lectura: la columna "Nunca" (extremo derecho) se jala hacia el centro de la escala

Reportado el 2026-11-04 por dos evaluadoras distintas (Shaddai), con cuadernillos distintos: varias preguntas marcadas "Nunca" en el papel salían con "confianza media" en el preview, leídas como "Casi nunca" o incluso "Algunas veces" — nunca al revés (nunca se vio un "Nunca" real leído como "Siempre").

**Verificado contra el cuadernillo real, pregunta por pregunta.** En un caso (Alliance Risk) las 6 preguntas que el import marcó "confianza media" para el cuestionario intralaboral (ítems 3, 26, 28, 34, 35, 40) estaban **las 6** marcadas "Nunca" en el papel — 5 se leyeron como "Casi nunca" (una columna hacia el centro) y 1 como "Algunas veces" (tres columnas hacia el centro). Mismo patrón, misma dirección, en los 6 casos: nunca es ruido aleatorio, es un sesgo sistemático del modelo de visión con la última columna de la tabla.

**No es un problema de nitidez de la tinta.** Reintentado el mismo día con el primer fix ya desplegado: el mismo cuadernillo, las mismas preguntas, el mismo resultado equivocado. Con zoom al máximo en las marcas de las preguntas 26-28, son una X oscura y limpia, enteramente dentro de la columna "Nunca", sin tocar la columna vecina — no hay ambigüedad visual real que justifique la confusión. Es decir, el modelo no está midiendo mal un trazo borroso: está **perdiendo la cuenta de cuál es la quinta y última columna** cuando la marca queda lejos del texto de la pregunta. De paso, estas marcas tienen un estilo cursivo con un lazo/bucle en un trazo (no una X recta simple), lo que puede sumar ruido a la interpretación.

**Dos iteraciones de prompt no bastaron.** Se reintentó el mismo día con cada ajuste ya desplegado — el mismo cuadernillo, las mismas 6 preguntas, el mismo resultado equivocado las dos veces. Confirma que no era un problema de redacción de instrucciones: era el **modelo**. `OCR_MODEL` apuntaba a `claude-sonnet-4-6`, una generación atrás de la familia Claude 5 disponible.

**Fix real: subir el modelo a `claude-sonnet-5-5`.** Probado directo contra el cuadernillo real (sin pasar por el preview, llamando `extractAnswersFromSheet()` a mano): las 7 preguntas que antes fallaban (3, 26, 28, 34, 35, 37, 40) salieron **las 7 correctas, con confianza alta** — no solo acertó, dejó de dudar. El propio warning del modelo lo describe explícitamente: "Las marcas son en su mayoría cursivas o con lazo, pero quedan claramente dentro de la columna Siempre o de la columna Nunca" — la instrucción sobre el estilo cursivo de las marcas (de la segunda iteración de prompt) sí le sirvió a este modelo, aunque al 4.6 no le alcanzara.

**De paso, un gotcha de API necesario para que el cambio de modelo funcionara:** los modelos de la familia Claude 5 no soportan `tool_choice: { type: 'tool', name }` (forzar una herramienta específica) — la API devuelve `400 "tool_choice: type \"tool\" ... are not supported for this model"`. Hubo que cambiar a `tool_choice: { type: 'auto' }`. El system prompt ya le exigía "no escribas prosa fuera de la llamada a la herramienta", así que el modelo la sigue llamando igual; si alguna vez no lo hiciera, el chequeo existente (`if (!toolBlock) throw ...`) lo reporta como error en vez de fallar en silencio.

Las dos instrucciones de prompt agregadas en las iteraciones anteriores (contar las 5 columnas, tolerar marcas con lazo/bucle) se dejaron — no estorban y, como muestra el warning de arriba, sí aportan con el modelo correcto.

Sin backfill: `OCR_MODEL` solo afecta llamadas nuevas al modelo (import por foto), no hay nada pre-calculado que corregir.

#### Archivos
- `backend/utils/answer-sheet-ocr.js` — `ocrModel()`, `callModel()` (`tool_choice`), `buildSystemPrompt()`

### El análisis corre en segundo plano: Cloudflare corta a los 100 s

Reportado el 2026-11-04, el mismo día del cambio a `claude-sonnet-5-5`: el cuadernillo completo de Alliance Risk (PDF de 14 páginas, 14,7 MB, modo "toda la batería") empezó a salir con **"Error de conexión al analizar archivo"**. El modelo nuevo lee mejor pero es más lento, y la batería completa (pase de índice + un pase por cuestionario + reintentos) pasó de 100 s. App Platform tiene **Cloudflare delante**, que corta toda petición a los 100 s con un `524` en HTML; el modal hacía `response.json()` sobre ese HTML, explotaba y caía en el `catch` de "Error de conexión". No era la red del evaluador.

Ahora `POST /api/photo-import/:evaluationId/preview` valida, arranca el OCR y responde `202 {jobId}` de inmediato; `GET /:evaluationId/preview/:jobId` devuelve `running` / `done` (con el mismo resultado de antes) / `error`. `PhotoImportModal` pregunta cada 4 s el primer minuto y luego cada 8 s, hasta 15 min.
- Los análisis viven **en memoria** (`previewJobs`): sirve porque cada instancia es un solo contenedor. Un reinicio o deploy a mitad deja el análisis en `404` → el modal pide volver a analizar. **Si alguna instancia se escala a más de un contenedor, esto se rompe** (la consulta caería en otro contenedor).
- El resultado trae respuestas de salud y datos personales: se borra **un minuto después de entregarlo** (el minuto es para que una respuesta perdida no obligue a repetir un OCR pagado); lo que nadie recoge se borra a los 30 min.
- La consulta de avance cuenta contra el límite global de `/api/` (500 cada 15 min por IP): por eso el intervalo crece y un `429` se reintenta en vez de cancelar.
- Cerrar el modal corta la espera (`mountedRef`), pero **no** cancela el OCR en el servidor (tampoco lo hacía antes).

Cualquier otra ruta que pueda pasar de 100 s necesita el mismo patrón: con Cloudflare delante, esperar la respuesta en la misma petición no es opción.

## VOCABULARIO DE LA FICHA: UNA SOLA LISTA POR CAMPO

Las opciones de cada campo de la ficha salen de `bateria_riesgo_psicosocial_preguntas.json` (`ficha_datos_generales`). **Ese JSON es la fuente; `frontend/components/fichaFields.ts` lo copia carácter por carácter** — es la lista que ve el evaluador en la entrada manual y en la importación por foto.

Cuando las dos listas se separan, el dato no se pierde pero **se vuelve invisible**: un `<select>` de React con un valor que no coincide con ninguna `<option>` se pinta vacío. Pasó con el nivel de estudios — la ficha del participante guardaba `Posgrado completo` y `Técnico / tecnológico completo`, la entrada manual ofrecía `Post-grado completo` y `Técnico/tecnológico completo`, y en la Universidad Manuela Beltrán **200 de 219 fichas se veían sin escolaridad estando bien guardadas**.

`matchFichaOption(options, value)` compara sin acentos, sin mayúsculas, con `post-grado ≡ posgrado` y con los espacios alrededor de `/` normalizados. Es **solo para comparar**: lo que se guarda y se muestra es el literal oficial. Devuelve `null` cuando el valor no es ninguna opción, y ese null es información — significa "esto no lo eligió nadie de esta lista".

Un valor fuera de lista **se sigue mostrando** en `FichaDatosForm`, como opción propia y con el campo en ámbar. Esconderlo se lee como "se perdió el dato" cuando en realidad está guardado.

### La gráfica del informe agrupa por significado, no por ortografía
`groupEducation()` en `report-data-aggregator.js` normaliza antes de comparar (minúsculas, sin tildes, sin signos) y reconoce `posgrado ≡ postgrado ≡ post-grado`, `universitario → Pregrado`, y las abreviaturas de los Excel de cliente (`PRI COMPLETA`, `BACHILLERATO INCOMPLE`). Antes comparaba el literal crudo: cada forma de escribir el mismo nivel se convertía en **una barra propia** en la gráfica "Distribución por Nivel de Estudio" del informe organizacional. En Trilliant el informe separaba `Posgrado=11` de `Post-grado completo=7` y `Post-grado incompleto=1`, y la empresa preguntó por la diferencia. En toda la base eran **617 fichas de 2.219 (28%) repartidas en 55 evaluaciones**; tras el arreglo quedan 20, todas por el mismo valor.

**`Bachiller` sigue sin agruparse a propósito.** Son 334 fichas y vienen del default viejo del formulario de participantes, no de una respuesta: meterlas en `Secundaria` afirmaría una escolaridad que esas personas nunca dieron. La barra suelta es la señal de que ese dato hay que limpiarlo. Hay evaluaciones donde el **100%** de las fichas dice `Bachiller` (Clínica San Lucas 22/22, Auditorías Triple A 14/14) — ahí nadie contestó nunca.

El informe agrega al generarse, así que el arreglo vale para los informes ya entregados: basta volver a descargarlos. No hay que migrar datos.

**El mismo bug existía, sin ninguna normalización, en estado civil y tipo de vivienda.** `groupEducation()` al menos comparaba por palabra clave; `estadoCivil`/`tipoVivienda` usaban el literal crudo como llave del conteo (`base.estadoCivil[valor]++`), así que CUALQUIER diferencia —mayúsculas, un espacio antes del paréntesis— abría una barra nueva. Reportado el 2026-10-16: la gráfica "Participación por Estado Civil" mostraba `Soltero(a)` y `Soltero (a)` como dos barras. En toda la base eran 18 formas distintas de escribir las 7 categorías oficiales de estado civil (ahora 9, contando los dos valores cruzados de abajo) y 14 de las 3 de tipo de vivienda. `groupMaritalStatus()` y `groupTipoVivienda()`, mismo patrón y mismo `normalizarTexto()` compartido que `groupEducation()`.

**De paso aparecieron dos campos cruzados, sin relación con este bug — no se tocan aquí.** Fundación San Martín (eval 12, 213 fichas) tiene el **tipo de salario** guardado en el campo de estado civil (`"FIJO (DIARIO, QUINCENAL, SEMANAL, MENSUAL)"`); y en varias evaluaciones de Shaddai (Alliance Vigilancia, Millenium, Qvox, Mi Blindajes, Prosperar, Guardacoop, Logyscoop — 1 a 3 fichas cada una) aparece el **estrato** (`"2"`, `"3"`…) en el campo de tipo de vivienda. Ambos se muestran tal cual en la gráfica a propósito, como `Bachiller` arriba: es la señal de que ese dato hay que revisarlo, no algo que la agrupación deba esconder. El de San Martín se ve concentrado en una sola importación; el de Shaddai está disperso en evaluaciones y empresas distintas — **confirmado el 2026-10-28**: sí era una ambigüedad en `detectFichaScheme()` (ver sección "Esquema de ficha mal detectado" más abajo), no un error de carga.

### Esquema de ficha mal detectado: un cargo con "asistente" en los dos lados del heurístico

Reportado el 2026-10-28 por una evaluadora (FUNDACIÓN CORPORACIÓN PROSPERAR, instancia Shaddai): la empresa tenía 4 participantes, los 4 completados (100%), pero "Participación por Estado Civil", "Antigüedad en la empresa" y el gráfico por ciudad de trabajo solo contaban 3.

**Causa.** `detectFichaScheme()` (`report-data-aggregator.js`) distingue el esquema 'photo' (OCR/manual, 18 preguntas) del 'official' (token web, 19 preguntas) mirando si el cargo cae en Q14 (photo) o Q13 (official) — vía un regex de categorías (`jefatura|profesional|auxiliar|operario|tecnic|asistent|ayudant`). Para una persona cuyo cargo real era `"asistente presidencia"` (Q13, texto libre) Y cuya categoría oficial era `"Auxiliar, asistente administrativo, asistente técnico"` (Q14), **las dos** contienen "asistente" — el heurístico queda en empate y caía al default `'official'`, para una ficha que físicamente era `'photo'` (18 claves, sin clave `19`). Con el esquema equivocado el mapeo de TODA la ficha corre una posición: estado civil cae en `Q19` (no existe → desaparece), tipo de vivienda termina leyendo el estrato real (`Q8`), ciudad de trabajo lee lo que en realidad es tipo de vivienda, antigüedad lee la ciudad de trabajo (texto, no un número → no agrupa en ningún rango) y cargo lee la antigüedad. Una sola persona corrida así basta para que varias gráficas del informe le resten un participante al total real.

**El fix no es "arreglar ese cargo"** — cualquier evaluación futura con un cargo que contenga "asistente"/"técnico"/"auxiliar" (palabras comunes en títulos reales) puede repetir el empate. `detectFichaScheme()` ahora prioriza señales determinísticas antes del heurístico de texto:
1. `Q1` como serial de Excel sin separadores (`"46134"`) — el regex anterior solo reconocía fechas con `/` o `-`; el flujo foto a veces guarda el serial crudo.
2. Presencia de `Q19` con valor → solo existe en `'official'` (el flujo foto nunca llega a esa pregunta), así que es prueba suficiente por sí sola.
3. El heurístico de cargo (Q13/Q14), como antes.
4. **Nuevo, último recurso**: `Q5` — en `'photo'` es estado civil (vocabulario cerrado: solter/casad/unión libre/separad/divorciad/viud/sacerdote); en `'official'` es "ocupación" (texto libre, muy improbable que contenga esas palabras por azar). Si matchea, es `'photo'`.

No hace falta backfill: `resolveFicha()` se corre al vuelo cada vez que se agrega el informe o el dashboard, no hay nada pre-calculado que corregir — basta con volver a generar el informe de Prosperar (y de cualquier otra evaluación con el mismo patrón) para ver los 4 participantes.

#### Archivos
- `backend/utils/report-data-aggregator.js` — `detectFichaScheme()`
- `backend/utils/ficha-merge.js` — usa el mismo `resolveFicha()`, se beneficia del fix sin cambios propios
- `backend/tests/detect-ficha-scheme.test.js` — reconstrucción de la ficha real de Prosperar

### Departamento/área: texto libre, no se puede agrupar por palabra clave — pero sí se cortaba sin avisar

Reportado el 2026-10-27: "Distribución por Departamento / Área (Top 8)" mostraba solo 15 de 30 participantes reales, y los nombres de área salían cortados (`"Cuerpo voll.."`).

**No es el mismo bug de arriba.** `estadoCivil`/`tipoVivienda`/`education` tienen una lista oficial **cerrada** de opciones (viene del `seleccion_unica` de la ficha), así que agrupar por palabra clave (`groupMaritalStatus()`, etc.) es seguro: cualquier grafía de "Soltero(a)" solo puede significar una cosa. `departamento` es un campo de **escritura libre** — no hay vocabulario oficial contra el cual clasificar — así que un `groupDepartamento()` por palabras clave inventaría equivalencias que nadie confirmó (dos áreas reales podrían compartir una palabra sin ser la misma área). Por eso el fix aquí es distinto, en tres partes:

1. **`accumulateFreeText()`** (`report-data-aggregator.js`) fusiona SOLO variantes literales del mismo valor (mayúsculas/tildes/espacios — "Producción" vs "PRODUCCION"), usando el mismo `normalizarTexto()` compartido pero sin mapear a categorías. Dos nombres genuinamente distintos (`"Cuerpo voluntario de bomberos"` vs `"CUERPO DE BOMBEROS VOLUNTARIO DE TAURAMENA"` — sede general vs. sede municipal) se quedan como barras separadas a propósito.
2. **La gráfica cortaba a las 8 áreas más grandes y el resto desaparecía sin dejar rastro** — con 15+ áreas distintas (normal en una empresa con muchas sedes/cuadrillas), la suma de las barras nunca llegaba al total real y no había forma de notar que faltaban personas. Ahora son horizontal bars (`drawHorizontalBarChart`, igual que Tipo de Contrato) con un bucket **"Otros (N áreas)"** que suma todo lo que no entra en el Top 7, así la suma de las barras siempre es el total real.
3. **Los nombres se veían truncados a 11 caracteres** porque la gráfica vertical (`drawBarChart`) reserva poco espacio para la etiqueta cuando hay ≤8 barras. El bar horizontal da mucho más ancho (`labelWidth: 210`, `maxLabelChars: 45`), y de paso se le quitó el `topN: 6` al párrafo de análisis (`generateDemographicAnalysis`) — ese párrafo ahora lista **todas** las áreas con su nombre completo y conteo, sin cortar, que es donde el evaluador puede ver el nombre íntegro aunque la gráfica solo pinte las 7 más grandes.

El mismo patrón sin blindar sigue en `cargo` (`aggregateExtendedDemographics`, mismo `.trim()` sin fusionar mayúsculas) — no reportado todavía.

### Sedes, antigüedad y población de la ficha (Universidad Manuela Beltrán, 2026-11-12)

Tres errores en el mismo informe organizacional (eval 419, 331 completados de 493):

1. **La ficha contaba gente que no terminó.** Género sumaba 340 y estado civil 334 con 331 evaluados: `fichaResponses` traía la ficha de todo PE de la evaluación, también de quien la llenó y abandonó la batería. Ahora `reports.js` filtra la ficha y el estrés a los `participant_evaluation_id` que tienen filas en `results` — la misma población que `aggResults.population.total`. Que estado civil sume menos (325) es correcto: son personas que no lo respondieron, no un faltante.
2. **"Menos de un año" no contaba en Antigüedad.** La casilla oficial guarda el texto literal `"Si lleva menos de un año marque esta opción"`, sin número; `parseYearsValue()` devolvía `null` y 114 personas desaparecían de la gráfica. Ahora ese texto vale 0,5 años.
3. **Una sección "RESULTADOS: <sede>" por cada forma de escribir Bogotá** (~40 variantes: "Bogota ", "BOGOTÁ, D. C.", "Distrito Capital", "D.C", "Por favor seleccione...bogotá"). `aggregateResultsByArea()` solo capitalizaba la primera letra. `canonicalSede()` reconoce los alias de Bogotá → `Bogotá D.C.`, y el resto lo fusiona solo por formato (mayúsculas, tildes, espacios), conservando la variante con tildes para la etiqueta. Se aplica también a `demographics.ciudadTrabajo` (de ahí sale la ciudad de la portada).

**Cundinamarca NO se fusiona con Bogotá en código**, a propósito: en otra empresa puede ser Soacha o Chía. En Manuela Beltrán sí era la sede de Bogotá (la gente escribió el departamento en el campo de ciudad), igual que "Colombia" — eso se corrige en el dato de esa evaluación, no en la regla general.

#### Archivos
- `backend/routes/reports.js` — filtro de `fichaResponses`/`stressResponses` por población evaluada
- `backend/utils/report-data-aggregator.js` — `canonicalSede()`, `pickSedeLabel()`, `parseYearsValue()`
- `backend/tests/sede-y-antiguedad.test.js` — los valores reales de la eval 419

### Fichas "terminadas" con preguntas sin contestar, y la barra "Sin respuesta"

Reportado el 2026-11-25 (VATCO, shaddai): 437 evaluados, pero estado civil sumaba 422, tipo de contrato 432, y edad/dependientes/antigüedad 436.

**Causa de fondo: el conteo de "ficha terminada" contaba elementos, no preguntas.** La ficha web guarda las preguntas de dos partes (6 y 10 ciudad/departamento; 11 y 14 "lleva más/menos de un año" + años) como **dos elementos con el mismo número**. `isQuestionnaireComplete()` (`utils/questionnaire-totals.js`) comparaba `responses.length >= 19`, así que una ficha con 16 preguntas contestadas pasaba por terminada. Quien salía a mitad de la ficha quedaba con `completed_at` desde el guardado automático, el menú se la mostraba completa y nunca volvía a contestar lo que faltaba (casi siempre 15-19: departamento, contrato, horas, salario, estado civil). Ahora cuenta **preguntas distintas con valor no vacío**. Verificado contra producción: en 60 días el cambio solo afecta fichas (82 en las dos instancias, todas con preguntas que de verdad faltan); ningún intralaboral/extralaboral/estrés cambia.

**De paso: un vacío borraba la otra parte de la pregunta.** `buildResponseMap()` en `report-data-aggregator.js` se quedaba con el último elemento de cada número: `["Si lleva menos de un año", ""]` terminaba en `""` y la antigüedad se perdía. Ahora un valor vacío no pisa uno que ya había. (Sigue ganando el último valor no vacío: en 6/10 eso es el **departamento**, no la ciudad; no se tocó.)

**En el informe**, cada gráfica sociodemográfica agrega una barra gris **"Sin respuesta"** con quienes no tienen ese dato (`conSinRespuesta()` en `reports.js`), así todas suman el número de fichas de la población evaluada. Incluye también respuestas que no se pudieron clasificar (año de nacimiento ilegible, menor de 18, cargo en texto libre, horas sin número). Un evaluado sin ninguna fila de ficha sigue sin aparecer en ninguna gráfica. Solo se agrega al dibujar: el párrafo de análisis ya dice "reportado por X de N" y calcula sus porcentajes sobre quienes respondieron.

**Datos ya guardados: no hay backfill posible.** Las respuestas que faltan no existen; esas fichas siguen marcadas como terminadas y salen en "Sin respuesta".

### Lo pre-llenado no es una respuesta
La ficha del participante llega pre-llenada con lo que cargó el evaluador. Ese dato viene de otro vocabulario (`Bachiller` del default del formulario, `Indefinido` del importador de Excel), así que **una pregunta de opciones solo se pre-llena si el dato importado es una de ellas**; si no, queda en blanco para que la persona la conteste. Antes se pre-llenaba igual: la pantalla no lo mostraba marcado, pero el valor viajaba al guardar y quedaba como si lo hubiera elegido — 39 personas de Manuela Beltrán quedaron con `Bachiller` sin haberlo tocado.

> ⚠️ **Nunca poner un default inventado en `demographic_data`.** `participants.tsx` ponía `educationLevel: 'Bachiller'` sin tener campo de escolaridad en el formulario: 523 participantes quedaron marcados así sin que nadie lo escribiera. Siguen ahí `maritalStatus: 'Soltero(a)'` y `contractType: 'Indefinido'`, también invisibles en el formulario (el primero es `required` en el Joi del backend).

**Tampoco se pre-llenan horas diarias (17) ni tipo de cargo (13)** (2026-11-19). Las horas: el registro guarda `workHoursPerDay: 8` por defecto (formulario e importador de Excel), indistinguible de un dato real; las 18 fichas por enlace de Banninter quedaron con "8 horas". El tipo de cargo se deducía de la forma (A → "Jefatura", B → "Operario"), pero Forma A también es profesional/técnico y Forma B también auxiliar: era una respuesta inventada. Los años en la empresa (11) ya no se pre-llenaban: la pregunta tiene opciones y el `0` no coincide con ninguna.

**Los campos 17 y 18 estaban cruzados** en el pre-llenado: en la ficha oficial la 17 son las horas diarias y la 18 el tipo de salario. Quedó rastro en producción — 7 fichas de Manuela Beltrán tienen `8` guardado como tipo de salario.

## PUERTA GENERAL DE ACCESO (`/acceso`)

Un solo enlace público para toda la instancia: la persona escribe su número de documento y entra a su batería. Evita tener que repartir cientos de enlaces individuales por WhatsApp o correo.

`POST /api/participant-access/lookup` resuelve el documento contra los `participant_evaluations` que esa persona ya tiene. **No crea nada**: si el documento no está en la lista que importó el evaluador, no entra.

### Qué devuelve y qué no
- Devuelve una **lista** de coincidencias, no un solo token: la misma persona puede estar en dos evaluaciones abiertas a la vez (dos empresas, o una repetición anual) y el frontend le pregunta a cuál quiere entrar. Adivinar la metería a contestar la batería equivocada.
- **No devuelve el nombre** de la persona. Con el documento como única llave, devolverlo convertiría la puerta en un directorio de "quién trabaja dónde". El nombre lo ve en la pantalla siguiente, que ya exige el token.
- Distingue `404 NOT_FOUND` (ese documento no está en ninguna lista) de `409 NOT_AVAILABLE` (existe, pero su evaluación no está `active`). Mandan a la persona a resolver cosas distintas.
- Solo considera evaluaciones `active`. Las baterías ya `completed` **sí** siguen siendo alcanzables: el Brief COPE se responde después de terminar (nota 12).

### Tokens vencidos: se renueva la fecha, no el token
Si el `access_token` está vencido, se corre `token_expires_at` 90 días en vez de generar uno nuevo — regenerarlo dejaría en 404 el enlace individual que ya se había enviado. A los PE anteriores a la columna `access_token` se les emite uno en ese momento, o esa persona no podría entrar por ningún medio.

### El límite de intentos es lo único que protege esta puerta
El documento **no es un secreto**: va en cualquier planilla de nómina. Se aceptó ese riesgo a cambio de que nadie quede varado sin su enlace.

Cuentan solo los intentos **fallidos** (`skipSuccessfulRequests`) y, además, un acierto **borra** los fallos acumulados de esa IP (`lookupLimiter.resetKey`). Las dos cosas apuntan a lo mismo: una empresa entera responde desde una sola IP de oficina, así que un contador limpio por IP se llenaría con los errores de tipeo de los primeros y bloquearía a los cientos restantes — justo el modo de falla que este enlace existe para evitar.

> ⚠️ El precio, sin adornos: quien ya conozca **una** cédula válida puede intercalar un acierto para limpiar el contador y seguir barriendo. Frena al curioso, no al decidido. La defensa de fondo sería pedir un segundo dato — el año de nacimiento ya viene en `demographic_data` de toda planilla importada.

### Todo enlace roto desemboca aquí
`/participant/evaluation/` **sin token** ya no cae al `index.html` genérico: redirige (302) a `/acceso`. El index no es una landing en las marcas sin sitio comercial — es el puente al login, que para un participante es un callejón sin salida, y si ese navegador tiene una sesión de evaluador abierta lo deja mirando el **dashboard del evaluador** (pasó en shaddai: el botón de un WhatsApp viejo llevó a un participante a esa pantalla). La pantalla de "token inválido" lleva al mismo lugar, con el texto "Ingresar con mi número de documento".

De paso, el fallback de `server.js` ahora resuelve la ruta **sin el query string**: `/participant/evaluation/<token>?utm=x` servía el index en vez de la batería.

### Archivos
- `backend/routes/participant-access.js` — `POST /lookup` + `lookupLimiter`
- `backend/migrations/20260826000001_add_document_number_index.js` — índice de expresión sobre `demographic_data->>'documentNumber'` (sin él cada ingreso escanea toda la tabla, y con este enlace la empresa entera entra a la vez)
- `frontend/pages/acceso.tsx` — formulario + selector cuando hay más de una evaluación

## BRIEF COPE OPCIONAL POR EVALUACIÓN

El COPE-28 **no hace parte de la batería oficial** del Ministerio (Resolución 2646/2008): es un instrumento adicional que algunos clientes contratan y otros no. Hasta ahora se le ofrecía a todo participante de toda instancia, así que quien no lo había contratado igual veía 28 preguntas extra y su informe podía traer una sección que nadie pidió.

`evaluations.include_coping` (boolean, NOT NULL, **default `true`**) decide si la campaña lo aplica. Se marca/desmarca en el modal de crear o editar evaluación en `/evaluator/evaluations`.

### Por qué el default es `true`
Las evaluaciones que ya existen vienen aplicándolo y sus participantes pueden tener respuestas guardadas. Un default `false` habría hecho desaparecer del informe datos ya recogidos, en silencio y en el momento del deploy.

### Apagarlo no borra nada
Las `responses` y `results` de `coping` que ya estén en la base se quedan ahí: solo dejan de ofrecerse y de imprimirse. Volver a encender la bandera los recupera. Por eso el filtro del informe es por bandera y no por presencia de datos — una campaña que lo apagó después de recoger algunas respuestas no debe imprimir una sección con la mitad de la población.

### El bloqueo vive en el backend, no en la UI
Ocultarlo del hub no basta: `GET /:token/questionnaire/:type` y `POST /:token/responses` son públicos y la ruta es adivinable. Ambos responden por su cuenta (`404` y `403 COPING_NOT_INCLUDED`). `POST /api/responses` (carga por el evaluador) responde `400`.

### La completitud del PE también depende de la bandera
Para los participantes provisionados por integración los 5 cuestionarios son obligatorios, COPE incluido. Si la evaluación no lo aplica, **no** puede exigirse: el participante nunca lo ve, así que el PE quedaría atascado en `in_progress` para siempre y sin webhook de finalización. La lógica está duplicada en `participant-access.js` y en `finalizePeStatus()` de `photo-import.js` — al tocar una hay que tocar la otra.

### Informes
El filtro se aplica al leer la tabla `results`, antes de agregar:
- **Individual** (`POST /reports/individual`) — se descartan las filas `coping`, así que no se dibuja su página.
- **Organizacional** (`POST /reports/organizational`) — se descartan de `allResults` y de los resúmenes individuales embebidos; el agregador cuenta 0 y la sección "ESTRATEGIAS DE AFRONTAMIENTO" no se dibuja (ya era condicional a `copingTotal > 0`).

Los textos estáticos del informe organizacional no mencionan el COPE (describen solo la batería oficial), así que no hubo que condicionarlos.

### Archivos
- `backend/migrations/20260902000001_add_include_coping_to_evaluations.js`
- `backend/routes/evaluations.js` — `includeCoping` en los schemas Joi y en las respuestas del API
- `backend/routes/participant-access.js` — helper `copingIncluded()` + guards
- `backend/routes/photo-import.js` — `finalizePeStatus()`
- `backend/routes/responses.js` — guard de la carga por el evaluador
- `backend/routes/reports.js` — filtro de las filas `coping`
- `frontend/pages/evaluator/evaluations.tsx` — casilla en el modal + insignia "Con Brief COPE" en la lista

> El frontend del participante no necesitó cambios: el hub se dibuja a partir de la lista que devuelve el backend, y las barras de progreso ya toleraban la ausencia del COPE.

## SOFI-SM (FATIGA LABORAL) OPCIONAL POR EVALUACIÓN

La "prueba SOFI" que el contrato de licencia con Shaddai incluye como desarrollo. Es el **SOFI-SM**: *Swedish Occupational Fatigue Inventory*, versión española modificada (Sebastián Cárdenas, Idoate García, Llano Lagares y Almanzor Elhadad, 2008, revista *28 de abril* nº 2, Universidad de Huelva). **Shaddai no tenía manual**: se reconstruyó del artículo original y las decisiones que el artículo no deja explícitas las tomamos nosotros (abajo).

No hace parte de la batería oficial: como el Brief COPE, es un instrumento adicional que cada evaluación activa con `evaluations.include_sofi`. **El default es `false`**, al revés que el COPE: ahí el `true` protegía datos ya recogidos, aquí no hay ninguno.

**Qué pruebas adicionales ofrece cada instancia lo decide la marca** (`optionalTests` en `frontend/config/brand.ts`): BRS ofrece COPE y SOFI-SM; **Shaddai solo el SOFI-SM** (no vende el COPE). El modal de evaluación solo muestra las casillas de la marca, salvo que una evaluación ya tenga activa una prueba que la marca no ofrece: entonces se muestra para poder apagarla. Donde el COPE no se ofrece, el frontend manda `includeCoping: false` explícito al crear — el default de la columna es `true` y omitirlo lo encendería sin que nadie lo vea.

### El instrumento
18 adjetivos, 6 dimensiones de 3 ítems, cada ítem de **0 (nada) a 10 (totalmente)**. No hay ítems invertidos. La numeración (`bateria_riesgo_psicosocial_preguntas.json` → `cuestionarios.sofi`) sigue el orden de aplicación del artículo, con las dimensiones intercaladas a propósito.

| Dimensión | Ítems |
|---|---|
| Falta de energía | 1 Agotado · 12 Exhausto · 15 Extenuado |
| Cansancio físico | 2 Respirando con dificultad · 10 Palpitaciones · 14 Con calor |
| Disconfort físico | 4 Articulaciones agarrotadas · 7 Entumecido · 17 Dolorido |
| Falta de motivación | 5 Apático · 8 Pasivo · 18 Indiferente |
| Somnolencia | 6 Somnoliento · 9 Durmiéndome · 13 Bostezando |
| Irritabilidad | 3 Irritable · 11 Enojado · 16 Furioso |

La asignación ítem → dimensión vive en dos sitios (el JSON y `DIMENSIONS` en `calculate-sofi.js`); `tests/calculate-sofi.test.js` falla si se separan.

### Calificación
- **Dimensión** = suma de sus 3 ítems × 100 / 30 (0-100). *Decisión nuestra*: el artículo dice "de 0 a 100" sin dar la fórmula; es la única que cuadra con las medias que reporta.
- **SSM-Index** (`sofi_ssm_index`) = suma de las 6 dimensiones × 100 / 600 (del artículo).
- **Niveles** (`riskLevel`): `aceptable` 0-25 · `inadecuado` 26-50 · `inadecuado_ii` 51-75 · `inaceptable` 76-100. Tabla de los autores, **orientativa** (la tomaron por analogía del NASA-TLX). Se aplica al valor **redondeado a entero** para que 25,4 no caiga en el hueco entre franjas. Aplicarla también a cada dimensión es una extensión nuestra.
- Un ítem sin responder o fuera de 0-10 deja su dimensión, y con ella el SSM-Index, en **null** — no en 0, que subestimaría la fatiga.

### Aplicación
- La instrucción pide calificar cómo se siente **habitualmente al terminar la jornada**, y la pantalla pone "Al terminar mi jornada de trabajo me siento…" sobre cada adjetivo. El original pregunta por el momento presente; como no controlamos a qué hora abre la persona el enlace, preguntar por "ahora" mediría la hora del día. El informe declara la adaptación.
- Escala de 11 botones (`questionnaire.escala` en el JSON, renderizada aparte en `[token].tsx`); no pasa por `getResponseOptions()` invertido de las escalas Likert.
- **No cuenta para dar la batería por completa**, ni siquiera en integración: mismo motivo que el COPE (un PE atascado sin webhook).
- El consentimiento por defecto agrega una línea sobre la fatiga cuando la evaluación lo aplica (`withFatigue` en `consent-template.js`): pregunta por síntomas de salud.
- Guards en el backend igual que el COPE: `GET /:token/questionnaire/sofi` → 404, `POST /:token/responses` → `403 SOFI_NOT_INCLUDED`, `POST /api/responses` → 400. `responses.js` acepta valores hasta 10 solo para `sofi`.

### Archivos
- `backend/migrations/20261026000001_add_sofi_questionnaire.js`
- `backend/utils/calculate-sofi.js` + `backend/tests/calculate-sofi.test.js`
- `backend/routes/participant-access.js` — `sofiIncluded()`, hub, guards, cálculo
- `backend/routes/evaluations.js`, `results.js`, `responses.js`, `questionnaires.js`, `utils/questionnaire-totals.js`
- `backend/routes/reports.js` + utils del informe — sección de fatiga laboral
- `frontend/pages/participant/evaluation/[token].tsx` — escala 0-10 y barras de progreso de opcionales
- `frontend/pages/evaluator/evaluations.tsx` — casilla + insignia "Con SOFI-SM"
- `frontend/config/brand.ts` — `optionalTests`: qué pruebas adicionales ofrece cada marca
- `frontend/pages/evaluator/results*`, `components/ResultsDimensionCard.tsx`, `config/dimensionNames.ts` — niveles de fatiga

> Pendiente: la importación por Excel y por foto todavía no reconocen el SOFI-SM; hoy solo se responde por el enlace del participante.

## VERSIÓN EN INGLÉS PARA EL PARTICIPANTE (por participante)

El idioma se elige **por persona**, no por campaña: lo normal es una evaluación en español con unas pocas personas que responden en inglés. Vive en `participants.demographic_data.language` (`'es'` | `'en'`, ausente = español), igual que `formType`, y lo pone el evaluador en el modal de crear/editar participante de `/evaluator/participants` ("Idioma en que responde"). La tabla muestra una insignia **EN**.

> Primera versión (2026-11-27, mismo día): el idioma era por evaluación (`evaluations.language`, migración `20261127000001`). Se cambió porque el caso real eran 2 personas dentro de una campaña en español. La columna sigue y `evaluations.language = 'en'` todavía pone a toda la campaña en inglés, pero ya **no tiene pantalla**; se dejó por compatibilidad (nadie la había usado: 0 evaluaciones en inglés en ambas bases).

`participantLanguage(row)` en `backend/utils/questionnaire-data.js` es la única regla (la usan `participant-access.js` y `finalizePeStatus()` de `photo-import.js`, que tienen que decidir lo mismo sobre la completitud): `'en'` si la evaluación está en inglés **o** si la persona lo está.

**Alcance: solo lo que ve el participante.** Preguntas, opciones, instrucciones, consentimiento por defecto, menú y pantallas del cuestionario. Las pantallas del evaluador, los informes PDF y la invitación por WhatsApp siguen en español.

**Solo la batería oficial.** Ficha, Forma A, Forma B, extralaboral y estrés. El Brief COPE y el SOFI-SM no tienen versión en inglés: `copingIncluded()` / `sofiIncluded()` devuelven `false` para quien responde en inglés, así que no se le ofrecen, sus URL directas responden 404/403 y **tampoco se le exigen** para completar el PE (integración). El resto de la campaña los sigue viendo. En el informe organizacional esas secciones se calculan sobre quienes sí los respondieron.

### Invariante: el idioma cambia lo que se MUESTRA, nunca lo que se GUARDA
- **Escalas**: se guardan como número por posición (Always=4 … Never=0), igual que en español. El inglés solo traduce las etiquetas en el mismo orden.
- **Ficha**: `opciones` conserva el **literal oficial en español** (es lo que se guarda y lo que agrupan `groupEducation()` y compañía); la etiqueta en inglés viaja en `opciones_en`, misma longitud y orden. Quien marca "Female" guarda `Femenino`.
- Por eso el motor de cálculo, los baremos, los informes y las agregaciones demográficas **no saben ni necesitan saber** en qué idioma se respondió.

### Archivos
- `bateria_riesgo_psicosocial_preguntas.en.json` — la batería oficial en inglés (misma estructura que el JSON en español, llaves en español). Si se edita una pregunta en español, hay que editarla también aquí.
- `backend/utils/questionnaire-data.js` — `getQuestionnaireData(language)` (fusiona el inglés sobre el español, con caché) y `hubDescription()` para el menú.
- `backend/tests/questionnaire-data.test.js` — falla si el inglés se desalinea: otro `numero`, otro largo de escala, una opción de ficha traducida en `opciones`, o un texto sin traducir.
- `backend/utils/consent-template.js` — `buildEnglishConsentText()`: traducción fiel del borrador, cita las mismas leyes colombianas. Quien responde en inglés recibe siempre este texto por defecto, aunque la evaluación tenga `consent_text_override`: ese texto propio es uno por evaluación y está en español, y un consentimiento que la persona no puede leer no es informado (`consentTextFor()` en `participant-access.js`).
- `backend/routes/participant-access.js` — `language` en `/validate/:token`; los dos endpoints de cuestionarios cargan en el idioma de la evaluación.
- `frontend/config/participantStrings.ts` — textos de la pantalla del participante en ES/EN; `[token].tsx` usa `t = participantStrings(evaluation.language)` (el backend manda ahí el idioma ya resuelto de la persona en `/validate/:token`) y pone `<html lang>`.
- `backend/routes/participants.js` — `language` en el Joi de creación, en el PUT y en las listas; `frontend/pages/evaluator/participants.tsx` — selector "Idioma en que responde" + insignia EN.
- `frontend/components/FaceCapture.tsx` — prop `language` para sus mensajes de cámara.

### Lo que sigue en español aunque la persona responda en inglés
- La **puerta general `/acceso`** y el error de enlace inválido: todavía no se sabe de qué evaluación es la persona.
- **Mensajes de error que arma el backend** (p. ej. los problemas de calidad de la selfie de Rekognition, "Token inválido o expirado").
- El **video de socialización** (Shaddai) y el video de instrucciones: son videos grabados en español.
- La **invitación por WhatsApp** (plantilla de Meta en español) y la importación masiva por Excel (no lee una columna de idioma: se marca a mano en el modal).

> ⚠️ **La batería está validada en español para población colombiana.** La versión en inglés es una traducción sin validación psicométrica propia; el modal del participante lo advierte al elegir inglés.

## SOCIALIZACIÓN EN VIDEO (opt-in por instancia)

Video que el participante ve **completo** al entrar por primera vez, **antes del consentimiento**. Pedido de Shaddai (2026-10-30): la empresa necesita el registro de que cada persona vio la socialización. Queda en `participant_evaluations.socialization_completed_at`.

**Se prende con `SOCIALIZATION_VIDEO=<clave>`** en la app de la instancia (hoy: `shaddai-riesgos` en `brs-shaddai`). La clave elige el video en `backend/config/socialization.js` (título, duración, corte horizontal y vertical, posters); los archivos viven en `frontend/public/brand/<marca>/`. Sin la env var nada cambia. El video se configura en el backend y no en `brand.ts` por la misma razón que la verificación facial: el guard necesita saber si es obligatorio y cuánto dura, y con dos fuentes la pantalla y el guard podrían contradecirse y dejar al participante bloqueado.

**Va antes del consentimiento** porque explica el propósito y la confidencialidad: así el consentimiento se firma informado. Ver un video no trata ningún dato, así que no necesita autorización previa.

### Obligatoria, y el backend lo exige
- `POST /:token/responses` responde `403 SOCIALIZATION_REQUIRED` mientras no esté completa (es el primer guard, antes del de consentimiento).
- **Solo se exige al primer ingreso**: un PE que ya tiene alguna respuesta guardada (empezó antes de prender el video, o el evaluador le cargó la batería en papel) o que ya está `completed` queda exento. A un PE nuevo no le pasa: su primera respuesta exige la socialización.
- **"La vio completa" lo decide el servidor, con su propio reloj.** `POST /:token/socialization/progress {position}` acepta un avance de como mucho `visto + transcurrido×1.1 + 3 s` desde el reporte anterior; un POST directo con `position: 410` queda en 3 s. Completa = llegó a `seconds − 2`.
- La pantalla (`components/SocializationVideo.tsx`) no tiene controles nativos (con ellos se arrastra la barra al final): solo play/pausa, devuelve cualquier salto hacia adelante, fuerza velocidad 1×, reporta cada 10 s y retoma donde quedó si se cierra a mitad. "Continuar" se habilita cuando el backend confirma.
- Corte vertical en pantallas en retrato, horizontal en el resto; se elige al montar (cambiarlo a mitad reiniciaría el video).

**Es distinto del video de instrucciones** (`BRAND.introVideo`, 71 s, cómo usar la plataforma): ese sigue saliendo al llegar al menú, se puede omitir y solo se recuerda en `localStorage`.

El evaluador ve la insignia **"Socializado"** en `/evaluator/participants` y la columna "Socialización vista en" en el Excel (solo aparece si alguna fila la tiene).

### Archivos
- `backend/migrations/20261030000001_add_socialization_video.js` — `socialization_watched_seconds`, `socialization_reported_at`, `socialization_completed_at`
- `backend/config/socialization.js` — catálogo de videos + `getSocializationVideo()`
- `backend/routes/participant-access.js` — `GET /:token/socialization`, `POST /:token/socialization/progress`, guard en `/responses`
- `backend/routes/participants.js` — `socializationCompletedAt` en la lista
- `frontend/components/SocializationVideo.tsx`, `participant/evaluation/[token].tsx`, `evaluator/participants.tsx`
- Fuente del video: `PA VIDEOS/ShaddaiRiesgos` (motor HTML, `index.html` horizontal, `index-v.html` vertical)

## CERRAR UNA EVALUACIÓN (manual o automático por fecha)

Reportado el 2026-12-23 (Paula Daniela Rodríguez): evaluaciones con la fecha de fin ya pasada seguían saliendo "Activa" y los participantes seguían respondiendo. **La fecha de fin nunca cerró nada**: era solo informativa. En la base principal 459 de 481 evaluaciones `active` tenían la fecha vencida, y en 90 días 313 personas (20 evaluaciones) respondieron en línea después del cierre, en promedio 11 días tarde. Nadie usaba `status = 'completed'`.

**Por eso el cierre por fecha es opcional y no global.** Cerrar todo lo vencido de una vez habría cortado campañas que los evaluadores extienden de palabra sin tocar la fecha.

- **Botón "Cerrar evaluación"** (candado en `/evaluator/evaluations`) → `PUT /api/evaluations/:id {status:'completed'}`. Reabrir → `{status:'active'}`. Reabrir una cerrada por fecha también manda `autoClose:false`; si no, se volvería a cerrar sola al instante.
- **`evaluations.auto_close`** (boolean, default `false`, migración `20261223000001`): casilla "Cerrar automáticamente al terminar la fecha de fin" en el modal. Cierra **al día siguiente** de `end_date`, en hora de Colombia (`todayInColombia()`): el último día sigue abierto. Sin fecha de fin no aplica.
- Insignias: **"Cerrada"** (gris), **"Fecha vencida"** (ámbar, abierta pero la fecha ya pasó: es la señal para que el evaluador decida) y "Activa".
- La API devuelve `autoClose`, `closedReason` (`null | 'manual' | 'auto'`) y `pastEndDate`. La regla vive en un solo lugar: `backend/utils/evaluation-closed.js`.

### El candado está en el backend
`participant-access.js` tiene un `router.param('token', …)`: **toda** ruta `/:token/...` (validate, consentimiento, socialización, cara, cuestionarios, respuestas) responde `410 EVALUATION_CLOSED` si la evaluación está cerrada. Va en `router.param` para que una ruta nueva no pueda olvidarse del guard. `/lookup` (puerta `/acceso`) también excluye las cerradas por fecha y responde el `409 NOT_AVAILABLE` de siempre. La pantalla del participante muestra "Esta evaluación ya cerró" en el idioma de la evaluación; lo ya respondido se conserva.

**No se bloquean las cargas del evaluador** (Excel, foto, `POST /api/responses`): es normal digitar cuadernillos en papel después del cierre. Por eso los selectores de evaluación de `/evaluator/participants` (crear, editar, importar Excel) ya **no** filtran por `status === 'active'`: con el cierre manual, una evaluación cerrada desaparecía de ahí y el modal de editar participante quedaba sin poder guardarse.

**Lo que sí se frena al cerrar:**
- **Invitaciones por WhatsApp** (`POST /api/participants/send-whatsapp`): una fila de evaluación cerrada sale con `omitido: true` y no llega a Twilio. Los omitidos no cuentan en `tasaFallo`, o el envío masivo se frenaría creyendo que WhatsApp bloqueó al remitente.
- **Participante a mitad de cuestionario**: un `410` al guardar o al abrir un cuestionario lleva a la pantalla "ya cerró" (con respaldo en el dispositivo), no a "revisa tu conexión".

**Las contenedoras de la integración BSL no se cierran** (`isIntegrationContainer()`, por el nombre `"<Empresa> - Integración BSL"` y su variante `(re-eval …)`): `integration.js` las busca por nombre sin mirar el estado y sigue metiendo participantes, así que cerrarla devolvería enlaces que nacen muertos. El PUT responde `400 INTEGRATION_CONTAINER` y la lista no muestra el candado.

**Reabrir** con `auto_close` puesto y la fecha ya vencida apaga `auto_close` en el backend aunque no venga en el body (pasa si se cerró a mano antes de la fecha y se reabre después).

### Archivos
- `backend/utils/evaluation-closed.js` + `backend/tests/evaluation-closed.test.js`
- `backend/migrations/20261223000001_add_auto_close_to_evaluations.js`
- `backend/routes/participant-access.js` (`router.param` + `/lookup`), `backend/routes/evaluations.js` (`autoClose`, `closedReason`, `pastEndDate`)
- `frontend/pages/evaluator/evaluations.tsx`, `frontend/pages/participant/evaluation/[token].tsx`, `frontend/config/participantStrings.ts`

## CONSENTIMIENTO INFORMADO DEL PARTICIPANTE

**Obligatorio en TODAS las instancias** (no es opt-in como la verificación facial). Es la primera pantalla que ve el participante al abrir su enlace, antes del menú de cuestionarios.

**Por qué es obligatorio.** La Resolución 2646/2008 y la Ley 1090/2006 lo exigen para aplicar la batería; sin él la medición es legalmente impugnable. La Ley 1581/2012 lo exige para tratar los datos, y con más razón aquí: las respuestas sobre salud psicológica son **datos sensibles** (art. 5), igual que la foto del rostro en las instancias con verificación facial. Además, el informe organizacional ya afirmaba que el consentimiento se había aplicado (`report-templates.js`), cosa que era falsa mientras la plataforma no lo recogía.

### Flujo
1. Al abrir el enlace, antes de cualquier otra cosa, se muestra el texto completo.
2. Una casilla obliga a un acto deliberado ("Leí y entendí…"). Un consentimiento que se acepta de un clic reflejo no es informado.
3. **Acepto** → se guarda `consent_accepted_at`, la IP, y un **snapshot del texto exacto** que se le mostró.
4. **No autorizo** → se guarda `consent_declined_at` y ve una pantalla de salida. Puede volver y aceptar: la participación es voluntaria y cambiar de opinión hace parte de eso.

### Los guards van en el backend
`POST /:token/responses` y `POST /:token/face` responden `403 CONSENT_REQUIRED` sin consentimiento. El de `/face` es el legalmente crítico: **no se captura ni se envía a AWS ninguna imagen del rostro antes de la autorización**, porque el dato biométrico es sensible y requiere autorización previa, expresa e informada.

### Por qué se guarda un snapshot del texto
`participant_evaluations.consent_text` guarda copia de lo que esa persona leyó. El evaluador puede editar el texto de la evaluación después, y sin la copia no habría forma de probar **qué** fue lo que aceptó. Editar el texto no invalida los consentimientos ya firmados.

### Texto editable por evaluación
- Default: `backend/utils/consent-template.js` — arma el texto con el nombre de la empresa y la marca; la sección de datos biométricos aparece solo si `FACE_VERIFICATION_ENABLED`.
- Override: `evaluations.consent_text_override` (NULL = usar el default). Se edita desde `/evaluator/evaluations` (ícono de escudo).
- `GET|PUT /api/evaluations/:id/consent-text`.
- Guardar un texto idéntico al default lo persiste como NULL, para que la evaluación siga heredando mejoras de la plantilla en vez de congelarse.

> ⚠️ **El texto por defecto es un borrador de referencia, no asesoría legal.** Debe revisarlo el psicólogo responsable de cada instancia. La UI del evaluador lo advierte de forma explícita.

### Formato del texto
Texto plano con un contrato mínimo para que un evaluador lo edite sin saber HTML: `## Título` para secciones, `- ` para viñetas, `**negrita**`, línea en blanco para párrafo nuevo. Lo renderiza `frontend/components/ConsentText.tsx` a mano (sin librería de markdown) para que no haya ninguna ruta que inyecte HTML en la página del participante.

### Visibilidad para el evaluador
`/evaluator/participants` marca con una insignia ámbar a quien **no autorizó**. Solo se marca el rechazo: aceptar es lo esperado y marcarlo en cientos de filas sería ruido. Distinguir "rechazó" de "nunca abrió el enlace" importa para no perseguir a quien ya dijo que no, y para reportar cobertura con honestidad.

**"No autorizó" es un estado aparte, no un "Pendiente" con insignia** (2026-11-25, VATCO: el filtro "Pendientes" daba 98 y 4 eran rechazos). Definición única: `consent_declined_at` con valor y batería **no** completada (aceptar y rechazar se borran entre sí). Vive en dos lugares que deben coincidir: `aplicarFiltroEstado()` en `routes/participants.js` (filtro `status=declined`; `assigned`/`in_progress` excluyen a los rechazos) y `estadoVisible()` en `participants.tsx` (insignia de estado, tarjeta "No autorizó", contadores y Excel). Así, filtrar "Pendientes" y marcar a todos para el WhatsApp masivo ya no les escribe a quienes dijeron que no.

**En el informe organizacional**: debajo del resumen de "Factores de riesgo psicosocial" va un párrafo de cobertura (`buildCoverageText()` en `report-templates.js`): convocados, evaluados, cuántos no autorizaron y cuántos no completaron. No sale si todos los convocados están evaluados. El texto por defecto del Procedimiento ya no afirma que "los colaboradores autorizaron su participación": dice que cada uno decidió y que solo se evaluó a quienes autorizaron. Un procedimiento ya editado y guardado por el evaluador conserva su texto.

### Archivos
- `backend/migrations/20260801000001_add_informed_consent.js`
- `backend/utils/consent-template.js` — texto por defecto
- `backend/routes/participant-access.js` — `GET|POST /:token/consent` + guards
- `backend/routes/evaluations.js` — `GET|PUT /:id/consent-text`
- `frontend/components/ConsentText.tsx` — renderizador
- `frontend/pages/participant/evaluation/[token].tsx` — pantalla bloqueante

## VERIFICACIÓN FACIAL DEL PARTICIPANTE (opt-in por instancia)

Anti-suplantación en el link público del participante: confirma que quien responde la batería es la misma persona de principio a fin. **Portado de BODYTECH-PREPAGADAS** (`/atender`), con dos diferencias: aquí **bloquea** (allá es informativo) y la referencia vive en la batería, no en la persona.

**Está apagado por defecto.** Solo se activa donde se ponga `FACE_VERIFICATION_ENABLED=true` (hoy: app `brs-shaddai`). Sin esa env var nada de esto se ve ni se ejecuta, y el flujo del participante es el de siempre.

### Flujo: UNA VERIFICACIÓN POR CUESTIONARIO
La cara se pide al **entrar a cada formulario** (5 por batería), no cada N minutos.

1. **Primer cuestionario** — el participante toma una selfie. Pasa por `DetectFaces` (gate de calidad: un solo rostro, de frente, nítido, ojos abiertos, sin oclusión). Si pasa, se guarda como referencia en `participant_evaluations.face_reference_photo`. Si no pasa, **no se guarda** y se le devuelven los problemas concretos ("foto muy borrosa", "quítate las gafas oscuras") — con bloqueo, una referencia mala condenaría a fallar todas las verificaciones siguientes.
2. **Cuestionarios siguientes** — selfie → `CompareFaces` contra la referencia. Umbral 90% (`FACE_MATCH_THRESHOLD`).
3. Cada verificación queda atada a su `questionnaire_type` en `face_verifications`: la de un cuestionario **no** sirve para otro.

> **Por qué no por tiempo.** La primera versión usaba una ventana de 4h (`FACE_SESSION_MINUTES`, ya eliminada). La batería completa toma 20-40 min, o sea que cabía entera dentro de una sola ventana: se pedía la cara una vez al principio y nunca más, y no se comprobaba continuidad alguna. Atarla al cuestionario da 5 comprobaciones, siempre en el mismo punto y sin interrumpir a mitad de una pregunta.

Esto prueba **continuidad** (la misma persona respondió toda la batería), no identidad contra un documento: nadie valida quién es esa cara en el primer cuestionario.

### El bloqueo se aplica en el backend, no en la UI
`POST /:token/responses` exige una verificación exitosa **para ese `questionnaireType`** y responde `403 FACE_VERIFICATION_REQUIRED` si no la hay. La pantalla del participante es la cara visible de la regla, no la regla: el endpoint es público y sin el guard bastaría un POST directo para saltársela.

**La UI es más estricta que el guard, a propósito.** `GET /:token/face-status` no devuelve qué cuestionarios ya están verificados: el frontend arranca con la lista vacía en cada carga de página y pide la cara al entrar a cada cuestionario de esa sesión. Si se sembrara con las verificaciones históricas, quien abandona un cuestionario a medias y vuelve más tarde entraría sin mostrar la cara. El guard (una verificación por `questionnaire_type`, sin caducidad) es la red contra POST directos, no el criterio de cuándo preguntar.

Si la instancia tiene el flag prendido pero **sin credenciales de AWS**, se **falla cerrado** (`503 FACE_UNAVAILABLE`) con mensaje legible. Dejar pasar anularía en silencio el control contratado.

### Válvula de escape (obligatoria en modo bloqueante)
Un falso negativo (mala luz, cámara de gama baja) deja al trabajador varado. En `/evaluator/participants` hay un botón por participante (ícono de huella, solo visible si el módulo está activo) que abre el estado del enrolamiento + la bitácora de intentos y permite **reiniciar el registro facial**: borra la referencia para que se re-enrole en su próximo ingreso. La bitácora **no** se borra — es el rastro de por qué hubo que reiniciar.

### Archivos
- `backend/utils/rekognition.js` — `validateFaceImage` (DetectFaces) y `compareFaces` (CompareFaces) + los flags. CommonJS.
- `backend/migrations/20260730000001_add_face_verification.js` — `participant_evaluations.face_reference_photo/at` + tabla `face_verifications`.
- `backend/routes/participant-access.js` — `GET /:token/face-status`, `POST /:token/face`, guard en `POST /:token/responses`.
- `backend/routes/participants.js` — `GET /face-verification-status` (probe de capacidad), `GET /:id/face`, `POST /:id/reset-face`.
- `frontend/components/FaceCapture.tsx` — captura con `getUserMedia` + canvas (640×480 JPEG 0.8), sin dependencias.
- `frontend/pages/participant/evaluation/[token].tsx` — gate antes del hub y de los cuestionarios.

### Notas
- **Solo se archiva la selfie de los intentos fallidos** (y la del enrolamiento). Guardar todas las exitosas engordaría la tabla sin aportar evidencia.
- **Rate limit por token, no por IP** (25 intentos / 15 min): una empresa entera responde desde una sola IP pública de oficina y limitar por IP dejaría fuera a los compañeros del que reintenta. Además acota el gasto — cada intento es una llamada facturada a AWS. El tope contempla 5 verificaciones legítimas por batería más reintentos.
- **El flag es una sola env var, resuelta en el backend.** El frontend pregunta por `GET /api/participants/face-verification-status` en vez de usar una `NEXT_PUBLIC_` paralela: con dos variables la UI podría mentir sobre lo que el backend realmente exige.
- Baterías ya completadas no vuelven a pedir selfie (no hay nada que escribir).
- `GET /face-verification-status` va **antes** de `/:id` en `participants.js` — mismo gotcha que `/whatsapp-status` (nota 11).

### Env vars
`FACE_VERIFICATION_ENABLED` (`'true'` para activar), `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (SECRET), `FACE_MATCH_THRESHOLD` (default 90). Requiere permisos IAM `rekognition:DetectFaces` y `rekognition:CompareFaces`.

## GENERACIÓN DE REPORTES PDF

**Archivo principal**: `backend/routes/reports.js`
**Librería**: PDFKit con `bufferPages: true` (requerido para footers con `switchToPage`)
**Módulos auxiliares**:
- `backend/utils/pdf-charts.js` — Funciones de dibujo: `drawPieChart`, `drawBarChart`, `drawGroupedBarChart`, `drawTable`, `createRiskSeries`
- `backend/utils/report-templates.js` — Textos estáticos (introducción, marco legal/teórico, metodología, procedimiento), mapeos `DIMENSION_DISPLAY_NAMES`, `DOMAIN_DIMENSIONS`, `INTERVENTION_RECOMMENDATIONS`, generadores dinámicos de análisis
- `backend/utils/report-data-aggregator.js` — `aggregateDemographics()` (ficha_datos → género/edad/escolaridad/dependientes), `aggregateResultsByForm()` (resultados separados por forma A/B con conteos de riesgo por dimensión/dominio), `getAtRiskDimensions()`

### Reporte Individual (~5 páginas)
- Portada con título y datos del Ministerio
- Datos del participante (email, empresa, evaluación, cargo, etc.)
- Por cada cuestionario: resumen de riesgo, resultados por dominio con barras visuales, tabla de dimensiones
- Página de interpretación y recomendaciones
- Footers con fecha y paginación

### Informe global de varias evaluaciones (mismo informe organizacional)
Pedido de Petroworks (2026-12-17): una evaluación por centro de costo, y necesitaban el informe de la empresa completa sin perder el de cada centro. En `/evaluator/reports`, informe organizacional, al elegir una evaluación aparece "Combinar con otras evaluaciones de <empresa>" (solo las de la **misma** empresa). `POST /api/reports/organizational` acepta `evaluationIds` además de `evaluationId` (la principal: portada y textos editados).
- Todas deben ser del usuario y de la misma empresa; si no, `404` (nunca mezclar empresas en un informe).
- Población = suma de todas; candado de pago sobre las que el admin no liberó; COPE/SOFI se filtran **por evaluación** con su propia bandera.
- Al final, una sección "EVALUACIÓN: <nombre>" por cada una (mismo bloque de dibujo que las sedes). **En el consolidado NO van las secciones por sede** (ciudad/departamento): la psicóloga de Petroworks pidió quitarlas (2026-12-17) porque al cliente le sirve lo general + el desglose por centro de costo, y la sede cortaba la misma población por otro eje. El informe de una sola evaluación las sigue teniendo (`omitirSedes: esConsolidado`).
- **Cada sección por grupo (evaluación o sede) trae su "Análisis de resultados"** debajo de las gráficas: lectura global intra/extra/estrés (los mismos generadores del resto del informe), `generateGroupDimensionsSummary()` (dimensiones con alto+muy alto ≥ 40%, máx. 8 nombradas, y hasta 5 factores protectores con sin+bajo ≥ 60%, mismo `classifyGroupRisk`) y el párrafo de `generateDimensionNarrative()` de las 5 dimensiones con mayor % en riesgo. Antes la sección era solo gráficas y tablas.
- Petroworks real: 10 evaluaciones → 373 personas, 68 páginas (88 con las sedes). Las evaluaciones no se tocan: cada una sigue sacando su propio informe.

### Nivel de riesgo psicosocial de la empresa y periodicidad (informe organizacional)
Pedido de Petroworks (2026-12-18): el informe mostraba distribuciones por nivel pero nunca decía "la empresa está en riesgo X", y sin eso la psicóloga no podía decirle al cliente si la próxima medición es anual o cada dos años. Sección nueva justo **antes de Conclusiones** (también en el informe global consolidado, sobre todas las evaluaciones).
- **Método = parágrafo del art. 3 de la Res. 2764/2022**, literal: promedio del puntaje bruto total de los trabajadores → transformado con la fórmula del Manual → baremo. Intralaboral **por forma** (A: factor 492, Tabla 33 A; B: 388, Tabla 33 B). Extralaboral (124) y estrés (61.16 sobre el ponderado) con el baremo del grupo de cada forma (A → jefes, B → auxiliares). General intra + extra con Tabla 34 (A 616, B 512), solo personas con ambos totales calculables.
- **Periodicidad la decide solo el intralaboral**: cualquier forma en alto o muy alto → anual; si no → cada dos años (y anual igual si hay efectos negativos en la salud, que el informe recuerda).
- **Resultados calculados antes del 2026-07-20 no se promedian si su bruto no cuadra con el factor completo** (`|bruto/factor×100 − transformado guardado| > 0.06`): el motor de entonces sacaba del denominador las dimensiones sin respuesta, y un total "válido" podía venir de un cuestionario incompleto. En producción eran 576 personas en 45 evaluaciones (intralaboral). Se excluyen y el PDF lo dice en la nota; recalcular esas evaluaciones las incluye (escritura en prod: solo con autorización).
- La forma sale del cuestionario intralaboral que tiene la persona, no de `demographic_data.formType` como en el motor: 4 personas en producción tienen formType A con intralaboral B y quedan con baremo distinto al de su resultado individual.
- Un total "no calculable" no entra. Quien tiene extra/estrés sin intralaboral no tiene baremo asignable y se informa en la nota.
- **No es lo mismo que los párrafos "se ubica en un nivel de riesgo X" de las secciones por factor**: esos clasifican la distribución (`classifyGroupRisk`, alto+muy alto ≥ 40%), criterio del informe y no de la norma. El nivel de la empresa es el de esta sección.
- La recomendación de plantilla "seguimiento cada 12 meses" contradecía la periodicidad legal: al dibujar Recomendaciones se reemplaza por la periodicidad calculada (`SEGUIMIENTO_12_MESES` en `report-templates.js`), solo si el texto sigue siendo exactamente el de la plantilla; si el evaluador lo editó, se respeta. La sección nueva aclara en el PDF que los párrafos por factor describen la distribución, no el nivel de la empresa.
- `utils/company-risk-level.js` (`computeCompanyRiskLevel`) + `drawCompanyRiskLevel()` en `reports.js`; test `tests/company-risk-level.test.js`. Petroworks real: A riesgo medio (29,1), B riesgo bajo (25,4) → cada dos años.

### Anexo opcional: preguntas y respuestas (informe individual)
Pedido 2026-12-14. Casilla "Preguntas y respuestas (anexo confidencial)" en `/evaluator/reports`, **desmarcada por defecto**; el backend solo lo agrega con `includeAnswers: true` explícito. Va al final (unas 5 páginas), con aviso de uso exclusivo del profesional: son datos sensibles (Ley 1581) y reservados (Res. 2646), mucho más expuestos que un nivel de riesgo. Contenido: ficha por nombre de campo (las preguntas de dos partes muestran ambas: "Bogotá / Cundinamarca") y la batería oficial con el número guardado devuelto a su etiqueta ("Siempre"…"Nunca"; estrés con su escala de 4). Las condicionales que no aplicaron no se listan; COPE/ICL/SOFI no entran. `utils/answers-annex.js` + `drawAnswersAnnex()` en `reports.js`.

### Reporte Organizacional (~22-35 páginas, profesional)
Basado en formato de referencia `informe.pdf` del Ministerio. Estructura:
1. **Portada** — Título, nombre empresa, evaluador, ciudad y fecha
2. **Tabla de contenido** — Con números de página (backfill vía `switchToPage`)
3. **Introducción** — Contexto de riesgo psicosocial y normatividad colombiana
4. **Marco Referencial** — Resolución 2646/2008, Ley 1010/2006, Resolución 2764/2022
5. **Marco Teórico** — Definiciones (riesgo psicosocial, estrés, factor protector, etc.)
6. **Aspectos Generales** — Objetivos, alcance, población (Forma A: X, Forma B: Y)
7. **Ficha Sociodemográfica** — 4 gráficas de torta (género, edad, escolaridad, dependientes) con análisis
8. **Metodología** — Tablas de dominios/dimensiones intralaborales, extralaborales, escala de riesgo
9. **Procedimiento** — Descripción de aplicación digital
10. **Condiciones Intralaborales** — Gráficas de barras (general, Forma A, Forma B)
11. **Dominios por Forma** — Gráficas de barras agrupadas (4 dominios × 5 niveles de riesgo)
12. **Detalle por Dominio** — 4 dominios × 2 formas con gráficas agrupadas por dimensión + texto de análisis dinámico
13. **Condiciones Extralaborales** — Gráficas agrupadas (general + por forma) con 7 dimensiones
14. **Estrés** — Gráfica de torta + efectos en salud (fisiológicos, psicológicos, comportamentales)
15. **Plan de Intervención** — Tabla con dimensiones en riesgo, recomendaciones y población objetivo
16. **Recomendación Prioritaria** — Lista numerada de acciones prioritarias
17. **Conclusiones** — Resumen dinámico + dimensiones de mayor atención + firma del evaluador

### Preguntas con mayor proporción de respuestas de riesgo (informe organizacional)

Pedido de una empresa (2026-11-23): "¿se pueden tener las preguntas que más riesgo tuvieron?". Sección nueva, justo **antes del Plan de Acción**: las 10 preguntas con mayor % de respuestas de riesgo por cuestionario (Forma A, Forma B, extralaboral, estrés), con texto, dimensión (grupo de síntomas en estrés), qué respuesta cuenta como riesgo, "N de M" y %.

- **Respuesta de riesgo = la misma dirección del motor oficial** (`ITEM_META` exportado por `calculate-results.js`, sin duplicar las tablas): ítem negativo → Siempre/Casi siempre; ítem protector (invertido) → Nunca/Casi nunca; estrés → Siempre/Casi siempre. La columna "Resp. riesgo" existe porque un ítem protector con 93% ("Puedo expresar tristeza o enojo…") se lee al revés sin ella.
- **No es un nivel de riesgo.** La Batería califica por dimensión y no trae baremos por ítem; el informe lo dice en la nota de la sección.
- % sobre quienes respondieron **ese** ítem (clientes y jefatura son condicionales). Un ítem con < 5 respuestas, o un cuestionario con < 5 personas, no se publica.
- Población: por cuestionario, solo los PE con resultados de ese cuestionario y respuestas con `completed_at`.
- De paso, `drawTable()` (`pdf-charts.js`) mide el alto de fila con `heightOfString`: el cálculo anterior (ancho total ÷ ancho de columna) subestimaba celdas de 3 líneas y el texto se montaba en la fila siguiente. Afecta a todas las tablas, solo para agrandar las filas que lo necesitan.

#### Archivos
- `backend/utils/item-risk-analysis.js`, `backend/tests/item-risk-analysis.test.js`
- `backend/routes/reports.js` — carga (`itemRisk`) y sección del PDF
- `backend/utils/calculate-results.js` — `module.exports.ITEM_META`

### Notas técnicas de PDFKit
- **switchToPage + addPage bug**: Al usar `switchToPage()` y luego `doc.text()`, PDFKit crea páginas extras. Solución: monkey-patch `doc.addPage = () => doc` durante loops de footer/TOC backfill, restaurar después.
- **Gráficas SVG path**: Pie charts usan `doc.path()` con arcos SVG (`M`, `L`, `A`, `Z`). Bar charts usan `doc.rect()` con efecto 3D (caras lateral/superior con `darkenColor`/`lightenColor`).
- **Tablas con auto page-break**: `drawTable()` verifica espacio restante y redibuja headers en nueva página.
- **Dona de género: la leyenda lleva el conteo** (`Femenino (61)`). `drawDonutChart` solo rotula dentro del arco las porciones > 0,4 rad (~6%); sin conteo en la leyenda, una porción chica parecía no existir (Alliance, 2026-12-18). Solo conteo, sin %: el párrafo de análisis divide por quienes respondieron y la dona incluye "Sin respuesta", así que dos % distintos en la misma página se contradecían.

### Informe organizacional: resumen ejecutivo, propuesta del profesional y cifras explicadas (Petroworks, 2026-12-18)
- **Resumen ejecutivo** (una página, después de la portada, `drawExecutiveSummary`): población por forma, % en riesgo alto/muy alto por factor, el nivel de riesgo de la empresa (Res. 2764) con la periodicidad, y hasta 8 dimensiones con ≥20% en alto/muy alto. No calcula nada nuevo: reúsa `aggResults`, `atRiskDimensions` y `companyRisk`.
- **Propuesta complementaria de intervención**: campo editable `planIntervencionComplemento` (editor de textos del informe). Vacío por defecto = la sección no sale. Se imprime después del plan automático con formato deducido por línea (`drawPlanComplement`): `1.` / `2.1.` = títulos, línea que termina en `:` = etiqueta y las siguientes como viñetas, `Etiqueta corta: texto` = etiqueta en negrita. En el consolidado se toma el de la evaluación principal.
- **Total sociodemográfico = evaluados**, no fichas. Alguien puede tener resultados sin ficha (Petroworks: 373 evaluados, 372 fichas) y el informe decía "373 participantes" y luego "de los 372". Ahora quien no tiene ficha cuenta como "Sin respuesta".
- **n distinto entre factores de una misma forma** (Forma A intralaboral 77, extralaboral y estrés 78): `computeCompanyRiskLevel` devuelve `noCalculables` y la nota de la tabla lo explica (total no calculable por preguntas sin responder, Manual).
- **Orden del cierre** (Petroworks, 2026-12-21): CONCLUSIONES (con "Nivel de riesgo psicosocial de la empresa" como subtítulo, ya no sección propia) → RECOMENDACIONES → PLAN DE ACCIÓN (+ propuesta complementaria) → firma. La firma cierra el informe y lleva `ensureSpace` para no partirse entre páginas.
- **Firma del evaluador** (`drawEvaluatorSignature`): se ubica con el alto real de la imagen (`doc.openImage`), en orden firma → línea → nombre. Antes bajaba con `moveDown`, que depende del tamaño de letra vigente: tras texto de 9-10 pt la imagen (hasta 65 pt) quedaba encima del nombre (Petroworks, 2026-12-21).
- **Nada de "●" en PDFKit**: la Helvetica estándar no lo tiene, salía "%Ï" y descuadraba el texto (leyenda de niveles del informe individual). Los puntos de color se dibujan con `doc.circle`.
- **Párrafo de estrés**: lleva la distribución completa y por qué el grupo queda en ese nivel. "Nivel medio" sale de ≥20% en alto/muy alto (o del nivel predominante), no del % en riesgo medio — la gráfica mostraba 8% en "medio" y el texto decía "riesgo medio" sin más.

## PRESENTACIÓN DE POWERPOINT DEL INFORME ORGANIZACIONAL

Los psicólogos **exponen** el informe a la empresa, y hasta ahora armaban las diapositivas a mano copiando cifras del PDF. `POST /api/reports/presentation` entrega un `.pptx` (~28 diapositivas, 16:9) listo para exponer; en `/evaluator/reports` es la sección "Descarga la presentación en PowerPoint de tu informe". **Se cobra aparte: $45.000 por Wompi** (ver más abajo).

**No reemplaza al PDF: lo resume.** El PDF es el documento técnico (metodología, definiciones, narrativa por dimensión); la presentación lleva pocas cifras por diapositiva, gráficas grandes y, en las **notas del orador**, lo que conviene decir (ahí va la narrativa que el PDF imprime en el cuerpo).

### Invariante: la presentación no calcula nada
`loadOrganizationalData(req)` en `reports.js` es la **única** carga de datos de los dos entregables: permisos, misma empresa, candado de pago, resultados, fichas, textos editables. El PDF y el PowerPoint reciben el mismo `payload`. Antes ese código vivía dentro de la ruta `/organizational`; se extrajo para que no existan dos copias que se desalineen — una segunda copia sería una puerta de atrás del cobro y un informe con cifras distintas a las de su propia presentación.

Lo único derivado es `buildHeadline()` (sumas y porcentajes sobre conteos que el agregador ya entregó) y usa los mismos cortes que el PDF:
- **Prioridad de intervención**: 20% o más en riesgo alto o muy alto, hasta 8 (igual que el resumen ejecutivo).
- **Factores protectores**: 60% o más sin riesgo o en riesgo bajo (criterio de `generateGroupDimensionsSummary`) y por debajo del corte de prioridad, para que una dimensión nunca salga a la vez como prioridad y como fortaleza.
- El "cada 12 meses" de las recomendaciones se reemplaza por la periodicidad legal, igual que en el PDF.

### Decisiones
- **Gráficas nativas de PowerPoint, no imágenes.** El psicólogo las edita (colores, textos, quitar una serie) antes de exponer. Por eso se usa `pptxgenjs` y no una captura del PDF.
- **Barras apiladas al 100% con el n en la etiqueta.** Se grafican porcentajes para poder comparar filas con distinto número de personas (Forma A vs Forma B, centros de costo); el `n=` de cada fila evita leer un 50% de 2 personas como si fuera de 200.
- **Máximo 10 barras por diapositiva**: las 19 dimensiones de la Forma A en una sola quedan ilegibles proyectadas; se parten en dos.
- **Plan de intervención ordenado por datos**: los seis bloques de `INTERVENTION_PLAN` salen de mayor a menor proporción en riesgo alto (el empate conserva el orden del informe).
- **SOFI-SM, Brief COPE y la comparación por evaluación** (consolidados) solo generan diapositiva si hay datos. El consolidado respeta el mínimo de 5 personas por grupo que ya aplica el PDF.
- **Resultados del primer motor** (sin la fila `puntaje_total_intralaboral`): se omite la diapositiva del resultado general intralaboral en vez de dejarla en blanco; dominios y dimensiones sí salen.
- **Las notas del orador dependen de los datos**: `dimensionNotes()` no llama "protectora" a una dimensión con 20% o más en riesgo alto.
- **No lleva resultados por sede/área ni resúmenes individuales**: es material para proyectar ante la empresa.
- Usa los **textos guardados** del informe organizacional (objetivo, recomendaciones, ciudad). Lo que el evaluador tenga a medio editar en el modal del PDF sin guardar no llega; el endpoint sí acepta `texts` en el cuerpo, igual que `/organizational`.
- Todo el texto va marcado `lang: es-CO`: sin eso PowerPoint lo revisa como inglés y subraya en rojo cada palabra al editar.

### Se paga aparte ($45.000)
`BRS_PRESENTATION_PRICE_COP` (default 45000). Es otra clase de orden en la misma tabla `payments` (`kind = 'presentation'`, referencia `BRSP-…`): mismo checkout, webhook, `/verify` e historial que las pruebas, y sin `payment_items`.

- **La compra cubre el conjunto EXACTO de evaluaciones** (`payments.presentation_key`: `"12"` o `"12-15"`, ordenado). Pagar la de A+B no libera la de A sola: si no, una compra con todas las evaluaciones de la empresa las liberaría una por una.
- **La orden aprobada ES la liberación** (`isPresentationPurchased()`); no hay una segunda marca que se pueda desincronizar. `applyTransaction()` solo agrega un aviso en el log si se paga dos veces.
- **Las pruebas siguen yendo primero.** La presentación trae los mismos resultados que el informe, así que con pruebas sin pagar no se descarga — ni se deja pagar (`409 TESTS_UNPAID`): cobrar algo que después no baja sería peor. `evaluations.paid` (cortesía del admin) libera las pruebas, no la presentación.
- El checkout y la descarga validan con las mismas funciones de `utils/report-access.js`, que también usa el informe organizacional.
- **Pago en proceso (PSE)**: con una orden `pending` que Wompi ya recibió (tiene `wompi_transaction_id`, menos de 24 h) el estado y el checkout le preguntan a Wompi y, si sigue pendiente, no se deja pagar: `409 PAYMENT_IN_PROCESS`. Dos pestañas a la vez, o cerrar la pestaña del banco antes de volver a BRS y pagar de nuevo, aún pueden cobrar doble (no se distingue de un checkout abandonado): queda en el log como "pagada DOS veces" y se devuelve a mano.
- Super-admin descarga sin pagar.
- **Licenciatarios** (`BRAND_REQUIRE_PAID_EVALUATION=false`): la opción **no aparece** salvo `BRAND_PRESENTATION=true`, y ahí es sin costo.

### Flujo de `/evaluator/reports`
Paso 1, la evaluación (con "Combinar con otras" plegado); paso 2, tres secciones que se abren **en su sitio** (informe organizacional, informe individual, presentación), cada una con sus opciones y **su propio botón**. La vista previa y el pago de la presentación van dentro de su sección, no en un modal: antes el producto se elegía arriba, el botón cambiaba abajo y la vista previa tapaba todo, y nadie sabía qué estaba descargando. Tocar una sección sin evaluación elegida la recuerda, lleva al selector y se abre sola al elegir.

### Vista previa antes de pagar
`GET /api/payments/presentation?evaluationId=&evaluationIds=12,15` devuelve el estado y **solo la portada** (`coverContent()`, la misma que usa el archivo). Las demás diapositivas son imágenes **ya borrosas** de una presentación de ejemplo con datos ficticios (`frontend/public/presentacion-muestra/`), no las de la empresa con un filtro CSS: ese desenfoque se quita desde el navegador y regalaría los resultados. La pantalla lo aclara. `CoverSlide` en `PresentationPreview.tsx` copia a mano el diseño de `coverSlide()`: al cambiar uno hay que cambiar el otro.

### Modal de novedad con video
`frontend/components/NovedadModal.tsx`, en el menú del evaluador: sale sola una vez por persona al entrar (localStorage `brs_novedades_vistas_<userId>`), se cierra con la X, Escape, "Ahora no" o tocando afuera. No le sale a quien no tiene evaluaciones ni donde la presentación está apagada. Se vuelve a ver desde "Ver video corto" en Reportes. Para otra novedad: video nuevo en `public/novedades/` y un `id` **nuevo**. El video es la pantalla real grabada en local con datos inventados; si cambia la pantalla, se regraba con el mismo nombre.

### Gotchas de pptxgenjs
- **Versión 3.12, no 4.x.** La 4 carga `node:fs` con `import()` dinámico y revienta dentro de Jest ("A dynamic import callback was invoked without --experimental-vm-modules").
- Los **márgenes de celda de tabla van en pulgadas**; un `8` pensado como puntos son 8 pulgadas y la tabla ocupa toda la diapositiva.
- Los colores van **sin `#`**.
- **No quita caracteres de control.** Uno solo en el nombre de la empresa (pegado desde Word) deja un `.pptx` con XML inválido que PowerPoint no abre, y el servidor responde 200 igual. `cleanDeep()` limpia los textos escritos por personas antes de armar nada.
- `write({ outputType: 'nodebuffer' })` **ignora `compression`**; la ruta usa `stream({ compression: true })` (el archivo pesa ~5 veces menos: cada gráfica embebe su hoja de datos).
- El **logo** del evaluador (`users.logo_image`, data URL) se mide a mano (`imageSize()`) para encajarlo sin deformar; si no es PNG/JPEG legible, la portada sale sin logo en vez de fallar.

> La vista previa durante el desarrollo se hizo con LibreOffice (`soffice --headless --convert-to pdf`). Si se cambia una diapositiva, abrirla también en PowerPoint real: el ajuste automático de texto (`fit: 'shrink'`) no se comporta idéntico.

### Archivos
- `backend/utils/presentation-pptx.js` — `buildOrganizationalPresentation(payload)`, `buildHeadline()`, `rankInterventionPlan()`
- `backend/routes/reports.js` — `loadOrganizationalData()` + `POST /presentation`
- `backend/tests/presentation-pptx.test.js`, `backend/tests/presentation-purchase.test.js`
- `backend/migrations/20261231000001_add_presentation_purchases.js` — `payments.kind`, `payments.presentation_key`
- `backend/utils/report-access.js` — permisos, pruebas sin pagar y compra (compartido con el informe y el checkout)
- `backend/routes/payments.js` — `GET /presentation`, `POST /presentation/checkout`
- `frontend/components/PresentationPreview.tsx`, `NovedadModal.tsx`
- `frontend/components/ReportGenerator.tsx` — las tres secciones de Reportes; en la de la presentación, vista previa, pago y descarga

## SISTEMA DE UI - FLOWLAYOUT

### Arquitectura de Layouts
La UI usa dos sistemas de layout:

1. **FlowLayout** (`frontend/components/FlowLayout.tsx`) — Layout principal Typeform-style
   - Header minimalista: back button + logo centrado + avatar/logout
   - Dos modos según `maxWidth`:
     - **Hub** (`maxWidth="3xl"`): Fondo gradiente `from-slate-50 to-blue-50`, contenido centrado
     - **Data** (`maxWidth="full"`): Fondo neutro `bg-gray-50`, padding amplio `px-6 lg:px-10`
   - Auth check automático (redirige a login si no hay token)

2. **Layout** (`frontend/components/Layout.tsx`) — Sidebar legacy (solo participantes)

### Componentes Flow
- **FlowOption** — Card con letra (A, B, C...), icono, título, descripción, badge, arrow. Para menús hub
- **FlowQuestion** — Título de pregunta con greeting estilo Typeform
- **FlowStats** — Barra de estadísticas compactas (4 valores)
- **useFlowKeyboard** — Hook: presionar A-Z navega a la opción correspondiente

### Pantalla de aplicación de cuestionarios (participante)
`frontend/pages/participant/evaluation/[token].tsx` — vista full-screen "una pregunta = una pantalla".
No usa FlowLayout ni ParticipantLayout: es un contenedor propio de tres zonas fijas.

- **Estructura**: contenedor `flex flex-col overflow-hidden` con alto de viewport; `<header>` (salir + nombre + `N / total` + barra de progreso), `<main>` con el scroll (`flex-1 overflow-y-auto`) y `<footer>` con el CTA. Header y footer NO usan `sticky`: `globals.css` tiene `overflow-x: hidden` en `html/body`, lo que rompe `position: sticky`. El scroll vive dentro de `<main>`.
- **Alto del viewport**: `h-[100dvh]` como base + `style={{height: visualViewport.height}}`. En iOS el teclado no encoge `100dvh`; sin la medida de `visualViewport` el botón "Continuar" queda tapado por el teclado.
- **Progreso**: la barra refleja la **posición** (`índice / total`), no el % de respuestas guardadas. Con la ficha pre-llenada por el evaluador ambos números no coinciden y el % se leía como bug.
- **Pregunta anclada arriba** (`items-start`), no centrada: con centrado vertical el título salta de posición entre preguntas de distinta altura.
- **CTA único** (`handleContinue`): avanza, o finaliza en la última. Si al finalizar faltan respuestas, salta a la primera pendiente con un toast en vez de quedarse bloqueado sin explicación.
- **Rama demográfica vs escala**: se decide por `questionnaire.campos` (el cuestionario), no por el campo. Un campo de ficha sin `tipo` ni `opciones` caía antes en el render de escala Likert.
- Campos de opciones: ≤ 12 opciones → tarjetas de un toque; > 12 → `<select>` nativo. El umbral era 8, y con eso **"Último nivel de estudios" (12 opciones) era el único campo de la ficha que caía en el desplegable nativo**: en pantallas chicas el popup se corta y las últimas opciones (Carrera militar / policía, Posgrado incompleto/completo) parecían no existir. Hoy los 10 campos con opciones de la ficha se pintan igual.

### Patrón de uso
```tsx
// Hub (dashboard): centrado con gradiente
<FlowLayout showBack={false}>
  <FlowQuestion greeting="Hola, user" question="Que deseas hacer?" />
  <FlowOption letter="A" title="Empresas" href="/evaluator/companies" badge="3 empresas" />
  <FlowStats items={[{label: 'Empresas', value: 3}]} />
</FlowLayout>

// Data page: full width con bg neutro
<FlowLayout backHref="/evaluator/dashboard" backLabel="Volver al menu" maxWidth="full">
  <table>...</table>
</FlowLayout>
```

## NAVEGACIÓN POR ROL

### Admin
- Dashboard (hub) → `/admin/dashboard`
- Empresas → `/admin/companies`
- Usuarios → `/admin/users`

### Evaluador
- Dashboard (hub) → `/evaluator/dashboard`
- Empresas → `/evaluator/companies` (CRUD con ownership)
- Evaluaciones → `/evaluator/evaluations` (selector de empresa al crear)
- Participantes → `/evaluator/participants`
- Resultados → `/evaluator/results`
- Dashboard Resultados → `/evaluator/results-dashboard`
- Dashboard Organizacional → `/evaluator/organizational-dashboard`
- Reportes → `/evaluator/reports`
- Pagos → `/evaluator/payments` (pruebas pendientes + checkout Wompi; retorno en `/evaluator/payments/result`)

### Participante
- Dashboard → `/participant/dashboard`
- Cuestionarios → `/participant/questionnaires`
- Mis Resultados → `/participant/results`

### Público
- Puerta general del participante → `/acceso` (entra con el número de documento)

### Auth
- Login → `/auth/login`
- Registro → `/auth/register` (auto-registro de evaluadores)

## COMANDOS

```bash
# Desarrollo local
cd backend && npm run dev    # Backend en puerto 5000
cd frontend && npm run dev   # Frontend en puerto 3000

# Build producción
npm run build                # Build frontend + backend

# Migraciones (corren auto en el deploy via npm start)
cd backend && npm run db:migrate    # Aplicar migraciones pendientes
cd backend && npm run db:rollback   # Revertir última migración

# Deploy (auto-deploy en push a main)
git push origin main

# Verificar deploy
~/bin/doctl apps list-deployments 420e1df4-744a-4442-a9b9-87c8b8603eb7 --format ID,Phase,Progress

# Ver logs
~/bin/doctl apps logs 420e1df4-744a-4442-a9b9-87c8b8603eb7 --type run    # Runtime
~/bin/doctl apps logs 420e1df4-744a-4442-a9b9-87c8b8603eb7 --type build --deployment <id>   # Build
~/bin/doctl apps logs 420e1df4-744a-4442-a9b9-87c8b8603eb7 --type deploy --deployment <id>  # Migraciones + arranque
```

## DEPENDENCIAS CLAVE

### Backend
- express, cors, helmet, morgan
- knex + pg (PostgreSQL con SSL)
- bcrypt, jsonwebtoken (auth)
- pdfkit (reportes PDF, requiere `bufferPages: true`)
- pptxgenjs 3.12 (presentación de PowerPoint del informe organizacional)
- express-rate-limit

### Frontend
- next, react, react-dom
- typescript, tailwindcss
- @heroicons/react, lucide-react
- react-hot-toast
- recharts (gráficos)
- react-hook-form, @hookform/resolvers, yup (validación formulario registro)

## NOTAS TÉCNICAS IMPORTANTES

1. **SSL de DB**: Conexión usa `ssl: { rejectUnauthorized: false }` - requerido por DigitalOcean managed DB.
2. **knexfile.js SSL gotcha**: El campo `ssl` debe ir DENTRO del objeto `connection`, no como hermano. Si está como hermano, `pg` lo ignora y el connect falla con `no pg_hba.conf entry … no encryption`. La config de `production` tenía este bug y rompía el `knex migrate:latest` en arranque.
3. **API URL en frontend**: `config/api.ts` usa URL relativa en browser (mismo origen), `localhost:5000` en SSR. Variable `NEXT_PUBLIC_API_URL` para override.
4. **PDFKit bufferPages**: SIEMPRE usar `bufferPages: true` al crear PDFDocument si se necesitan footers con `switchToPage()`.
5. **Resultados pre-calculados**: Los reportes PDF leen de la tabla `results` (pre-calculados), no recalculan.
6. **Deploy time**: ~15 minutos en DigitalOcean. `doctl` a veces retorna exit code 1 pero output es válido.
7. **Frontend export**: Next.js en modo `output: 'export'` (estático). No soporta API routes del lado frontend ni SSR.
8. **Ownership filtering**: Todas las rutas de evaluador usan `getOwnedCompanyIds(req.user.userId)` → `whereIn('company_id', ownedIds)` para aislar datos entre evaluadores.
9. **FlowLayout maxWidth**: Hub pages usan `"3xl"` (gradiente), data pages usan `"full"` (bg-gray-50 neutro). No mezclar — las cards blancas se ven mal sobre gradiente en full-width.
10. **Font ibrand**: Cargada via `@font-face` en `globals.css` desde `frontend/public/fonts/ibrand.otf`. Clase Tailwind: `font-ibrand` (configurada en `tailwind.config.js`).
11. **audit_logs columnas**: La tabla en producción usa `table_name`, `record_id`, `old_values`, `new_values` (NO `entity_type`/`entity_id`/`details`). Hay endpoints viejos con los nombres equivocados que fallan el insert silenciosamente y devuelven 500 al usuario aunque la operación principal sí completó. Buscar en logs por `column "details"` para detectarlos.
12. **El Brief COPE se responde DESPUÉS de completada la batería**. `coping` no cuenta para marcar el PE como `completed` (solo ficha/intralaboral/extralaboral/estrés), pero el hub lo sigue ofreciendo (si la evaluación lo aplica — ver *Brief COPE opcional*). El guard de `POST /:token/responses` bloqueaba por estado del PE, así que quien dejaba el COPE de último perdía sus 28 respuestas con un 409 que el frontend mostraba como "revisa tu conexión". Ahora el 409 es **por cuestionario**: se puede terminar uno que nunca se terminó, no rehacer uno ya completado. El webhook de finalización solo se emite en la transición, para no re-notificar al guardar el COPE tardío.
13. **Deriva de esquema: `coping` en las CHECK constraints**. El Brief COPE se añadió a la app pero la constraint de `responses`/`results` solo se amplió A MANO en la base de BRS principal. Toda base creada desde migraciones (shaddai y cualquier licenciatario nuevo) se quedó sin `coping`, así que el participante perdía sus 28 respuestas con un 500 al guardar. Corregido en la migración `20260731000002`. **Antes de entregar una instancia nueva, diffear el esquema real contra el que producen las migraciones** — este no tiene por qué ser el único caso.
14. **Tablas con scroll fijo**: Para tablas largas, usar `<div className="overflow-auto h-[calc(100vh-260px)] min-h-[300px]">` con `<thead className="sticky top-0 z-10 bg-gray-50 shadow-sm">`. `max-h-[Nvh]` permite que la página crezca y deja el scrollbar fuera del viewport.
15. **Paginación con `LIMIT/OFFSET` necesita un ORDER BY único**: `participants.created_at` NO es único — una importación de Excel inserta cientos de filas con el mismo timestamp (en shaddai ~700 comparten uno solo). Ante empates Postgres no garantiza orden estable entre consultas, y el frontend pide las páginas **en paralelo**: las páginas se solapaban, de 945 filas traídas llegaban 821 participantes distintos (124 repetidos, otros 124 invisibles). Siempre desempatar con `.orderBy('<tabla>.id', 'desc')`.
16. **Redacción del token en los logs, caso `/validate`**: `redactAccessToken()` en `server.js` tapaba el primer segmento después de `/participant-access/`, pero en `GET /api/participant-access/validate/<token>` ese segmento es `validate` y el token quedaba **en claro** en los logs de producción. Es la primera llamada que hace toda persona al abrir su batería, así que con la puerta general serían cientos de tokens vivos impresos. Corregido con una regla propia para `/validate/`. Al agregar rutas nuevas con el token en otra posición, revisar esa función.
18. **"Campaña en curso / finalizada" se decide por la fecha de cierre**, no por `evaluations.status`: en la práctica ninguna evaluación pasa a `completed` (no hay botón para cerrarla; en dic-2026 las 495 de las dos instancias estaban `active`). El selector de evaluación de `/evaluator/participants` las agrupa con `campanaFinalizada()`: finalizada si `end_date` ya pasó; el día del cierre y sin fecha cuentan como en curso. Para reabrir una campaña basta con mover su fecha de cierre.
17. **La `key` de una fila de participante es (participante, evaluación), no el id**: un participante puede estar en dos evaluaciones y el JOIN devuelve una fila por cada una. Con `key={p.id}` duplicada, React deja **filas fantasma** en el DOM al filtrar — la tabla mostraba 125 filas mientras el contador decía "1 resultado(s)", que se lee como "el buscador no filtra".

## ESTADO DEL PROYECTO

### Completado
- [x] Extracción completa de 282 preguntas del documento oficial
- [x] Baremos oficiales (Tablas 29-34 del Ministerio) - 45 dimensiones, 10 dominios
- [x] Motor de cálculo con fórmula oficial BRS
- [x] API REST completa (11 módulos de rutas)
- [x] Base de datos PostgreSQL desplegada en DigitalOcean
- [x] Autenticación JWT con roles (admin, evaluator, participant)
- [x] Frontend completo con 20+ páginas
- [x] CRUD de empresas y usuarios (admin)
- [x] Gestión de evaluaciones y participantes (evaluador)
- [x] Aplicación de cuestionarios con progreso (participante)
- [x] Cálculo de resultados con clasificación automática
- [x] Visualización de resultados por dimensión y dominio
- [x] Dashboard de resultados individuales y organizacionales
- [x] Generación de reportes PDF individuales y organizacionales
- [x] **Presentación de PowerPoint del informe organizacional** — `.pptx` con gráficas editables y notas del orador, generado con los mismos cálculos del PDF
- [x] Desplegado en producción (DigitalOcean App Platform)
- [x] Corrección mapeo ítems-dimensiones según Tabla 23 oficial (Forma A, B, Extralaboral)
- [x] Implementación de ítems invertidos (Tablas 21, 22, 11)
- [x] Factores de transformación oficiales (Tablas 25, 26, 14)
- [x] Baremos duales extralaborales (Tabla 17 jefes / Tabla 18 auxiliares)
- [x] Baremos oficiales de estrés con puntuación ponderada (Tabla 4, Tabla 6)
- [x] Puntajes totales: intralaboral (Tabla 33), extralaboral, estrés
- [x] **Modelo SaaS multi-empresa** — evaluadores se auto-registran, crean y gestionan múltiples empresas
- [x] **Auto-registro de evaluadores** — `/auth/register` sin empresa obligatoria
- [x] **Ownership-based filtering** — `companies.created_by` + `getOwnedCompanyIds()` para aislamiento
- [x] **CRUD empresas por evaluador** — `/evaluator/companies` con verificación de ownership
- [x] **Selector de empresa al crear evaluación** — dropdown con empresas propias
- [x] **UI Typeform-style** — FlowLayout con hubs (dashboards) y data pages (tablas full-width)
- [x] **Componentes Flow** — FlowOption, FlowQuestion, FlowStats, useFlowKeyboard
- [x] **Font personalizado ibrand** — branding consistente en header
- [x] **Importación masiva por Excel** — detector header-aware tolerante a layouts no estándar (acepta texto o numérico, salta columnas filtro)
- [x] **Modal de previsualización** — flujo select → preview → result antes de persistir
- [x] **Sistema de migraciones Knex** — auto-aplicación en arranque del container
- [x] **Constraint de email per-empresa** — `participants.email` único por `(company_id, email)` para que múltiples empresas importen los mismos documentos
- [x] **Tabla de participantes con scroll fijo** — `h-[calc(100vh-260px)]` + sticky header
- [x] **Integración server-to-server** — `POST /api/integration/participant` (auth `X-Api-Key`, idempotente por `externalRef`) + webhook `evaluation.completed` firmado con HMAC
- [x] **Auto-redirect de retorno desactivado** — el participante ya no es redirigido a la app externa al terminar; se queda en la pantalla de éxito de BRS (webhook sigue notificando)
- [x] **Versión en inglés por participante** — `demographic_data.language`; la batería oficial, el consentimiento y las pantallas del participante en inglés, guardando exactamente lo mismo que en español (COPE y SOFI-SM no se le ofrecen a quien responde en inglés)
- [x] **Brief COPE opcional por evaluación** — `evaluations.include_coping` decide si la campaña aplica el COPE-28; si no, el participante no lo ve y su sección no sale en el informe
- [x] **SOFI-SM (fatiga laboral) opcional por evaluación** — la "prueba SOFI" del contrato con Shaddai; `evaluations.include_sofi` (default apagado), escala 0-10, SSM-Index con la tabla de cortes de los autores
- [x] **Socialización en video** — video obligatorio antes del consentimiento (opt-in por instancia, `SOCIALIZATION_VIDEO`; hoy Shaddai), con registro de quién lo vio completo validado contra el reloj del servidor
- [x] **Consentimiento informado del participante** — pantalla bloqueante antes del menú, en todas las instancias; registro de aceptación/rechazo con IP y snapshot del texto; editable por evaluación
- [x] **Co-marca por empresa** — `companies.logo_url` pinta el logo de la empresa junto al de la plataforma en la pantalla del participante (hoy: REGIS en Universidad Manuela Beltrán); sin UI todavía, se asigna por SQL
- [x] **Puerta general de acceso** — enlace único `/acceso` donde el participante entra con su número de documento, sin repartir enlaces individuales; límite de intentos fallidos por IP que se reinicia con cada acierto
- [x] **Pago por prueba con Wompi** — el evaluador elige las pruebas sin pagar, paga el total en el Web Checkout y al aprobarse (webhook firmado + verificación directa contra Wompi) quedan marcadas como pagadas y liberan informes/exportación; el interruptor manual del admin (`evaluations.paid`) sigue vigente
- [x] **Verificación facial del participante** (AWS Rekognition, opt-in por instancia vía `FACE_VERIFICATION_ENABLED`, hoy solo `brs-shaddai`) — auto-enrolamiento + verificación bloqueante, guard en el backend, bitácora de intentos y reinicio desde la UI del evaluador

### Pendiente
- [ ] Tests unitarios y de integración
- [ ] Exportación de datos a Excel/CSV
- [ ] Notificaciones por email a participantes
- [ ] Dashboard admin con métricas del sistema
- [ ] Corregir endpoints que usan columnas viejas de `audit_logs` (`PUT /participants/:id`, `POST /responses/`, etc.)

## REFERENCIAS

- **Documento oficial**: https://dtalero78.github.io/bsl-presentacion/todos-brs-unificado.html
- **Marco legal**: Resolución 2646 de 2008
- **Validación**: Pontificia Universidad Javeriana - Ministerio de la Protección Social
