# Transcriptor de Reuniones (PWA autónoma, sin API y de código abierto)

Aplicación web progresiva (PWA) en español para transcribir reuniones y conversaciones **sin API de pago, sin depender de un servidor encendido y sin almacenar nunca archivos de audio** (0 bytes en disco ni en la nube), con formato estricto de **24 horas (`HH:MM` / `HH:MM:SS`)** y generación de actas según `reunion-a-entregables`.

---

## Características principales

- **Modo 100 % autónomo en el navegador (ideal para exportar a móvil y portátil del trabajo):**
  - Transcribe directamente en el dispositivo que la abra usando **Whisper en el navegador (`@huggingface/transformers` con WebGPU y respaldo WebAssembly)**.
  - **No instala modelos ni gasta espacio en tu ordenador de desarrollo**: los pesos cuantizados (`tiny`, `base` o `small`) se descargan bajo demanda solo en la caché del dispositivo donde inicies una reunión con micrófono.
  - **Sin API ni suscripciones:** no usa claves externas para transcribir ni para preparar los paquetes de actas.
- **Privacidad estricta (cero audio guardado):**
  - El audio del micrófono se procesa exclusivamente en RAM (`AudioWorklet` + `Float32Array` transferido al Web Worker) y se sobrescribe con ceros tras transcribir cada bloque.
  - En modo autónomo, el historial se guarda **únicamente en texto** dentro de `IndexedDB` y se exporta en **`.md`** o **`.txt`**.
- **Idioma español y reloj de 24 horas:** fechas `DD/MM/AAAA`, horarios `HH:MM` y marcas temporales `[HH:MM:SS]`.
- **Actas y entregables al pulsar «Reunión finalizada»:** prepara en 1 clic paquetes siguiendo `reunion-a-entregables` (`Acta`, `Tabla de tareas`, `Decisiones`, `Resumen ejecutivo`, `Riesgos`, `Borrador de correo`, `Brief para ausentes`) listos para copiar a Gemini o a tu agente.
- **Modo servidor opcional:** si en algún equipo prefieres ejecutar `apps/server` con Node.js + `whisper-server` local, Ollama o Gemini API bajo demanda, la aplicación detecta automáticamente el servidor local y habilita también esa vía.

---

## Publicar gratis en GitHub Pages para usarla en tu móvil o portátil de trabajo

GitHub Pages ofrece **HTTPS automático y gratuito**, indispensable para que el micrófono y la instalación como PWA funcionen en Android, iPhone y portátiles sin depender de este ordenador.

1. Crea un repositorio en GitHub (por ejemplo `transcriptor-reuniones`).
2. Inicializa Git dentro de `C:\IA Antigravity\transcriptor-reuniones` y súbelo a tu rama `main`.
3. En GitHub abre **Settings → Pages** y en **Source** selecciona **GitHub Actions**.
4. El flujo `.github/workflows/deploy-pages.yml` compilará la PWA y te dará la URL `https://TU-USUARIO.github.io/transcriptor-reuniones/`.
5. Abre esa URL desde el móvil o el portátil del trabajo, instálala en pantalla de inicio y elige **Whisper en este navegador** (o **Modo prueba local** si quieres probar sin descargar el modelo).

> **Nota sobre segundo plano en móvil:** mientras uses la PWA en navegador, mantén la app visible en pantalla; el sistema operativo puede pausar el micrófono si cambias de app (la aplicación te avisará si ocurre). Para segundo plano real en Android al consultar mensajes o archivos, se puede envolver `apps/web/dist` en un proyecto nativo Capacitor con `ForegroundService` de micrófono.

---

## Ejecución local para desarrollo o servidor opcional

```powershell
cd "C:\IA Antigravity\transcriptor-reuniones"
npm install
npm run build
npm start
```

Comandos de verificación:

```powershell
npm run typecheck
npm run build
npm test
```

## Estructura del proyecto

- [`packages/shared`](packages/shared): tipos compartidos, formateo 24h (`HH:MM`, `HH:MM:SS`), renderizado Markdown/texto plano y plantillas de `reunion-a-entregables`.
- [`apps/web`](apps/web): PWA autónoma instalable (React + TypeScript + `AudioWorklet` + Web Worker `@huggingface/transformers` + almacén solo-texto `IndexedDB`).
- [`apps/server`](apps/server): servidor Node.js opcional (`whisper-server` local, Ollama, Gemini API bajo demanda y SQLite FTS5).
- [`docs/arquitectura.md`](docs/arquitectura.md): detalle técnico de privacidad, arquitectura dual y entregables.
- [`LICENSE`](LICENSE): licencia abierta MIT.
