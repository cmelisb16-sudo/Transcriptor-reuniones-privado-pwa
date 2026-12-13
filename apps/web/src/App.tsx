import { useCallback, useEffect, useState } from 'react';
import type { MeetingDetail, MeetingSummary, SystemStatus } from '@transcriptor/shared';
import { FinishMeetingDialog } from './components/FinishMeetingDialog.js';
import { HistoryView } from './components/HistoryView.js';
import { LiveMeetingView } from './components/LiveMeetingView.js';
import {
  type BeforeInstallPromptEvent,
  SettingsMobileView,
} from './components/SettingsMobileView.js';
import { dataService } from './services/dataService.js';

type ActiveSection = 'en-vivo' | 'historial' | 'ajustes';

export function App() {
  const [section, setSection] = useState<ActiveSection>('en-vivo');
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [deliverablesTarget, setDeliverablesTarget] = useState<MeetingDetail | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const refreshStatus = useCallback(async () => {
    const status = await dataService.getStatus();
    setSystemStatus(status);
  }, []);

  const refreshMeetings = useCallback(async (query?: string) => {
    const list = await dataService.listMeetings(query ?? '');
    setMeetings(list);
  }, []);

  useEffect(() => {
    void refreshStatus().then(() => refreshMeetings());
  }, [refreshStatus, refreshMeetings]);

  useEffect(() => {
    const titles: Record<ActiveSection, string> = {
      'en-vivo': 'Reunión en vivo | Transcriptor de Reuniones',
      historial: 'Historial solo texto | Transcriptor de Reuniones',
      ajustes: 'Móvil, GitHub Pages y PWA | Transcriptor de Reuniones',
    };
    document.title = titles[section];
  }, [section]);

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const isAutonomous = systemStatus?.modoEjecucion !== 'servidor';

  return (
    <div className="app-shell">
      <a href="#contenido" className="skip-link visually-hidden">
        Saltar al contenido principal
      </a>

      <header className="app-header">
        <div className="brand-block">
          <img
            src="./icons/icon.svg"
            alt=""
            width={36}
            height={36}
            className="brand-icon"
          />
          <div>
            <p className="brand-title">Transcriptor de Reuniones</p>
            <p className="privacy-pill">
              Privacidad activa · Audio no almacenado (solo texto)
              {systemStatus ? ` · ${systemStatus.horaActual24} (24h)` : ''}
              {systemStatus
                ? isAutonomous
                  ? ' · Modo autónomo sin API'
                  : ' · Servidor local conectado'
                : ''}
            </p>
          </div>
        </div>

        <nav className="main-nav" aria-label="Navegación principal">
          <button
            type="button"
            className={`nav-btn ${section === 'en-vivo' ? 'is-active' : ''}`}
            aria-current={section === 'en-vivo' ? 'page' : undefined}
            onClick={() => setSection('en-vivo')}
          >
            En vivo
          </button>
          <button
            type="button"
            className={`nav-btn ${section === 'historial' ? 'is-active' : ''}`}
            aria-current={section === 'historial' ? 'page' : undefined}
            onClick={() => {
              setSection('historial');
              void refreshMeetings();
            }}
          >
            Historial ({meetings.length})
          </button>
          <button
            type="button"
            className={`nav-btn ${section === 'ajustes' ? 'is-active' : ''}`}
            aria-current={section === 'ajustes' ? 'page' : undefined}
            onClick={() => {
              setSection('ajustes');
              void refreshStatus();
            }}
          >
            Móvil y PWA
          </button>
        </nav>
      </header>

      <main id="contenido" className="app-main" tabIndex={-1}>
        {section === 'en-vivo' && (
          <LiveMeetingView
            systemStatus={systemStatus}
            onMeetingFinished={(finished) => {
              setDeliverablesTarget(finished);
              void refreshStatus();
            }}
            onMeetingsChanged={() => void refreshMeetings()}
          />
        )}

        {section === 'historial' && (
          <HistoryView
            meetings={meetings}
            onRefresh={refreshMeetings}
            onOpenDeliverables={(meeting) => {
              void refreshStatus();
              setDeliverablesTarget(meeting);
            }}
          />
        )}

        {section === 'ajustes' && (
          <SettingsMobileView
            systemStatus={systemStatus}
            installPrompt={installPrompt}
            onInstallApp={handleInstallApp}
            onRefreshStatus={refreshStatus}
          />
        )}
      </main>

      <FinishMeetingDialog
        open={Boolean(deliverablesTarget)}
        meeting={deliverablesTarget}
        systemStatus={systemStatus}
        onClose={() => setDeliverablesTarget(null)}
        onGenerated={(updated) => {
          setDeliverablesTarget(updated);
          void refreshMeetings();
        }}
      />
    </div>
  );
}
