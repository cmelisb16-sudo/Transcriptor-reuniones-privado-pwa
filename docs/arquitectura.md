# Arquitectura de Transcriptor de Reuniones

## 1. Arquitectura dual: modo autónomo (GitHub Pages) y modo servidor opcional

La aplicación detecta automáticamente al arrancar (`apps/web/src/services/dataService.ts`) si existe un servidor Node.js respondiendo en `./api/estado`:

1. **Modo 100 % autónomo en navegador (por defecto en GitHub Pages o despliegue estático):**
   - **Captura en RAM:** `AudioWorklet` (`ram-mic-processor`) captura audio del micrófono, remuestrea en memoria a PCM16 16 kHz mono con VAD y borra los arrays originales.
   - **Transcripción sin API en Web Worker:** `apps/web/src/workers/browserWhisper.worker.ts` carga `@huggingface/transformers` bajo demanda solo en el dispositivo del usuario (usando `WebGPU` si está disponible o `WebAssembly` como respaldo automático), transcribe cada fragmento en español y ejecuta `audio.fill(0)` en `finally`.
   - **Persistencia solo texto:** `apps/web/src/storage/browserTextStore.ts` guarda únicamente metadatos, segmentos de texto y entregables Markdown en `IndexedDB`. No se guarda ningún byte de audio.
   - **Entregables sin API:** reutiliza `buildDeliverablePromptBundle` de `@transcriptor/shared` para generar al instante el paquete `reunion-a-entregables` descargable o copiable.

2. **Modo servidor local opcional (`apps/server`):**
   - Pensado para quien quiera usar un ordenador dedicado con GPU (`whisper-server` CUDA), Ollama local o Gemini API bajo demanda (`store: false`).
   - Recibe bloques PCM16 en memoria RAM por WebSocket (`/ws/transcripcion`), los borra con `fill(0)` tras transcribir y almacena solo `.md`, `.json` e índice SQLite FTS5.

## 2. Privacidad estricta (0 bytes de audio guardados)

- **Navegador:** el `ServiceWorker` (`apps/web/public/sw.js`) cachea únicamente el shell de la app (`index.html`, `manifest.webmanifest`, iconos y `audio-worklet-processor.js`) con rutas relativas compatibles con GitHub Pages; nunca cachea audio ni intercepta `/api/` o `/ws/`.
- **Web Worker:** transfiere propiedad de `Float32Array` para evitar copias duplicadas y sobrescribe las muestras con ceros tras cada inferencia.
- **Servidor:** `RamAudioSession` garantiza `buffer.fill(0)` en `finally` y `MeetingStore` rechaza cualquier extensión de archivo de audio.

## 3. Idioma español, formato 24 horas y `reunion-a-entregables`

- Todas las fechas (`DD/MM/AAAA`), horas (`HH:MM`) y duraciones (`HH:MM:SS`) proceden de `packages/shared/src/datetime.ts` sin formato AM/PM.
- Las plantillas compartidas de `packages/shared/src/promptTemplate.ts` aplican:
  - Separación de hechos, opiniones, propuestas, decisiones confirmadas, dudas y compromisos.
  - Uso explícito de `No indicado`, `Por asignar`, `Sin fecha` y `Pendiente de confirmar`.
  - Evidencias con marca `[HH:MM:SS]`, conservación de discrepancias y protección anti-inyección con `<transcripcion_reunion>`.
