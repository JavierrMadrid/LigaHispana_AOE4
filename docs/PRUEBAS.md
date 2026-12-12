# Pruebas y ensayo general

> **Este documento no es el plan del proyecto.** El estado del trabajo sigue en las
> issues de GitHub. Esto es el cuaderno operativo de pruebas: qué se prueba, con qué
> datos, qué se ha ejecutado y por dónde se retoma la siguiente sesión.
>
> Se actualiza **al cerrar cada sesión**, en el mismo diff, con el estado de los
> bloques, el registro de la sesión y los defectos abiertos.

**Última actualización:** 2026-12-06 · **Sesión:** S0 · **Rama:** `v1.5` · **Commit:** `85ee7e9` · **Árbol:** cambios sin commitear (trabajo en curso; no tocar)

---

## Dónde se quedó

| Campo | Valor |
|---|---|
| Última sesión cerrada | **S0 · Plan y línea base** (2026-12-06) |
| Siguiente sesión | **S1 · Arnés, estático, contrato de API y datos** |
| Primer comando de S1 | `npm ci && npm run lint && npm test && npm run build` |
| Decisión pendiente | Aprobar la instalación de `@playwright/test` y `@axe-core/playwright` como `devDependencies` |
| Bloqueo conocido | La salida a Internet de este equipo devuelve una página de aviso para `laligahispana.es` y `aoe4world.com`; la verificación real de producción y de la API de AoE4World se hace desde otro equipo o con el navegador real |
| Bloqueo conocido | Los scripts que usan Prisma en Node fallan con Node 26.13.0 y con Node 22.23.5; funcionan con **Node 22.22.0** exacto |
| Hallazgo S0 | PRU-001 corregido (el verificador esperaba 119/2276/2932 y el catálogo da 152/2603/3292) y PRU-002 corregido (`docs/MODELO-DATOS.md` decía 14 tablas y que los objetos no estaban aplicados) |

### Estado por bloques

| Bloque | Casos | Estado | Sesión | Siguiente |
|---|---|---|---|---|
| EST Estático | EST-01…EST-13 | En curso (6/13) | S0 | S1 |
| UNIT Unitarias | UNIT-01…UNIT-18 | En curso (15/18) | S0 | S1 |
| API Contrato | API-01…API-39 | Pendiente | — | S1 |
| DAT Datos | DAT-01…DAT-40 | En curso (5/40) | S0 | S1 |
| PUB Web pública | PUB-01…PUB-31 | Pendiente | — | S2 |
| ADM Panel | ADM-01…ADM-26 | Pendiente | — | S3 |
| OVL Overlay | OVL-01…OVL-10 | Pendiente | — | S3 |
| LOAD Carga | LOAD-01…LOAD-11 | Pendiente | — | S5 |
| PERF Rendimiento | PERF-01…PERF-08 | Pendiente | — | S5 |
| SEC Seguridad | SEC-01…SEC-21 | Pendiente | — | S5 |
| RES Resiliencia | RES-01…RES-14 | Pendiente | — | S5 |
| UX Accesibilidad | UX-01…UX-15 | Pendiente | — | S2 y S5 |
| OPS Operación | OPS-01…OPS-15 | Pendiente | — | S6 |

### Retomar en tres pasos

1. Leer la tabla **Estado por bloques** y la última fila del **Registro de sesiones**.
2. Ejecutar el **Preflight** de la sesión que toca (sección 2.3) y anotar el commit y el estado del árbol.
3. Abrir el bloque pendiente, ejecutar sus casos y actualizar estado, evidencia y defectos. Al cerrar, añadir la fila de sesión y cambiar **Dónde se quedó**.

---

## 1. Objetivo y alcance

### 1.1 Objetivo

Llegar a la primera edición oficial con evidencia de que:

- la web pública funciona en escritorio y móvil, con datos reales y con datos vacíos o degradados;
- la inscripción, la aprobación, la sincronización, la puntuación, los objetivos, los objetos, las alertas y el overlay hacen lo que dicen los documentos;
- el panel de administración no permite lo que no debe permitir y deja rastro de lo que hace;
- la web aguanta el volumen y la concurrencia razonables del día del torneo;
- hay un ensayo general completo y un runbook para el día D.

### 1.2 Dentro del alcance

| Área | Qué incluye |
|---|---|
| Web pública | Portada, partidas, objetivos, puntuación, historial, objetos, reglas, participar, noticias, detalle de jugador, overlay, login |
| Panel | Participantes, historial, alertas, actuaciones, objetos, acciones, noticias, administración (edición, fechas, puntuación, eventos, inscripciones, donaciones, avisos, admins) |
| API | `/api/v0/*`, `/api/cron/sync`, `/api/sync`, Discord, `/auth/confirm`, informe de alertas |
| Datos | Esquema, RLS, índices, idempotencia, limpieza, volumen, recuperación |
| Procesos | Sincronización, puntuación, objetivos, objetos, alertas, streams, Discord, cron |
| No funcional | Rendimiento, carga, accesibilidad, responsive, seguridad, resiliencia, observabilidad |
| Operación | Despliegue, variables, backup, rollback, ensayo general, día del torneo |

### 1.3 Fuera del alcance

- Cambiar reglas de negocio o de puntuación: se prueban las que hay; si fallan, se abre issue.
- Probar la aplicación móvil de AoE4World o el juego.
- Emulador de Android: **no se arranca** (regla del equipo; 12 GB de RAM).
- Escrituras en producción: producción es **solo lectura**. Ni `db:push`, ni `db:cron`, ni acciones de admin, ni inscripciones reales.
- Carga agresiva contra producción o contra Supabase: la carga se hace en local.
- Cambiar el stack sin aprobación: la única dependencia nueva prevista es el arnés E2E.

### 1.4 Criterios de salida (go/no-go)

| Gate | Criterio |
|---|---|
| G1 Código | `lint`, `build` y `test` en verde; sin defectos S1 abiertos |
| G2 Datos | `db:check` = 0; RLS comprobada; edición, ventana, países y cron configurados |
| G3 E2E | Todos los casos PUB, ADM y OVL críticos en `Pasa`; los no críticos, con aceptación escrita |
| G4 Rendimiento | Umbrales de la sección 8 cumplidos o mitigación aprobada |
| G5 Seguridad | Sin hallazgos críticos ni altos abiertos |
| G6 Operación | Backup verificado, monitorización activa, rollback probado, runbook leído |
| G7 Comunicación | Avisos de Discord probados, noticias publicadas, inscripción en el estado previsto |

Un solo gate rojo impide el go. La decisión y su justificación se anotan en la tabla de **Go/no-go**.

---

## 2. Entornos y reglas de seguridad

| Entorno | Base de datos | Auth | Uso en pruebas |
|---|---|---|---|
| Local con Postgres efímero | `postgres:17-alpine` en Docker | Supabase Auth de desarrollo | E2E, datos, carga, destructivo |
| Local con Supabase de desarrollo | Proyecto de desarrollo | Supabase Auth de desarrollo | Integración con Supabase, RLS, Auth real |
| Preview | Supabase de desarrollo | Supabase Auth de desarrollo | Humo de despliegue, solo lectura |
| Producción | Supabase de producción | Supabase Auth de producción | **Solo lectura**, humo final |

### 2.1 Reglas duras

- `.env.local` apunta a **desarrollo**. No se copian credenciales de producción al equipo.
- Ninguna prueba escribe en producción. Si una prueba necesita escribir, va contra el Postgres local o, como máximo, contra el proyecto de desarrollo.
- No se ejecuta `npm run db:cron` contra desarrollo.
- No se ejecuta `npm run sync` sin `AOE4WORLD_MOCK=1` y una base aislada: con `.env.local` sale a la API real, gasta cuota y escribe datos.
- `verify:sync -- --db` pone temporalmente en `PENDING` a todos los aprobados: solo contra una base local o clonada, nunca contra la de desarrollo compartida.
- No se commitean secretos, capturas con datos personales ni `.env*`.
- Los datos de prueba llevan rangos reservados: `90000001–90000010` (mock), `92000001–92000010` (rivales del mock), `99000001–99000128` (volumen sintético).
- Toda prueba destructiva guarda antes el estado que necesita restaurar y lo restaura en un `finally` o al cerrar la sesión.
- No se arranca el emulador de Android.

### 2.2 Limitaciones del equipo de pruebas

| Limitación | Efecto | Mitigación |
|---|---|---|
| Node local 26.13.0 | Los scripts con Prisma WASM fallan: `The loaded wasm module was unexpectedly undefined or null` | Ejecutar scripts de BD con `npx -y -p node@22.22.0 -c './node_modules/.bin/tsx ...'` |
| Node 22.23.5 | También falla con el cargador actual | Usar exactamente **22.22.0**; la CI solo hace lint/build/test y no le afecta |
| Salida a Internet interceptada | `laligahispana.es` y `aoe4world.com` devuelven una página de aviso con certificado `core1.netops.test` | Datos con `AOE4WORLD_MOCK=1`; producción con navegador real o desde otro equipo |
| Supabase Free | 100.000 consultas/día compartidas; la carga puede agotarlas | Carga contra Postgres local; en Supabase, solo humo y lectura |
| 12 GB de RAM | El emulador y muchas pestañas de navegador compiten por memoria | Playwright con 2 workers; cerrar servidores y contenedores al terminar |
| Cloudflare Free (10 ms CPU) | La carga local no reproduce el límite del Worker | Medir local y revisar Workers Logs/analytics tras el despliegue |
| Recálculo con muchas partidas | `recomputeScores()` tarda 5,9 s con 6.100 partidas y tiene timeout de 60 s; con 20.000 puede abortar | LOAD-10; trocear escrituras y medir antes del torneo |
| `Match.rawJson` completo | 16,4 MB con 6.100 partidas; a 20.000 crece mucho y el Worker tiene poca memoria | LOAD-11; valorar poda o límite de ventana |
| `/api/cron/sync` sin candado global | Puede solaparse con `/api/sync` o `syncNow` | API-35; usar una sola vía en producción o añadir candado |
| `verify:sync -- --db` cambia aprobados a `PENDING` | Puede romper una base compartida | Ejecutarlo solo en local/clonada, nunca en la de desarrollo compartida |
| `npm run sync` sale a la API real | Gasta cuota y escribe datos reales | Usar `mock:tournament` o una base aislada; no lanzarlo a la ligera |
| Discord | Una sola URL de interacciones por aplicación; los Preview no reciben botones | Probar interacciones contra el bot de desarrollo o producción con autorización |

### 2.3 Preflight obligatorio de cada sesión

```bash
git status --short
git rev-parse --short HEAD
node -v
npm run lint
npm test
npm run build
npm run db:check
```

Anotar en el registro: commit, rama, versión de Node, resultado y hora. Si `db:check` no da 0, no se ejecutan pruebas de datos hasta resolverlo.

---

## 3. Datos de prueba

### 3.1 Conjuntos

| ID | Nombre | Cómo se obtiene | Para qué |
|---|---|---|---|
| D0 | Base de desarrollo actual | `.env.local` | Lectura realista, humo, comparación |
| D1 | Mock determinista | `npm run mock:tournament` | E2E feliz, objetivos, objetos, overlay |
| D2 | Vacío | Postgres local recién creado | Estados vacíos y mensajes |
| D3 | Volumen sintético | `scripts/test-data.ts` (a crear en S1) | Rendimiento, paginación, índices |
| D4 | Degradado | `DATABASE_URL` inválida o Postgres parado | Resiliencia y estados de error |
| D5 | Ensayo de edición | Edición nueva en local + inscripción real de prueba | Ensayo general |
| D6 | Producción | Solo lectura | Humo final |

### 3.2 Estado de D0 a fecha de S0

| Métrica | Valor |
|---|---|
| Participantes | 13, todos `APPROVED` |
| Partidas | 6.100 |
| Filas de `PlayerScore` | 26 (dos versiones de ruleset) |
| Eventos de progreso | 1.689 |
| Eventos de objetivo | 124 |
| Alertas | 58 |
| Objetos | 2 |
| Noticias | 1 |
| Claves de `Setting` | 38 |
| Ruleset | versión 4, ventana 2026-11-05 → 2026-11-30, 2 puntos por victoria, 122 objetivos activos |
| Inscripción | interruptor abierto, fecha de cierre 2026-10-05 (ya pasada: se pinta cerrada) |
| Última pasada del sync | 2026-11-30T16:37Z (más de 20 min: la salud del sync figura obsoleta) |
| Variables ausentes en `.env.local` | `CRON_SECRET`, `RATE_LIMIT_SALT`, `TURNSTILE_SECRET_KEY`, `DISCORD_*`, `YOUTUBE_API_KEY`, `TWITCH_*`, `AOE4WORLD_MOCK` |
| Efecto de esas ausencias | Bearer del cron desactivado, sal de rate limit pública, Turnstile saltado, Discord/YouTube degradados, Twitch sin credenciales y `npm run sync` saldría a la API real |

No se usa D0 para pruebas destructivas. Para eso se clona a Postgres local o se usa D1.

### 3.3 Arnés local recomendado

```bash
# Postgres efímero
docker run --rm -d --name lh-test-db \
  -e POSTGRES_PASSWORD=lh_test \
  -p 127.0.0.1:55432:5432 postgres:17-alpine

export TEST_DATABASE_URL="postgresql://postgres:lh_test@127.0.0.1:55432/postgres"

# Schema (Prisma CLI no usa el WASM del cliente; vale Node 26)
DATABASE_URL="$TEST_DATABASE_URL" npx prisma db push

# Semilla: países, edición, ventana, reglas, mock y usuarios de prueba
DATABASE_URL="$TEST_DATABASE_URL" SUPERADMIN_EMAIL=superadmin-pruebas@example.test \
  npx -y -p node@22.22.0 -c './node_modules/.bin/tsx --import ./scripts/prisma-wasm-node.mjs --conditions=react-server scripts/test-seed.ts'

# Servidor de pruebas
DATABASE_URL="$TEST_DATABASE_URL" SUPERADMIN_EMAIL=superadmin-pruebas@example.test \
  AOE4WORLD_MOCK=1 npm run dev
```

`scripts/test-seed.ts` y `scripts/test-data.ts` son entregables de S1. Hasta que existan, la semilla es `npm run mock:tournament` sobre una ventana que cubra la epoch del mock (2026-09-24).

### 3.4 Limpieza

| Comando | Qué borra |
|---|---|
| `npm run mock:clean` | Los 10 jugadores del mock y sus cursores; **no** restaura el cursor global, `sync.lastRun` ni `scoring.*` |
| `npm run simulate:clean` | El manifiesto `simulation.roster` y lo que creó; tampoco restaura `sync.lastRun` ni `scoring.*` |
| `scripts/test-data.ts --clean` | El rango sintético 99000001–99000128 |
| `docker rm -f lh-test-db` | Toda la base local |
| Restauración de `Setting` | Claves guardadas antes de una prueba (ruleset, edición, ventana, inscripción, donaciones); tras `mock:clean` o `simulate:clean`, ejecutar `npm run score` |

Antes de cualquier prueba destructiva: `pg_dump` de las tablas afectadas o del `public` completo a `test-results/.../backup.sql`, y comprobar que el dump se puede restaurar.

---

## 4. Herramientas y arnés

| Capa | Herramienta | Estado |
|---|---|---|
| Unitarias | Vitest (`npm test`) | Ya existe: 77 ficheros, 1.812 tests |
| Estático | ESLint + `next build` + `tsc --noEmit` | Ya existe (lint/build); `tsc` se añade al preflight |
| Datos/BD | Prisma + scripts `verify:*`, `mock:*`, `simulate:*` | Ya existe |
| E2E | Playwright + `@axe-core/playwright` | **A añadir** en S1 (`devDependencies`) |
| Carga | k6 en Docker o `ab` | `ab` ya está; k6 se descarga como imagen |
| Rendimiento web | Lighthouse con el Chromium de Playwright | A instalar en S1 |
| Capturas | Playwright `screenshot`/`video`/`trace` | Incluido en Playwright |
| SQL | `EXPLAIN (ANALYZE, BUFFERS)` con Prisma o `psql` del contenedor | Disponible |
| Navegador real | Herramienta `browse` o el navegador del usuario | Para humo de producción |

### 4.1 Decisiones que requieren aprobación

| Decisión | Motivo | Alternativa |
|---|---|---|
| Añadir `@playwright/test` y `@axe-core/playwright` | E2E repetible, accesibilidad automatizada y capturas | Solo navegador manual, no repetible |
| Añadir `scripts/test-seed.ts` y `scripts/test-data.ts` | Datos deterministas y volumen sin tocar Supabase | Usar `mock:tournament` y SQL a mano |
| Añadir un job de CI E2E | Evitar regresiones después del torneo | Ejecución manual antes de cada release |

Sin aprobación, S1 se limita a estático, API con `curl`, datos con scripts existentes y navegación manual.

### 4.2 Convenciones de evidencia

- Directorio local: `test-results/<AAAA-MM-DD>-S<n>/<bloque>/`.
- Nombres: `<ID>-<slug>.png`, `<ID>.json`, `<ID>-trace.zip`.
- Cada fallo lleva: caso, esperado, obtenido, pasos, evidencia y issue.
- `test-results/` se añade a `.gitignore` en S1; no se versiona.
- Los datos personales se tapan en capturas y logs.

---

## 5. Estrategia por niveles

| Nivel | Qué comprueba | Herramienta | Cuándo |
|---|---|---|---|
| N0 Estático | Tipos, lint, build, schema, enlaces, contrato OpenAPI | ESLint, tsc, build, db:check | Cada sesión y cada PR |
| N1 Unitario | Reglas puras: puntuación, objetivos, alertas, normalización, auth, streams | Vitest | Cada sesión y cada PR |
| N2 Contrato | Endpoints, códigos, cabeceras, CORS, errores | `curl`/Playwright API | S1 y S4 |
| N3 Integración | BD, sync, scoring, objetos, alertas, RLS, idempotencia | Scripts + SQL | S1 y S4 |
| N4 E2E | Flujos reales en navegador | Playwright | S2, S3 y S6 |
| N5 Datos/carga | Volumen, concurrencia, latencia, límites | k6, `ab`, Lighthouse | S5 |
| N6 Seguridad/resiliencia | Authz, XSS, rate limit, caídas, timeouts | Playwright + scripts | S5 |
| N7 UX | Responsive, teclado, lector, contraste, cross-browser | Playwright + axe + manual | S2 y S5 |
| N8 Operación | Despliegue, cron, backup, rollback, ensayo | Manual + scripts | S6 |

La pirámide no se invierte: lo que se pueda comprobar como función pura se queda en Vitest; lo que necesita BD va a scripts; el navegador se reserva para lo que solo se ve en el navegador.

---

## 6. Matriz de trazabilidad

| Funcionalidad | Casos | Niveles | Datos |
|---|---|---|---|
| Portada y clasificación | PUB-01…PUB-08 | N1, N4, N5 | D1, D3, D4 |
| Partidas en juego | PUB-09…PUB-10 | N1, N4, N5 | D1, D3, D4 |
| Catálogo de objetivos y familias | PUB-11…PUB-13 | N1, N4, N7 | D1, D2, D3 |
| Detalle de jugador | PUB-14…PUB-15 | N1, N4, N7 | D1, D3 |
| Puntuación | PUB-16 | N1, N4 | D1, D5 |
| Historial de puntos | PUB-17 | N1, N4, N5 | D1, D3 |
| Objetos públicos | PUB-18 | N1, N4, N5 | D1, D3 |
| Reglas | PUB-19 | N4, N7 | D1, D5 |
| Inscripción | API-16…API-19, PUB-20, SEC-04…SEC-05 | N1, N2, N4, N6 | D2, D5 |
| Noticias | PUB-21, ADM-15 | N1, N4, N6 | D1, D5 |
| Overlay | OVL-01…OVL-10, API-01…API-10 | N1, N2, N4, N5 | D1, D3, D4 |
| Login y acceso | API-14, PUB-24, SEC-01…SEC-03 | N1, N2, N4, N6 | D5 |
| Panel de participantes | ADM-03…ADM-09 | N1, N4, N6 | D1, D5 |
| Historial y reversiones | ADM-10, DAT-08…DAT-10 | N1, N3, N4 | D1, D5 |
| Alertas e informe | ADM-11, API-17, DAT-15 | N1, N2, N3, N4 | D1, D3 |
| Actuaciones | ADM-12, DAT-13 | N1, N3, N4, N6 | D5 |
| Objetos del panel | ADM-14, DAT-16 | N1, N3, N4 | D1, D5 |
| Administración de la edición | ADM-16…ADM-23, DAT-12 | N1, N3, N4 | D2, D5 |
| Sincronización | API-12…API-13, DAT-02…DAT-08, OPS-06 | N2, N3, N5, N6 | D1, D3, D4 |
| Puntuación | DAT-08…DAT-11 | N1, N3, N5 | D1, D3, D5 |
| Discord | API-14, DAT-19, OPS-08 | N1, N2, N3 | D5 |
| Streams | DAT-20 | N1, N3 | D1, D4 |
| Seguridad | SEC-01…SEC-21 | N2, N4, N6 | D2, D5 |
| Carga y recálculo | LOAD-01…LOAD-11 | N5 | D3 |
| Rendimiento web | PERF-01…PERF-08 | N5 | D1, D3 |
| Resiliencia | RES-01…RES-14 | N3, N4, N6 | D4 |
| Accesibilidad y responsive | UX-01…UX-15 | N4, N7 | D1, D5 |
| Operación y día D | OPS-01…OPS-15 | N8 | D5, D6 |

---

## 7. Casos de prueba

Leyenda de estado: **Pendiente**, **En curso**, **Pasa**, **Falla**, **Bloqueado**, **N/A**.

### 7.1 N0 · Estático y build (EST)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| EST-01 | `npm run lint` | Sale 0, sin errores | Pasa |
| EST-02 | `npm test` | 77 ficheros, 1.812 tests, 0 fallos | Pasa |
| EST-03 | `npm run build` | Build completo; rutas dinámicas y estáticas esperadas | Pasa |
| EST-04 | `npx tsc --noEmit` | Sin errores de tipos | Pasa |
| EST-05 | `npx prisma validate` y `npx prisma generate` | Schema válido y cliente regenerado | Pasa (validate) |
| EST-06 | `npm run db:check` | 0 = sin deriva | Pasa |
| EST-07 | Buscar secretos en `.next` y en el bundle | Ni service role, ni `CRON_SECRET`, ni `DATABASE_URL` | Pendiente |
| EST-08 | Comprobar redirecciones `/objetivos/:id`, `/historial-objetos`, `/admin/jugadores`, `/admin/configuracion` | 308/redirección correcta y query conservada | Pendiente |
| EST-09 | Parsear `docs/openapi-overlay.yaml` y comparar rutas | YAML válido; 5 endpoints y esquemas coinciden | Pendiente |
| EST-10 | Rastrear enlaces internos de la web | Ningún 404 interno ni enlace roto | Pendiente |
| EST-11 | Revisar el workflow CI | `lint`, `build` y `test` verdes en el commit de pruebas | Pendiente |
| EST-12 | Tamaño del bundle inicial | Línea base por página anotada; sin regresión > 10% | Pendiente |
| EST-13 | `npm audit --omit=dev` | Sin vulnerabilidades altas/críticas sin justificar | Pendiente |

### 7.2 N1 · Unitarias y huecos (UNIT)

Los 1.812 tests actuales se ejecutan enteros. Esta tabla no repite cada test: comprueba que cada área tiene cobertura y añade los huecos que faltan.

| ID | Área | Qué debe cubrir | Estado |
|---|---|---|---|
| UNIT-01 | Puntuación y partida clasificatoria | 1v1, equipos, FFA, modos, ventana, corte de inscripción, equipos equilibrados, victoria/derrota | Pasa |
| UNIT-02 | Objetivos | Catálogo, familias, competiciones, logros, repetibles, pool de mapas, desactivación | Pasa |
| UNIT-03 | Progreso de objetivos | Umbrales, progreso, líderes, eventos, estado por edición | Pasa |
| UNIT-04 | Objetos | Catálogo, premio diario, tirada, devolución, bloqueo de partidas, historial | Pasa |
| UNIT-05 | Alertas | Reglas, umbrales, deduplicación, cortes de división, informe y ZIP | Pasa |
| UNIT-06 | AoE4World | Parseo, normalización, ladder, resumen, anomalías, HTTP, reintentos, mock, sync | Pasa |
| UNIT-07 | Admin | Acciones, reversión, actuaciones, avisos, acceso | Pasa |
| UNIT-08 | Auth | Acceso admin/superadmin, sesión, fallo cerrado | Pasa |
| UNIT-09 | Inscripción | Validación de campos, países, duplicados, reinscripción, rate limit, Turnstile | Pasa |
| UNIT-10 | Discord | Firma, verificación, vínculo, pertenencia, roles, interacciones | Pasa |
| UNIT-11 | Streams | Twitch, YouTube, Kick, cadencia, canales en vivo | Pasa |
| UNIT-12 | Utilidades | Settings, paginación, query params, formato, banderas, divisiones, degradación | Pasa |
| UNIT-13 | Noticias | Markdown saneado, slug, visibilidad | Pasa |
| UNIT-14 | Overlay | Parsers, vista, cola de animaciones, vecinos, eventos | Pasa |
| UNIT-15 | Historial | Visibilidad, feed, ganancias revertidas | Pasa |
| UNIT-16 | Invariantes de puntuación | Propiedad: recalcular dos veces no cambia el resultado; suma de desglose = total | Pendiente (a añadir) |
| UNIT-17 | Invariantes de sync | Propiedad: una pasada repetida no duplica partidas ni eventos | Pendiente (a añadir) |
| UNIT-18 | Cobertura de código nuevo | El diff de v1.5 tiene tests para cada módulo tocado | Pendiente |

Criterio: si un módulo cambia en el diff de la edición y no tiene test, se añade antes de cerrar S1.

### 7.3 N2 · Contrato de API (API)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| API-01 | `GET /api/v0/participantes` sin `id` | 200, lista ordenada por `profileId`, solo aprobados | Pendiente |
| API-02 | `GET /api/v0/participantes?id=<válido>` | 200, un participante | Pendiente |
| API-03 | `?id=0`, `?id=abc`, `?id=-1` | 400 `parametro_invalido` | Pendiente |
| API-04 | `?id=<no aprobado o inexistente>` | 404 `participante_no_encontrado` | Pendiente |
| API-05 | `GET /api/v0/clasificacion` sin `id` | 400 | Pendiente |
| API-06 | `GET /api/v0/clasificacion?id=...` | 200, fila propia y hasta dos vecinos | Pendiente |
| API-07 | Participante primero y último | Vecinos correctos, sin huecos ni duplicados | Pendiente |
| API-08 | `&desde=<ISO válido>` | Recorta el feed de objetivos | Pendiente |
| API-09 | `&desde=<inválido>` | 400 | Pendiente |
| API-10 | `GET /api/v0/eventos?id=...` | 200; límite por defecto 3; sin eventos = `[]` | Pendiente |
| API-11 | `&limite=0`, `21`, `abc` | 400; `1` y `20` válidos | Pendiente |
| API-12 | `GET /api/v0/objetos?id=...` | 200; por defecto 10; orden ascendente; `[]` si no hay | Pendiente |
| API-13 | `GET /api/v0/objetivos` | 200, catálogo activo, puntos y `max_progreso`, iconos absolutos | Pendiente |
| API-14 | `OPTIONS` en los 5 endpoints | 204, CORS abierto, métodos GET/OPTIONS, sin credenciales | Pendiente |
| API-15 | Cabeceras de los 5 endpoints | `Content-Type: application/json`, `Cache-Control: no-store` | Pendiente |
| API-16 | Base caída en los 5 endpoints | 503 `servicio_no_disponible`, sin detalles internos | Pendiente |
| API-17 | `/api/cron/sync` sin auth | 401 | Pendiente |
| API-18 | `/api/cron/sync` con Bearer incorrecto | 401; comparación en tiempo constante | Pendiente |
| API-19 | `/api/cron/sync` con `CRON_SECRET` correcto | 200 o 207 con resumen; GET y POST | Pendiente |
| API-20 | `/api/cron/sync` con sesión de admin / no admin | Admin pasa; no admin 401 | Pendiente |
| API-21 | `/api/sync` sin `Content-Type: application/json` | 415 `rejected` | Pendiente |
| API-22 | `/api/sync` primera llamada y segunda inmediata | 200 `ok` y 200 `cooldown` con `retryAfterSeconds` | Pendiente |
| API-23 | `/api/sync` con candado roto | 503 `unavailable`, no lanza la pasada | Pendiente |
| API-24 | `GET /api/sync` | 405 | Pendiente |
| API-25 | `/api/discord/interactions` sin `DISCORD_PUBLIC_KEY` | 503 | Pendiente |
| API-26 | Firma inválida | 401 | Pendiente |
| API-27 | `PING` firmado válido | `PONG` | Pendiente |
| API-28 | Botón de verificación firmado | Respuesta efímera y efecto en el jugador | Pendiente |
| API-29 | `/api/discord/oauth` sin configurar | Redirección/aviso de no configurado | Pendiente |
| API-30 | Callback con `state` inválido o caducado | Error controlado, sin sesión | Pendiente |
| API-31 | `/auth/confirm` con token inválido, caducado y válido | Redirección a `/login?error=enlace` o a establecer contraseña; `next` externo rechazado | Pendiente |
| API-32 | `/admin/alertas/reporte` sin sesión y con admin | Redirección/401 sin sesión; ZIP con tres CSV con admin | Pendiente |
| API-33 | 404 de ruta desconocida | Página 404 propia, no 500 | Pendiente |
| API-34 | Ids inválidos en overlay y detalle | `0`, `007`, `abc` y `1e3` rechazados en overlay; detalle solo entero positivo | Pendiente |
| API-35 | `/api/cron/sync` sin candado global | Dos llamadas simultáneas pueden solaparse con `/api/sync`; verificar el comportamiento y documentarlo como riesgo | Pendiente |
| API-36 | `/api/cron/sync` con fallos y excepción | 207 si hay jugadores fallidos; 500 si la pasada lanza; resumen completo en el 200 | Pendiente |
| API-37 | CORS y `no-store` en errores 400/404/503 | Los errores también llevan CORS abierto y `Cache-Control: no-store` | Pendiente |
| API-38 | `desde` de `/api/v0/clasificacion` | Inclusivo, ISO con zona y fecha real; `2026-02-30` y sin zona dan 400 | Pendiente |
| API-39 | `limite=01`, `id=007` | Rechazados por formato, no normalizados | Pendiente |

### 7.4 N3 · Datos e integración (DAT)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| DAT-01 | `db:check` contra local y desarrollo | 0 en los dos | Pasa (desarrollo) |
| DAT-02 | `db:security -- --check` en desarrollo | Sin tablas abiertas a `anon`/`authenticated`; 19 tablas | Pasa |
| DAT-03 | Prueba RLS con la clave anónima | `SELECT` y escrituras denegados en todas las tablas | Pendiente |
| DAT-04 | `mock:tournament` dos veces | Idempotente: mismos jugadores, partidas y puntos; sin duplicados | Pendiente |
| DAT-05 | `mock:clean` | Borra exactamente 10 jugadores y sus cursores; no toca a los demás | Pendiente |
| DAT-06 | `mock:clean` con una fila manipulada | Aborta sin borrar y explica el problema | Pendiente |
| DAT-07 | `simulate:tournament --select-only` | Elige sin escribir; informe de selección | Pendiente |
| DAT-08 | `simulate:tournament` completo | Crea manifiesto, jugadores y partidas; recalcula | Pendiente |
| DAT-09 | `simulate:tournament` dos veces | Idempotente, sin duplicar | Pendiente |
| DAT-10 | `simulate:clean --dry-run` y `simulate:clean` | Informa, luego borra solo lo del manifiesto | Pendiente |
| DAT-11 | `verify:sync` sin `--db` | Pasa la normalización de ejemplo | Pasa: 78 comprobaciones, 0 errores |
| DAT-12 | `verify:sync -- --db` | Guarda y restaura `Setting` y columnas; sin residuos | Pendiente |
| DAT-13 | `verify:overlay-api` | Coincide con la base; solo lectura | Pasa: 6 comprobaciones, 0 errores |
| DAT-14 | `verify:aoe4world --sample 10` | Paridad y medidas; solo lectura (requiere red real) | Bloqueado (red) |
| DAT-15 | Recalcular puntuación dos veces | Mismas filas, mismos puntos, misma huella | Pendiente |
| DAT-16 | Matriz de puntuación con fixtures | Victoria 1v1, equipos equilibrados, equipos desequilibrados, FFA, fuera de ventana, antes del corte, evento con multiplicador, objeto bloqueante | Pendiente |
| DAT-17 | Desglose de puntos | Total = permanentes + temporales + bono de evento; sin negativos inesperados | Pendiente |
| DAT-18 | Objetivos y líderes | `ObjectiveEvent`, `ObjectiveLeadEvent` y `ObjectiveProgressState` coherentes; sin duplicados | Pendiente |
| DAT-19 | Edición nueva | Desactiva `APPROVED` y `PENDING`; conserva datos; reinscripción reescribe `registeredAt` | Pendiente |
| DAT-20 | Congelación de reglas | Con la edición en marcha no se cambian puntos; sí se puede fijar el fin | Pendiente |
| DAT-21 | Actuaciones | Ban, anulación de partidas y reversión; efectos en puntos y visibilidad; aviso público | Pendiente |
| DAT-22 | Historial de acciones | Crear, aprobar, editar, revertir; autor, fecha y detalle correctos | Pendiente |
| DAT-23 | Alertas | Cálculo, deduplicación, informe ZIP, cortes de división | Pendiente |
| DAT-24 | Objetos completos | Premio diario, lanzamiento, devolución, bloqueo, cumplimiento e historial | Pendiente |
| DAT-25 | Noticias | Alta, edición, publicación, despublicación, borrado, slug y saneado | Pendiente |
| DAT-26 | Estado de inscripción | Interruptor, fecha pasada, países, duplicado, reinscripción | Pendiente |
| DAT-27 | Eventos puntuales | CRUD, multiplicador, requisito de Discord, snapshot y avisos 24/12/1 h/inicio/fin | Pendiente |
| DAT-28 | Streams | Mock de Twitch/YouTube/Kick; vivo, apagado, error y cadencia | Pendiente |
| DAT-29 | Rate limit | 5 por ventana, cubo global, concurrencia, purga; no se guarda la IP | Pendiente |
| DAT-30 | Turnstile | Sin secreto se omite; con secreto falla cerrado ante error/timeout | Pendiente |
| DAT-31 | Volumen | 128 jugadores, 20.000 partidas, 100.000 eventos: todo responde | Pendiente |
| DAT-32 | Idempotencia global | Sync + score + objetos + alertas dos veces: sin duplicados | Pendiente |
| DAT-33 | Planes de consulta | Consultas calientes usan índices; sin seq scan en tablas grandes | Pendiente |
| DAT-34 | Backup/restore local | Dump restaurado íntegro; conteos y puntos iguales | Pendiente |
| DAT-35 | Documentación del modelo | `docs/MODELO-DATOS.md` coincide con el esquema (19 tablas) y los objetos figuran como aplicados | Pasa |
| DAT-36 | `db:window -- --check` | 1 con ventana caducada (D0); 0 con ventana vigente | Pendiente |
| DAT-37 | `verify:sync -- --db` aislado | Solo contra base local/clonada; deja el estado restaurado y no toca aprobados compartidos | Pendiente |
| DAT-38 | Recálculo a escala | 20.000 partidas dentro del timeout de 60 s; `createMany` sin superar 65.535 parámetros | Pendiente |
| DAT-39 | Duplicados de liderazgo | `ObjectiveLeadEvent` sin unique no duplica un feed ya escrito | Pendiente |
| DAT-40 | Versiones antiguas de `PlayerScore` | La web sirve la versión activa; no mezcla v3 y v4 | Pendiente |

### 7.5 N4 · E2E web pública (PUB)

#### Portada y clasificación

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| PUB-01 | Carga de `/` con D1 | 200; tabla con 10 jugadores; columnas y orden por puntos | Pendiente |
| PUB-02 | Buscar por nombre y por canal | Filtra en vivo; sin resultados muestra estado vacío | Pendiente |
| PUB-03 | Filtro de estado y varias divisiones | Combinaciones correctas; se pueden limpiar | Pendiente |
| PUB-04 | Abrir desglose de puntos de un jugador | Ventana con permanentes, temporales y victorias; cifras suman | Pendiente |
| PUB-05 | Enlaces del desglose y de la fila | Llevan al detalle del jugador y a la clasificación del objetivo | Pendiente |
| PUB-06 | Sección de directos | Hasta 5 participantes; plataforma principal; enlaces correctos | Pendiente |
| PUB-07 | Countdown y «Actualizado a las …» | Fechas en hora de Madrid; no muestra datos inventados si falta la ventana | Pendiente |
| PUB-08 | Nota de ruleset pendiente | Aparece solo si la versión publicada no es la activa | Pendiente |

#### Partidas

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| PUB-09 | Carga de `/partidas` con D1 | Partidas en juego, mapa, alineación, civilizaciones, divisiones y directos; refresco automático cada 150 s | Pendiente |
| PUB-10 | Buscar, filtrar por formato/división/emisión, ordenar y paginar | 12 por página; filtros combinados; multi-stream cuando toca; estados vacío/degradado/sin coincidencias | Pendiente |

#### Objetivos y detalle

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| PUB-11 | Catálogo de `/objetivos` | 122 activos; búsqueda por objetivo y civilización; filtros de grupo y clase | Pendiente |
| PUB-12 | Familias y riel | Una tarjeta por familia; banderas, flechas, rueda y gesto táctil funcionan | Pendiente |
| PUB-13 | Ventana de clasificación de un objetivo | Solo disputantes; avance sobre barra; completadores; giro a resumen | Pendiente |
| PUB-14 | Detalle de jugador, pestaña Objetivos | Cabecera, más cercano, bloques, carruseles, pool pendiente, repetibles, «Tú» | Pendiente |
| PUB-15 | Detalle de jugador, pestaña Historial | Feed del jugador, filtro de fechas, paginación, revertidas tachadas | Pendiente |

#### Resto de la web pública

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| PUB-16 | `/puntuacion` | Cifras del ruleset y la edición; eventos; desempates; sin cifras viejas | Pendiente |
| PUB-17 | `/historial` | Ganancias, cambios de líder, filtros por jugador y fechas, día final incluido, paginación | Pendiente |
| PUB-18 | `/objetos` | Feed, filtros, paginación, solo aprobados, rival no aprobado oculto, redirección antigua | Pendiente |
| PUB-19 | `/reglas` | Índice activo, móvil desplegable, retransmisión solo si se exige, premio y donaciones | Pendiente |
| PUB-20 | `/participar` | Abierto/cerrado por interruptor y fecha; validaciones; éxito; duplicado; perfil inexistente; país; rate limit; campo trampa; Discord configurado/no configurado; reinscripción `REJECTED`/`INACTIVE` | Pendiente |
| PUB-21 | `/noticias` y `/noticias/<slug>` | Destacada, archivo, detalle, Markdown saneado, 404 | Pendiente |
| PUB-22 | `/overlay` configurador | Buscador, selección, posición/tamaño/secciones/animaciones, iframe de previsualización, botones de prueba, copiar URL, pasos OBS (360×320, 400×360, 460×400) | Pendiente |
| PUB-23 | `/overlay/<id>` | Parámetros `posicion`, `tamano`, `secciones` y `animaciones`; ranking con vecinos, objetivos, animaciones, sondeo, error y reintento | Pendiente |
| PUB-24 | Login y acceso | Directo y modal; credenciales malas; admin; superadmin; `/sin-acceso`; logout; `/login?error=enlace`; establecer contraseña con sesión y sin ella | Pendiente |
| PUB-25 | Navegación global | Siete destinos, pestaña activa, pie, banners, volver arriba, salto al contenido, barra móvil | Pendiente |
| PUB-26 | Metadatos | Título, descripción, OG, favicon y canónicas coherentes | Pendiente |
| PUB-27 | Copy | Español, sin emojis, fechas y números con formato de Madrid | Pendiente |

#### Estados sin datos

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| PUB-28 | `/?preview=empty` y `/partidas?preview=empty` | Estado vacío claro, no error | Pendiente |
| PUB-29 | `/?preview=unavailable` y `/partidas?preview=unavailable` | Estado degradado, no lista vacía | Pendiente |
| PUB-30 | `/objetivos?preview=zero/empty/missing/unavailable` | Cada estado se distingue | Pendiente |
| PUB-31 | `?preview=loading` en portada, partidas y objetivos | Esqueleto de carga, sin saltos | Pendiente |

### 7.6 N4 · E2E panel de administración (ADM)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| ADM-01 | `/admin` sin sesión | Redirección a `/login` | Pendiente |
| ADM-02 | `/login` con sesión | Redirección a `/admin` | Pendiente |
| ADM-03 | Admin y superadmin | El admin no ve Administración ni Noticias; el superadmin sí | Pendiente |
| ADM-04 | Participantes: buscar, filtrar, ordenar y contar | Filtros de estado y texto; orden por columnas; paginación de cliente; contadores coinciden | Pendiente |
| ADM-05 | Aprobar y rechazar | Cambia el estado, deja acción, afecta a la clasificación pública | Pendiente |
| ADM-06 | Editar jugador | Valida campos; guarda; se refleja en la web; deja acción | Pendiente |
| ADM-07 | Baja destructiva inexistente | No hay botón de borrar a un aprobado; retirarlo es una actuación de expulsión; el tipo histórico no se ofrece | Pendiente |
| ADM-08 | Expulsar y desactivar | No puntúa; no aparece en público; reversible | Pendiente |
| ADM-09 | Reenviar verificación / aprobar sin verificación | Con Discord configurado y sin él; aviso de variables | Pendiente |
| ADM-10 | Sincronizar ahora | Lanza, muestra resumen, respeta cooldown y salud | Pendiente |
| ADM-11 | Historial del panel | Filtros; revertir y restaurar puntos; totales actualizados | Pendiente |
| ADM-12 | Alertas | Filtros, reglas, guardar y descargar informe ZIP | Pendiente |
| ADM-13 | Actuaciones: crear | Expulsión, anulación y reversión; razón obligatoria; información privada | Pendiente |
| ADM-14 | Actuaciones: listar, ver y revertir | Detalle, partidas afectadas, reversión final y anuncio | Pendiente |
| ADM-15 | Historial de acciones | Filtros; superadmin revierte; admin no | Pendiente |
| ADM-16 | Objetos | Modo apagado y encendido; premio, lanzamiento, devolución y cumplimiento | Pendiente |
| ADM-17 | Noticias | Crear, editar, publicar, despublicar, borrar; preview | Pendiente |
| ADM-18 | Administradores | Invitar, desactivar, reactivar; el superadmin no aparece en la lista ni se puede desactivar | Pendiente |
| ADM-19 | Edición | Nombre, premio, marca, objetos y retransmisión; se ve en público | Pendiente |
| ADM-20 | Fechas | Cierre, ventana y nueva edición; reglas congeladas; desactivación | Pendiente |
| ADM-21 | Puntuación | Editar antes de empezar; bloqueado después; validación y recálculo | Pendiente |
| ADM-22 | Eventos | CRUD, fechas, multiplicador, Discord y solapes | Pendiente |
| ADM-23 | Inscripciones y donaciones | Interruptor, países, campaña y banner público | Pendiente |
| ADM-24 | Avisos | Prueba de Discord; error claro si faltan variables | Pendiente |
| ADM-25 | Errores de acción | BD caída o dato inválido: mensaje, sin perder el formulario | Pendiente |
| ADM-26 | Acciones directas sin permiso | Server Action rechaza a quien no es admin/superadmin | Pendiente |

### 7.7 N4 · Overlay (OVL)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| OVL-01 | Configurador por defecto | Participante, posición, tamaño, secciones y animaciones; estado local sin query params | Pendiente |
| OVL-02 | Cambiar cada opción | La previsualización y la URL cambian a la vez; botones de prueba de puntos/meta/objeto | Pendiente |
| OVL-03 | Copiar URL y abrir en otra pestaña | Misma tarjeta; solo se serializan valores distintos del defecto; instrucciones de OBS correctas | Pendiente |
| OVL-04 | Overlay con id válido | Ranking, fila propia, vecinos y puntos | Pendiente |
| OVL-05 | Objetivo cumplido o progresado | Animación correcta, sin repetir eventos ya vistos | Pendiente |
| OVL-06 | Objeto recibido, lanzado o devuelto | Animación y cola en orden cronológico | Pendiente |
| OVL-07 | Sondeo cada 30 s y pestaña oculta | Sin tormenta de peticiones; recupera al volver | Pendiente |
| OVL-08 | API 404, 503 o red caída | Reintento con espera; no se queda en blanco para siempre | Pendiente |
| OVL-09 | 1920×1080, 1280×720 y fondo transparente | Sin scroll ni recortes; legible en OBS | Pendiente |
| OVL-10 | Datos límite | Nombre largo, sin avatar, sin objetivos, sin vecinos, país nulo | Pendiente |

### 7.8 N5 · Datos y carga (LOAD)

| ID | Caso | Carga | Umbral | Estado |
|---|---|---|---|---|
| LOAD-01 | Línea base de páginas | 1 usuario virtual, 60 s | p95 < 1,5 s; 0 errores | Pendiente |
| LOAD-02 | Mezcla pública | 50 VU, 10 min: `/`, `/partidas`, `/objetivos`, `/puntuacion`, `/historial` | p95 < 1,5 s; p99 < 3 s; error < 0,5% | Pendiente |
| LOAD-03 | Overlay | 100 overlays, sondeo 30 s, 30 min | p95 < 300 ms; 0 5xx | Pendiente |
| LOAD-04 | Historial profundo | Filtros y páginas 1, 10 y última con D3 | p95 < 1 s | Pendiente |
| LOAD-05 | Panel concurrente | 5 admins, 2 min | Sin duplicados ni carreras; p95 < 1,5 s | Pendiente |
| LOAD-06 | Sync mock | 10 y 60 jugadores | 10 < 30 s; 60 < 180 s; sin solapes | Pendiente |
| LOAD-07 | Volumen | D3: 128 jugadores / 20.000 partidas / 100.000 eventos | Páginas y API dentro de umbral | Pendiente |
| LOAD-08 | Ráfaga | 20 rps, 60 s, API y portada | Sin 5xx; 429 controlado si aplica | Pendiente |
| LOAD-09 | Estabilidad | 30 min de mezcla | Sin fugas de memoria; RSS estable | Pendiente |
| LOAD-10 | Recálculo | 6.100 y 20.000 partidas | 6.100 < 15 s; 20.000 < 60 s; si no, issue de optimización | Pendiente |
| LOAD-11 | `Match.rawJson` y memoria | 20.000 partidas | Sin OOM en el proceso local; medir RSS y tamaño | Pendiente |

### 7.9 N5 · Rendimiento web (PERF)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| PERF-01 | Lighthouse móvil en 9 páginas | Rendimiento ≥ 80; LCP ≤ 2,5 s; CLS ≤ 0,1; TBT ≤ 300 ms | Pendiente |
| PERF-02 | Lighthouse escritorio en 5 páginas | Rendimiento ≥ 90 | Pendiente |
| PERF-03 | Accesibilidad Lighthouse | ≥ 95 en todas las páginas | Pendiente |
| PERF-04 | TTFB por página con servidor de producción | Portada/partidas/puntuación/reglas < 500 ms; objetivos/detalle/historial/objetos < 800 ms | Pendiente |
| PERF-05 | Imágenes y fuentes | Sin CLS por fuentes; imágenes con tamaño y formato correctos | Pendiente |
| PERF-06 | JS inicial | Anotar peso por página; sin regresión > 10% | Pendiente |
| PERF-07 | Animaciones del overlay | 60 fps en Chromium; sin saltos ni repintados masivos | Pendiente |
| PERF-08 | Consultas por página | Portada y objetivos sin N+1; contar consultas en desarrollo | Pendiente |

### 7.10 N6 · Seguridad (SEC)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| SEC-01 | Matriz de acceso | Anónimo, usuario sin acceso, admin, admin inactivo y superadmin | Pendiente |
| SEC-02 | Cookies de sesión | `HttpOnly`, `Secure`, `SameSite`; logout invalida | Pendiente |
| SEC-03 | Server Actions | Origen/CSRF; no ejecutables desde otro sitio | Pendiente |
| SEC-04 | Rate limit de inscripción | 5 por ventana; cubo global; concurrencia | Pendiente |
| SEC-05 | Turnstile | Sin secreto se omite; con secreto falla cerrado | Pendiente |
| SEC-06 | XSS | Noticias, nombres, alias, eventos y objetos: texto saneado | Pendiente |
| SEC-07 | Inyección SQL | Búsquedas y filtros con comillas, `--` y `;` no rompen | Pendiente |
| SEC-08 | IDOR | Un admin no puede operar sobre recursos que no le corresponden por URL | Pendiente |
| SEC-09 | RLS | `anon` no lee ni escribe; service role solo en servidor | Pendiente |
| SEC-10 | Secretos | Repo, bundle, logs y respuestas sin claves | Pendiente |
| SEC-11 | CRON_SECRET | Comparación segura; no se filtra en error ni log | Pendiente |
| SEC-12 | Firma de Discord | Ed25519; sin firma o firma mala no ejecuta | Pendiente |
| SEC-13 | CORS de la API | Abierto solo a GET/OPTIONS; sin credenciales | Pendiente |
| SEC-14 | Cabeceras | HSTS, `X-Frame-Options`, `nosniff`; valorar CSP | Pendiente |
| SEC-15 | Errores | Sin stack, SQL, nombre de tabla ni secreto | Pendiente |
| SEC-16 | Privacidad | IP hasheada; sin correos ni canales en API pública | Pendiente |
| SEC-17 | Dependencias | `npm audit` sin altas/críticas | Pendiente |
| SEC-18 | Redirecciones | `/auth/confirm` y login no aceptan destino externo | Pendiente |
| SEC-19 | Enumeración | La API no revela participantes no aprobados | Pendiente |
| SEC-20 | Permisos de BD | `db:security --check` y roles de Supabase | Pendiente |
| SEC-21 | Solapes de sincronización | `/api/cron/sync`, `/api/sync` y `syncNow` no apilan trabajo ni duplican escrituras | Pendiente |

### 7.11 N6 · Resiliencia (RES)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| RES-01 | Postgres caído: páginas públicas | Degradado, no 500; no lista vacía | Pendiente |
| RES-02 | Postgres caído: API | 503 con código propio | Pendiente |
| RES-03 | Postgres caído: panel | Falla cerrando; no concede acceso | Pendiente |
| RES-04 | Supabase Auth caído | Admin a login; público sigue | Pendiente |
| RES-05 | AoE4World 429/timeout/5xx | Sync registra error, no borra datos, vuelve al ritmo máximo y se recupera | Pendiente |
| RES-06 | Twitch/YouTube/Kick caídos | No rompe la web; conserva el último estado | Pendiente |
| RES-07 | Discord caído | Avisos pendientes; no bloquea sync ni scoring | Pendiente |
| RES-08 | Resumen de partida ausente | Se conserva el dato base y se avisa donde toca | Pendiente |
| RES-09 | Despliegue o reinicio durante una petición | Sin 500 permanente; reintento correcto | Pendiente |
| RES-10 | Cambio de hora (Madrid) | Ventanas y eventos correctos en invierno/verano | Pendiente |
| RES-11 | Bordes de ventana y corte | Inicio y fin inclusivos según la regla; sin off-by-one | Pendiente |
| RES-12 | Datos viejos | Nota de clasificación pendiente y salud del sync visibles | Pendiente |
| RES-13 | Consulta lenta | Timeout acotado; no cuelga la invocación | Pendiente |
| RES-14 | Ediciones concurrentes | Dos admins a la vez no corrompen ni duplican | Pendiente |

### 7.12 N7 · UX, accesibilidad y responsive (UX)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| UX-01 | axe en 9 páginas públicas | 0 violaciones críticas o serias | Pendiente |
| UX-02 | Teclado | Skip link, navegación, búsqueda, filtros, diálogos, giro, riel y paginación | Pendiente |
| UX-03 | Foco en diálogos | Se atrapa, se restaura y `Escape` cierra | Pendiente |
| UX-04 | Contraste y color | Texto legible; el color no es la única señal | Pendiente |
| UX-05 | Lector de pantalla | Landmarks, encabezados, `aria-live`, textos alternativos | Pendiente |
| UX-06 | Responsive | 320, 360, 390, 768, 1024, 1280 y 1920 sin scroll horizontal | Pendiente |
| UX-07 | Barra móvil | Siete destinos, sin tapar contenido, área táctil mínima | Pendiente |
| UX-08 | Movimiento reducido | Animaciones respetan `prefers-reduced-motion` | Pendiente |
| UX-09 | Zoom 200% | Sin pérdida de contenido ni solapes | Pendiente |
| UX-10 | Cross-browser | Chromium, Firefox y WebKit en los flujos críticos | Pendiente |
| UX-11 | Regresión visual | Capturas base de las 9 páginas en móvil y escritorio | Pendiente |
| UX-12 | Copy | Sin erratas, sin emojis, fechas y números correctos | Pendiente |
| UX-13 | Estados de carga | Esqueletos sin saltos ni parpadeos | Pendiente |
| UX-14 | OBS real | Overlay legible en 1080p y 720p, con fondo transparente | Pendiente |
| UX-15 | Enlaces externos | Twitch/YouTube/Kick/AoE4World abren bien y con `rel` correcto | Pendiente |

### 7.13 N8 · Operación y día del torneo (OPS)

| ID | Caso | Esperado | Estado |
|---|---|---|---|
| OPS-01 | Variables de Preview y producción | Lista completa; sin faltar Hyperdrive, Supabase, Discord, Turnstile, cron | Pendiente |
| OPS-02 | Requisitos de despliegue | `db:check`, `db:security`, países, ventana, cortes, backfill y cron | Pendiente |
| OPS-03 | Preview | Despliegue y humo de las rutas principales | Pendiente |
| OPS-04 | Producción | Humo de solo lectura desde red real | Bloqueado (red) |
| OPS-05 | Ensayo de edición completa | Configurar, inscribir, aprobar, sincronizar, puntuar, actuar, publicar y ver | Pendiente |
| OPS-06 | Cron y salud del sync | `pg_cron` activo, `net._http_response` 200, sin 1102 | Pendiente |
| OPS-07 | Alertas e informe diario | Se generan y llegan; ZIP abre | Pendiente |
| OPS-08 | Discord | Rol, canal de avisos, verificación y avisos de evento | Pendiente |
| OPS-09 | OBS | Overlay en un OBS real, sin recortes ni parpadeos | Pendiente |
| OPS-10 | Backup y restauración | Backup previo al torneo; restauración probada en local | Pendiente |
| OPS-11 | Monitorización | Cloudflare, Supabase, sync, cron y errores visibles | Pendiente |
| OPS-12 | Checklists T-7, T-1, T-2h y T0 | Completadas y firmadas | Pendiente |
| OPS-13 | Incidentes | BD caída, API caída, CPU 1102, despliegue malo y datos corruptos | Pendiente |
| OPS-14 | Rollback | Versión anterior del Worker, backup y cierre de inscripción | Pendiente |
| OPS-15 | Post-torneo | Cierre, archivo, nueva edición y limpieza de datos de prueba | Pendiente |

---

## 8. Umbrales y criterios de aceptación

| Métrica | Objetivo inicial | Se ajusta con la línea base de S5 |
|---|---|---|
| TTFB p75 (servidor local de producción) | < 800 ms páginas pesadas; < 500 ms ligeras | Sí, con justificación |
| LCP p75 móvil | ≤ 2,5 s | No empeorar |
| CLS | ≤ 0,1 | No empeorar |
| INP / TBT | ≤ 200 ms / ≤ 300 ms | Sí |
| API overlay p95 | < 300 ms | Sí |
| Carga 50 VU p95 | < 1,5 s; error < 0,5% | No bajar de 1,5 s sin aprobación |
| Sync 60 jugadores | < 180 s, sin solapes | Sí |
| Consultas calientes | < 50 ms p95 con D3 | Sí |
| Errores 5xx | 0 en E2E y carga | No |
| axe críticas/serias | 0 | No |
| Defectos S1 abiertos | 0 | No |

Si un umbral no se cumple, se abre issue con la medida, el escenario y la propuesta. La aceptación de una excepción se firma en la tabla de go/no-go.

### 8.1 Severidad de defectos

| Severidad | Definición | Ejemplo | Efecto |
|---|---|---|---|
| S1 Bloqueante | Impide jugar, pierde datos o abre un agujero de seguridad | No se puede inscribir; puntos mal; acceso sin permiso | No go |
| S2 Mayor | Función clave rota o dato engañoso, con rodeo | Un filtro no filtra; overlay no actualiza | No go salvo aceptación |
| S3 Menor | Defecto visual o de copy sin pérdida de función | Solape en móvil; errata | Go con issue |
| S4 Mejora | Idea o pulido | Nuevo atajo | Backlog |

---

## 9. Plan de sesiones

| Sesión | Fecha propuesta | Objetivo | Bloques | Criterio de cierre |
|---|---|---|---|---|
| S0 | 2026-12-06 | Documento, línea base y entorno | EST-01…03, EST-06, preflight | Documento creado; baseline anotada |
| S1 | 2026-12-07 | Arnés E2E, estático, contrato y datos | EST-04…13, UNIT, API, DAT-01…14, DAT-31…34 | Playwright instalado; API y datos verdes; semilla y volumen listos |
| S2 | 2026-12-08 | Web pública | PUB-01…PUB-31, UX-01…UX-07, UX-11…UX-13 | Todos los PUB en Pasa o issue S1/S2 |
| S3 | 2026-12-09 | Auth, inscripción, panel y overlay | PUB-24, ADM-01…ADM-26, OVL-01…OVL-10, API-25…31 | Flujos críticos de admin y overlay verdes |
| S4 | 2026-12-10 | Lógica, sync, scoring, objetivos, objetos, alertas | DAT-15…DAT-30, RES-05…RES-08 | Invariantes y idempotencia verdes |
| S5 | 2026-12-11 | Carga, rendimiento, seguridad, resiliencia y UX | LOAD, PERF, SEC, RES, UX-08…UX-15 | Umbrales medidos; sin S1/S2 |
| S6 | 2026-12-12 | Ensayo general y go/no-go | OPS-01…OPS-15, PUB/ADM/OVL críticos | Go/no-go firmado o plan de mitigación |
| S7 | 2026-12-13 | Colchón | Repetición de fallos y humo final | Todo verde |

Si el torneo se mueve, se mantiene el orden y se comprime S2–S4; no se saltan S5 ni S6.

### 9.1 Entregables por sesión

| Sesión | Entregable |
|---|---|
| S1 | `playwright.config.ts`, `tests/e2e/`, `scripts/test-seed.ts`, `scripts/test-data.ts`, `test-results/` ignorado, job de CI opcional |
| S2 | Suite E2E pública, capturas base, informe axe |
| S3 | Suite E2E de auth/admin/overlay, `storageState` por rol |
| S4 | Scripts de verificación de invariantes y datos |
| S5 | Escenarios k6, informes Lighthouse, informe de seguridad |
| S6 | Checklist de ensayo, go/no-go, runbook del día D |

### 9.2 Protocolo de cierre de sesión

1. Ejecutar `npm run lint`, `npm test` y `npm run build` si se tocó código.
2. Actualizar el estado de cada caso ejecutado.
3. Añadir la fila al **Registro de sesiones**.
4. Actualizar **Dónde se quedó** con la siguiente sesión y el primer comando.
5. Registrar defectos con su issue y severidad.
6. Dejar el entorno limpio: parar `next dev`, borrar contenedores y datos sintéticos.
7. Hacer `git diff` solo de la documentación y de los tests; no commitear salvo petición.

---

## 10. Registro de sesiones

| Sesión | Fecha | Rama / commit | Bloques ejecutados | Pasa | Falla | Bloqueado | Notas |
|---|---|---|---|---|---|---|---|
| S0 | 2026-12-06 | `v1.5` / `85ee7e9` | EST-01…06; DAT-01, DAT-02, DAT-11, DAT-13, DAT-35; preflight; inventario D0 | 11 | 0 | 0 | Baseline: 77 ficheros / 1.812 tests; build 23,7 s; `db:check` 0; `db:security` 17 tablas correctas; `verify:overlay-api` 6/6; `verify:sync` 78/78 tras corregir sus cifras (PRU-001); Node 26.13 falla en scripts de BD |

### 10.1 Línea base S0

| Comprobación | Resultado |
|---|---|
| `npm run lint` | 0 errores |
| `npm test` | 77 ficheros, 1.812 tests, 5,39 s |
| `npm run build` | Correcto, 23,7 s |
| `npm run db:check` | 0, sin deriva |
| `npx tsc --noEmit` | 0 errores |
| `npx prisma validate` | Schema válido |
| `npm run db:security -- --check` | 19 tablas con RLS, 0 políticas y sin grants a clientes |
| `npm run verify:overlay-api` | 6 comprobaciones, 0 errores |
| `npm run verify:sync` | 78 correctas, 0 fallos (PRU-001 corregido en S0) |
| Inventario D0 | 13 jugadores, 6.100 partidas, 1.689 eventos de progreso, 58 alertas |
| Red externa | `laligahispana.es` y `aoe4world.com` devuelven página de aviso del proxy; no usar `curl` para juzgar producción |

---

## 11. Defectos y bloqueos

### 11.1 Plantilla de defecto

```
ID: PRU-<n>
Severidad: S1 / S2 / S3 / S4
Área: PUB / ADM / OVL / API / DAT / LOAD / SEC / RES / UX / OPS
Caso: <ID>
Esperado:
Obtenido:
Pasos:
Datos: D0 / D1 / D2 / D3 / D4 / D5
Evidencia: test-results/...
Issue: <enlace>
Estado: Abierto / En curso / Resuelto / Aceptado
```

### 11.2 Defectos abiertos

| ID | Severidad | Área | Caso | Resumen | Issue | Estado |
|---|---|---|---|---|---|---|
| — | — | — | — | Sin defectos abiertos en S0 | — | — |

### 11.3 Defectos resueltos

| ID | Severidad | Área | Caso | Resumen | Resolución |
|---|---|---|---|---|---|
| PRU-001 | S2 | DAT | DAT-11 | `verify:sync` esperaba 119 en Hazañas, 2276 en Civilizaciones y 2932 de total; el catálogo da 152, 2603 y 3292 | Corregidas las tres cifras en `scripts/verify-sync.ts`; 78/78 en S0 |
| PRU-002 | S3 | DAT | DAT-35 | `docs/MODELO-DATOS.md` decía 14 tablas y que los objetos no estaban aplicados; hay 17 y están aplicados | Actualizadas las cuatro referencias y el párrafo de objetos en S0 |

### 11.4 Bloqueos

| ID | Bloqueo | Afecta | Desbloqueo |
|---|---|---|---|
| B-01 | Salida a Internet interceptada | API real de AoE4World, humo de producción | Navegador real o equipo con red directa |
| B-02 | Node 26 / 22.23 fallan con Prisma WASM | Scripts de BD | Usar Node 22.22.0 exacto |
| B-03 | Playwright no instalado | E2E | Aprobar dependencia e instalar en S1 |

---

## 12. Runbook del día del torneo

### 12.1 T-7 días

- [ ] Cerrar S5 y S6; no quedan S1/S2 abiertos.
- [ ] Revisar variables de Preview y producción.
- [ ] Confirmar edición, premio, marca, ventana, cierre de inscripción, eventos y donaciones.
- [ ] Ejecutar `db:check`, `db:security -- --check`, `countries:seed`, `db:window`, `alerts:cutoffs`, `backfill:objective-leads`.
- [ ] Verificar backup de producción y probar restauración en local.
- [ ] Probar avisos de Discord en el servidor real.
- [ ] Confirmar que el cron de Supabase apunta al dominio correcto.

### 12.2 T-1 día

- [ ] Repasar el go/no-go.
- [ ] Congelar cambios de código salvo arreglos S1/S2.
- [ ] Ejecutar la suite de humo completa en Preview.
- [ ] Revisar logs de Cloudflare y Supabase de las últimas 24 h.
- [ ] Confirmar que la inscripción está en el estado previsto.
- [ ] Confirmar que las noticias y el banner de donaciones están publicados.

### 12.3 T-2 horas

- [ ] Humo de las 9 páginas públicas.
- [ ] Humo de la API del overlay con un jugador real.
- [ ] Abrir el overlay en OBS y comprobar transparencia y tamaño.
- [ ] Login de admin y superadmin; sync manual y salud.
- [ ] Comprobar que la última pasada del sync es reciente (< 20 min).
- [ ] Comprobar que la clasificación cuadra con las partidas.
- [ ] Confirmar cron y `net._http_response`.
- [ ] Backup manual antes del directo.

### 12.4 T0 y durante

- [ ] Repetir el humo de 5 minutos.
- [ ] Vigilar 5xx, latencia, CPU del Worker y salud del sync.
- [ ] Vigilar la cola de alertas y los errores de Discord.
- [ ] Revisar la clasificación tras las primeras partidas.
- [ ] Revisar el overlay en directo.
- [ ] No tocar reglas ni ventanas salvo incidente.

### 12.5 Incidentes

| Síntoma | Primer paso | Rollback |
|---|---|---|
| 5xx generalizado | Revisar logs y despliegue | Volver a la versión anterior del Worker |
| Sync atascado | Mirar `sync.lastRun` y `net._http_response` | Reiniciar cron; no borrar datos |
| Puntos mal | Recalcular y comparar con partidas | Revertir la acción concreta; restaurar backup si es masivo |
| BD caída | Comprobar Supabase y conexiones | Restaurar backup; modo degradado |
| Overlay en blanco | Probar la API y la URL | Recargar OBS; volver a la URL anterior |
| Discord caído | Los avisos quedan pendientes | No bloquea el torneo; reintentar |

### 12.6 Go/no-go

| Gate | Responsable | Fecha | Resultado | Notas |
|---|---|---|---|---|
| G1 Código | | | | |
| G2 Datos | | | | |
| G3 E2E | | | | |
| G4 Rendimiento | | | | |
| G5 Seguridad | | | | |
| G6 Operación | | | | |
| G7 Comunicación | | | | |

---

## 13. Riesgos y limitaciones conocidas

| Riesgo | Impacto | Mitigación |
|---|---|---|
| La API de AoE4World cambia o limita | Sync incompleto | Mock + `verify:aoe4world` en red real; cadencia adaptativa |
| Cloudflare Free mata la pasada por CPU | Clasificación vieja | Cadencia 1-3 min; revisar 1102; valorar plan Paid |
| Supabase Free agota consultas | Web degradada | Carga en local; vigilar consumo |
| Datos reales cambian durante la prueba | Resultados inestables | D1/D3 deterministas; congelar reloj |
| Enlaces de invitación caducan | No se puede probar el alta | Crear usuarios por Admin API; probar enlace caducado a propósito |
| Turnstile no se puede probar en local | Hueco de captcha | Unitarias con fetch inyectado; prueba real en Preview/Producción |
| Overlay depende de OBS | No se automatiza del todo | Prueba manual en OBS + Playwright de la página |
| Falta de red real | No se valida producción ni AoE4World | Navegador real / otro equipo; anotar como bloqueo |
| 12 GB de RAM | Tests lentos o abortados | Limitar workers, cerrar contenedores, no AVD |

---

## Apéndice A · Comandos

```bash
# Estático
npm run lint
npx tsc --noEmit
npm test
npm run build
npm run db:check

# Datos
npm run verify:sync
npm run verify:sync -- --db
npm run verify:overlay-api
npm run verify:aoe4world -- --sample 10
npm run mock:tournament
npm run mock:clean
npm run simulate:tournament -- --select-only
npm run simulate:tournament
npm run simulate:clean -- --dry-run
npm run simulate:clean

# Servidor
npm run dev
npm run build && npm run start

# Playwright (S1)
npx playwright install --with-deps chromium firefox webkit
npx playwright test
npx playwright test --project=chromium
npx playwright show-report

# Carga (S5)
docker run --rm -i --network host grafana/k6 run - < tests/load/smoke.js
ab -n 200 -c 10 http://127.0.0.1:3000/

# Lighthouse (S5)
CHROME_PATH=$(find ~/.cache/ms-playwright -path '*/chrome-linux*/chrome' -type f | tail -1)
npx lighthouse http://127.0.0.1:3000/ --chrome-path="$CHROME_PATH" --only-categories=performance,accessibility,best-practices,seo
```

## Apéndice B · Variables de prueba

| Variable | Dónde | Para qué |
|---|---|---|
| `TEST_DATABASE_URL` | Entorno local | Postgres efímero |
| `SUPERADMIN_EMAIL` | Entorno del servidor de pruebas | Superadmin de pruebas |
| `ADMIN_TEST_EMAIL`, `ADMIN_TEST_PASSWORD` | `test-results/.env.test` (ignorado) | Admin regular |
| `SUPERADMIN_TEST_EMAIL`, `SUPERADMIN_TEST_PASSWORD` | `test-results/.env.test` | Superadmin |
| `NOACCESS_TEST_EMAIL`, `NOACCESS_TEST_PASSWORD` | `test-results/.env.test` | Usuario sin acceso |
| `AOE4WORLD_MOCK=1` | Servidor y scripts | Datos deterministas |
| `RATE_LIMIT_MAX_ATTEMPTS`, `RATE_LIMIT_WINDOW_SECONDS` | Servidor de pruebas | Probar límites sin esperar una hora |

## Apéndice C · Humo de 15 minutos

1. `/` 200 y tabla con datos.
2. `/partidas` 200 y partidas en juego.
3. `/objetivos` 200 y catálogo.
4. `/puntuacion` 200 y cifras.
5. `/historial` 200 y feed.
6. `/objetos` 200 y feed.
7. `/reglas` 200 y secciones.
8. `/participar` en el estado previsto.
9. `/noticias` 200.
10. `/detalle-jugador/<id>` 200 con objetivos.
11. `/api/v0/participantes` 200.
12. `/api/v0/clasificacion?id=<id>` 200.
13. `/api/v0/objetivos` 200.
14. `/overlay/<id>` 200 y tarjeta.
15. Login admin; panel y salud del sync.
16. Última pasada del sync < 20 min.
17. Sin 5xx en los logs de la última media hora.
18. Cron con última respuesta 200.
19. Backup reciente confirmado.
20. Overlay abierto en OBS.
