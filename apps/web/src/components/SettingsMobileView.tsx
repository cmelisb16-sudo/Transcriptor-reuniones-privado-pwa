import type { SystemStatus } from '@transcriptor/shared';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface SettingsMobileViewProps {
  systemStatus: SystemStatus | null;
  installPrompt: BeforeInstallPromptEvent | null;
  onInstallApp: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
}

export function SettingsMobileView({
  systemStatus,
  installPrompt,
  onInstallApp,
  onRefreshStatus,
}: SettingsMobileViewProps) {
  const isAutonomous = systemStatus?.modoEjecucion !== 'servidor';

  return (
    <section className="panel-stack" aria-labelledby="settings-heading">
      <div className="card">
        <div className="card-header">
          <div>
            <h1 id="settings-heading">Instalación PWA, GitHub Pages y Móvil</h1>
            <p className="muted-text">
              Diagnóstico en tiempo real y guía para usar la app de forma 100 % autónoma en tu
              móvil y portátil del trabajo.
            </p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => void onRefreshStatus()}>
            Actualizar estado
          </button>
        </div>

        <div className="status-grid">
          <div className="status-box">
            <strong>Modo de ejecución</strong>
            <span className="badge badge-ok">
              {isAutonomous ? '100 % autónomo en navegador (sin API)' : 'Servidor Node.js local'}
            </span>
            <p>
              {isAutonomous
                ? 'Funciona directamente desde el navegador o GitHub Pages sin depender de ningún ordenador encendido.'
                : 'Conectado al servidor Node.js local, manteniendo también Whisper en el navegador.'}
            </p>
          </div>

          <div className="status-box">
            <strong>Privacidad estricta</strong>
            <span className="badge badge-ok">Cero audio guardado</span>
            <p>
              Audio almacenado: <strong>No (0 bytes)</strong>. Solo se conservan transcripciones y
              entregables en texto (.md / .txt).
            </p>
          </div>

          <div className="status-box">
            <strong>Whisper en este navegador</strong>
            <span className="badge badge-ok">Disponible sin API</span>
            <p>
              {systemStatus?.asrEstado['browser-whisper'].detalle ??
                'Carga WebGPU o WebAssembly en la caché de este dispositivo bajo demanda.'}
            </p>
          </div>

          <div className="status-box">
            <strong>Conexión segura (HTTPS)</strong>
            <span className={`badge ${systemStatus?.httpsActivo ? 'badge-ok' : 'badge-warn'}`}>
              {systemStatus?.httpsActivo ? 'HTTPS / Contexto seguro activo' : 'HTTP local'}
            </span>
            <p>
              {systemStatus?.httpsActivo
                ? 'Contexto seguro activo para instalar la PWA y usar micrófono desde móvil o portátil.'
                : 'En GitHub Pages tendrás HTTPS automático. En red local usa localhost, Tailscale Serve o mkcert.'}
            </p>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Instalar como aplicación (PWA)</h2>
        {installPrompt ? (
          <div className="action-row">
            <button
              type="button"
              className="btn btn-primary btn-large"
              onClick={() => void onInstallApp()}
            >
              Instalar Transcriptor en este dispositivo
            </button>
          </div>
        ) : (
          <ul className="guide-list">
            <li>
              <strong>Android (Chrome / Edge):</strong> menú ⋮ → <em>Instalar aplicación</em> o{' '}
              <em>Añadir a pantalla de inicio</em>.
            </li>
            <li>
              <strong>iPhone / iPad (Safari):</strong> botón Compartir →{' '}
              <em>Añadir a pantalla de inicio</em> (requiere URL HTTPS como GitHub Pages).
            </li>
            <li>
              <strong>Portátil / Windows (Chrome / Edge):</strong> icono de instalación en la barra
              de direcciones.
            </li>
          </ul>
        )}
      </div>

      <div className="card">
        <h2>Exportar y abrir en móvil o portátil del trabajo (GitHub Pages)</h2>
        <p>
          Este proyecto incluye despliegue automático en GitHub Pages con HTTPS gratuito. Así
          puedes abrirlo desde cualquier navegador sin instalar modelos en este PC ni dejarlo
          encendido:
        </p>
        <ol className="guide-list">
          <li>Crea un repositorio en tu GitHub y sube la carpeta del proyecto.</li>
          <li>
            En GitHub ve a <strong>Settings → Pages</strong> y en <em>Source</em> elige{' '}
            <strong>GitHub Actions</strong>.
          </li>
          <li>
            Abre la URL pública HTTPS de Pages desde tu móvil o portátil de trabajo, elige{' '}
            <strong>Whisper en este navegador</strong> e instala la PWA.
          </li>
        </ol>
      </div>
    </section>
  );
}
