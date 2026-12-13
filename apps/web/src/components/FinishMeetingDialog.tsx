import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  DELIVERABLE_CATALOG,
  type DeliverableId,
  type GenerateDeliverablesResponse,
  type LlmMode,
  type MeetingDetail,
  type SystemStatus,
} from '@transcriptor/shared';
import { dataService } from '../services/dataService.js';

interface FinishMeetingDialogProps {
  open: boolean;
  meeting: MeetingDetail | null;
  systemStatus: SystemStatus | null;
  onClose: () => void;
  onGenerated: (updatedMeeting: MeetingDetail) => void;
}

export function FinishMeetingDialog({
  open,
  meeting,
  systemStatus,
  onClose,
  onGenerated,
}: FinishMeetingDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const extraId = useId();
  const modelSelectId = useId();

  const [selectedIds, setSelectedIds] = useState<DeliverableId[]>(
    DELIVERABLE_CATALOG.filter((d) => d.porDefecto).map((d) => d.id),
  );
  const [mode, setMode] = useState<LlmMode>('export-prompt');
  const [ollamaModel, setOllamaModel] = useState('');
  const [extraInstructions, setExtraInstructions] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState<GenerateDeliverablesResponse | null>(null);
  const [copiedId, setCopiedId] = useState<string>('');

  const isServerMode = systemStatus?.modoEjecucion === 'servidor';

  useEffect(() => {
    if (!isServerMode && mode !== 'export-prompt') {
      setMode('export-prompt');
    }
  }, [isServerMode, mode]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      setErrorMsg('');
      setCopiedId('');
      setResult(null);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback de light-dismiss para navegadores sin soporte nativo de `closedby="any"` (p. ej. Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    let cleanupPointer = () => {};
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupPointer = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupPointer();
    };
  }, [onClose]);

  useEffect(() => {
    const models = systemStatus?.llmEstado.ollama.modelosDisponibles;
    if (models && models.length > 0 && !ollamaModel) {
      setOllamaModel(systemStatus.llmEstado.ollama.modelo || models[0]!);
    }
  }, [systemStatus, ollamaModel]);

  const toggleDeliverable = (id: DeliverableId) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!meeting) return;
    if (selectedIds.length === 0) {
      setErrorMsg('Selecciona al menos un entregable antes de generar.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const generated = await dataService.generateDeliverables(meeting.metadatos.id, {
        modo: mode,
        entregables: selectedIds,
        modelo: mode === 'ollama' && ollamaModel ? ollamaModel : undefined,
        instruccionesExtra: extraInstructions.trim() || undefined,
      });
      setResult(generated);
      const refreshed = await dataService.getMeeting(meeting.metadatos.id);
      onGenerated(refreshed);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId(''), 2000);
    } catch {
      setErrorMsg('No se pudo copiar automáticamente; selecciona el texto manualmente.');
    }
  };

  const ollamaStatus = systemStatus?.llmEstado.ollama;
  const geminiStatus = systemStatus?.llmEstado.gemini;

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-header">
        <div>
          <p className="badge badge-ok">Solo texto · Audio eliminado de RAM</p>
          <h1 id={titleId} className="dialog-title">
            Reunión finalizada · Crear entregables
          </h1>
          {meeting && (
            <p className="muted-text">
              {meeting.metadatos.titulo} ({meeting.metadatos.iniciadaFechaEs}{' '}
              {meeting.metadatos.iniciadaHora24} · Duración {meeting.metadatos.duracionFormato})
            </p>
          )}
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => dialogRef.current?.close()}
        >
          Cerrar
        </button>
      </div>

      <form className="dialog-form" onSubmit={handleSubmit}>
        <fieldset className="field-group">
          <legend>1. Qué entregables preparar (método reunion-a-entregables)</legend>
          <div className="checkbox-grid">
            {DELIVERABLE_CATALOG.map((spec) => {
              const checked = selectedIds.includes(spec.id);
              const inputId = `deliv-${spec.id}`;
              return (
                <div key={spec.id} className="option-card">
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleDeliverable(spec.id)}
                  />
                  <label htmlFor={inputId} className="option-label">
                    <strong>{spec.titulo}</strong>
                    <span>{spec.descripcion}</span>
                  </label>
                </div>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="field-group">
          <legend>2. Cómo procesar la transcripción de texto</legend>
          <div className="radio-stack">
            <div className="option-card">
              <input
                id="modo-export"
                name="llm-mode"
                type="radio"
                checked={mode === 'export-prompt'}
                onChange={() => setMode('export-prompt')}
              />
              <label htmlFor="modo-export" className="option-label">
                <strong>Copiar / Exportar paquete para Gemini o tu agente (0 €, sin API)</strong>
                <span>
                  Prepara el prompt completo con las reglas de reunion-a-entregables sin enviar
                  datos a ningún servicio externo.
                </span>
              </label>
            </div>

            {isServerMode && (
              <>
                <div className="option-card">
                  <input
                    id="modo-ollama"
                    name="llm-mode"
                    type="radio"
                    checked={mode === 'ollama'}
                    onChange={() => setMode('ollama')}
                  />
                  <label htmlFor="modo-ollama" className="option-label">
                    <strong>
                      Ollama local (100 % privado en servidor){' '}
                      {ollamaStatus?.ok ? '· Conectado' : '· Sin conexión'}
                    </strong>
                    <span>{ollamaStatus?.detalle ?? 'Comprobando estado de Ollama local...'}</span>
                  </label>
                </div>

                <div className="option-card">
                  <input
                    id="modo-gemini"
                    name="llm-mode"
                    type="radio"
                    checked={mode === 'gemini'}
                    onChange={() => setMode('gemini')}
                  />
                  <label htmlFor="modo-gemini" className="option-label">
                    <strong>
                      Gemini API bajo demanda (solo texto){' '}
                      {geminiStatus?.ok ? '· Lista' : '· API key opcional'}
                    </strong>
                    <span>{geminiStatus?.detalle ?? 'Comprobando estado de Gemini API...'}</span>
                  </label>
                </div>
              </>
            )}
          </div>

          {mode === 'ollama' &&
            ollamaStatus?.modelosDisponibles &&
            ollamaStatus.modelosDisponibles.length > 0 && (
              <div className="field-inline">
                <label htmlFor={modelSelectId}>Modelo Ollama local</label>
                <select
                  id={modelSelectId}
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                >
                  {ollamaStatus.modelosDisponibles.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            )}
        </fieldset>

        <div className="field-inline">
          <label htmlFor={extraId}>Indicaciones opcionales (audiencia, foco o formato)</label>
          <textarea
            id={extraId}
            rows={2}
            value={extraInstructions}
            onChange={(e) => setExtraInstructions(e.target.value)}
            placeholder="Ejemplo: destacar bloqueos técnicos y fechas límite de esta semana."
          />
        </div>

        {errorMsg && (
          <div role="alert" className="alert alert-error">
            {errorMsg}
          </div>
        )}

        <div className="dialog-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => dialogRef.current?.close()}
          >
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading
              ? 'Procesando transcripción...'
              : mode === 'export-prompt'
                ? 'Preparar paquete para copiar'
                : 'Generar entregables'}
          </button>
        </div>
      </form>

      {result && (
        <section className="dialog-results" aria-live="polite">
          <h2>Resultado listo ({result.modeloUsado ?? result.modo})</h2>
          {result.promptExportado && (
            <div className="result-block">
              <div className="result-toolbar">
                <strong>Prompt completo para Gemini o Antigravity</strong>
                <div className="toolbar-buttons">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void copyText('prompt', result.promptExportado!)}
                  >
                    {copiedId === 'prompt' ? 'Copiado' : 'Copiar todo'}
                  </button>
                  {meeting && (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() =>
                          void dataService.downloadFile(
                            meeting.metadatos.id,
                            'prompt-para-agente.md',
                          )
                        }
                      >
                        Descargar prompt .md
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() =>
                          void dataService.downloadFile(meeting.metadatos.id, 'transcripcion.md')
                        }
                      >
                        Descargar transcripción .md
                      </button>
                    </>
                  )}
                </div>
              </div>
              <pre className="markdown-preview">{result.promptExportado}</pre>
            </div>
          )}

          {!result.promptExportado &&
            result.entregables.map((item) => (
              <div key={item.id} className="result-block">
                <div className="result-toolbar">
                  <strong>
                    {item.titulo} ({item.generadoEn24h})
                  </strong>
                  <div className="toolbar-buttons">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => void copyText(item.id, item.contenido)}
                    >
                      {copiedId === item.id ? 'Copiado' : 'Copiar Markdown'}
                    </button>
                    {meeting && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() =>
                          void dataService.downloadFile(meeting.metadatos.id, item.archivoMd)
                        }
                      >
                        Descargar {item.archivoMd}
                      </button>
                    )}
                  </div>
                </div>
                <pre className="markdown-preview">{item.contenido}</pre>
              </div>
            ))}
        </section>
      )}
    </dialog>
  );
}
