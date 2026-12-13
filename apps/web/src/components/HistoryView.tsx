import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { MeetingDetail, MeetingSummary } from '@transcriptor/shared';
import { dataService } from '../services/dataService.js';

interface HistoryViewProps {
  meetings: MeetingSummary[];
  onRefresh: (query?: string) => Promise<void>;
  onOpenDeliverables: (meeting: MeetingDetail) => void;
}

export function HistoryView({ meetings, onRefresh, onOpenDeliverables }: HistoryViewProps) {
  const searchInputId = useId();
  const deleteTitleId = useId();
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);

  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<MeetingDetail | null>(null);
  const [activeTab, setActiveTab] = useState<string>('transcripcion');
  const [pendingDelete, setPendingDelete] = useState<MeetingSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;

    if (pendingDelete && !dialog.open) {
      dialog.showModal();
    } else if (!pendingDelete && dialog.open) {
      dialog.close();
    }
  }, [pendingDelete]);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      setPendingDelete(null);
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, []);

  const loadDetail = async (id: string) => {
    setErrorMsg('');
    try {
      const detail = await dataService.getMeeting(id);
      setSelected(detail);
      setActiveTab('transcripcion');
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    await onRefresh(query);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await dataService.deleteMeeting(pendingDelete.id);
      if (selected?.metadatos.id === pendingDelete.id) {
        setSelected(null);
      }
      setPendingDelete(null);
      await onRefresh(query);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  return (
    <section className="panel-stack" aria-labelledby="history-heading">
      <div className="card">
        <h1 id="history-heading">Historial de reuniones (solo texto)</h1>
        <search>
          <form className="search-form" onSubmit={(e) => void handleSearch(e)}>
            <div className="field-inline search-field">
              <label htmlFor={searchInputId}>Buscar por título, transcripción o acuerdos</label>
              <input
                id={searchInputId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ejemplo: presupuesto, entrega, Carlos..."
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <div className="toolbar-buttons">
              <button type="submit" className="btn btn-primary">
                Buscar
              </button>
              {query && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setQuery('');
                    void onRefresh('');
                  }}
                >
                  Limpiar
                </button>
              )}
            </div>
          </form>
        </search>

        {errorMsg && (
          <div role="alert" className="alert alert-error">
            {errorMsg}
          </div>
        )}

        {meetings.length === 0 ? (
          <p className="empty-state">
            No hay reuniones guardadas que coincidan con la búsqueda.
          </p>
        ) : (
          <ul className="meeting-list">
            {meetings.map((item) => (
              <li
                key={item.id}
                className={`meeting-card ${selected?.metadatos.id === item.id ? 'is-selected' : ''}`}
              >
                <div className="meeting-card-main">
                  <div className="meeting-card-meta">
                    <span>
                      {item.iniciadaFechaEs} · {item.iniciadaHora24}
                    </span>
                    <span>Duración {item.duracionFormato}</span>
                    <span>{item.totalSegmentos} segmentos</span>
                    {item.entregablesGenerados.length > 0 && (
                      <span className="badge badge-ok">
                        {item.entregablesGenerados.length} entregables
                      </span>
                    )}
                  </div>
                  <h2>{item.titulo}</h2>
                  {item.vistaPrevia && <p className="muted-text">{item.vistaPrevia}...</p>}
                </div>
                <div className="meeting-card-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void loadDetail(item.id)}
                  >
                    Abrir <span className="visually-hidden">{item.titulo}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setPendingDelete(item)}
                  >
                    Eliminar <span className="visually-hidden">{item.titulo}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selected && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2>{selected.metadatos.titulo}</h2>
              <p className="muted-text">
                {selected.metadatos.iniciadaFechaEs} · {selected.metadatos.iniciadaHora24}
                {selected.metadatos.finalizadaHora24
                  ? ` – ${selected.metadatos.finalizadaHora24}`
                  : ' (en curso)'}{' '}
                · Ref: <code>{selected.metadatos.carpeta}</code>
              </p>
            </div>
            <div className="toolbar-buttons">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenDeliverables(selected)}
              >
                Crear / actualizar actas
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  void dataService.downloadFile(selected.metadatos.id, 'transcripcion.md')
                }
              >
                Descargar .md
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  void dataService.downloadFile(selected.metadatos.id, 'transcripcion.txt')
                }
              >
                Descargar .txt
              </button>
            </div>
          </div>

          <div className="subtabs" role="group" aria-label="Documentos de esta reunión">
            <button
              type="button"
              className={`btn btn-chip ${activeTab === 'transcripcion' ? 'is-active' : ''}`}
              aria-pressed={activeTab === 'transcripcion'}
              onClick={() => setActiveTab('transcripcion')}
            >
              Transcripción
            </button>
            {selected.entregables.map((deliv) => (
              <button
                key={deliv.id}
                type="button"
                className={`btn btn-chip ${activeTab === deliv.id ? 'is-active' : ''}`}
                aria-pressed={activeTab === deliv.id}
                onClick={() => setActiveTab(deliv.id)}
              >
                {deliv.titulo}
              </button>
            ))}
          </div>

          {activeTab === 'transcripcion' ? (
            <pre className="markdown-preview">{selected.transcripcionMarkdown}</pre>
          ) : (
            (() => {
              const found = selected.entregables.find((d) => d.id === activeTab);
              if (!found) return null;
              return (
                <div className="result-block">
                  <div className="result-toolbar">
                    <span>
                      Generado: {found.generadoEn24h} · Modo: {found.modo}
                      {found.modelo ? ` (${found.modelo})` : ''}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() =>
                        void dataService.downloadFile(selected.metadatos.id, found.archivoMd)
                      }
                    >
                      Descargar {found.archivoMd}
                    </button>
                  </div>
                  <pre className="markdown-preview">{found.contenido}</pre>
                </div>
              );
            })()
          )}
        </div>
      )}

      <dialog
        ref={deleteDialogRef}
        className="app-dialog app-dialog-compact"
        aria-labelledby={deleteTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <h1 id={deleteTitleId} className="dialog-title">
          ¿Eliminar esta reunión?
        </h1>
        <p className="muted-text">
          Se borrarán de forma permanente los textos guardados de{' '}
          <strong>{pendingDelete?.titulo}</strong>. Nunca hubo audio guardado.
        </p>
        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-secondary"
            autoFocus
            onClick={() => deleteDialogRef.current?.close()}
          >
            Cancelar
          </button>
          <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()}>
            Eliminar definitivamente
          </button>
        </div>
      </dialog>
    </section>
  );
}
