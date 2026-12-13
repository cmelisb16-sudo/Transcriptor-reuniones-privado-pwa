import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  BROWSER_WHISPER_MODELS,
  type AsrProviderId,
  type BrowserWhisperModelId,
  type MarkerKind,
  type MeetingDetail,
  type SystemStatus,
  type TranscriptSegment,
  formatElapsedTimestamp,
} from '@transcriptor/shared';
import {
  BrowserWhisperClient,
  type BrowserWhisperProgress,
  MockBrowserTranscriber,
} from '../audio/browserWhisperClient.js';
import { type CaptureStatus, RamAudioCapture } from '../audio/ramAudioCapture.js';
import { dataService } from '../services/dataService.js';
import { TranscriptionWsClient } from '../services/wsClient.js';

interface LiveMeetingViewProps {
  systemStatus: SystemStatus | null;
  onMeetingFinished: (meeting: MeetingDetail) => void;
  onMeetingsChanged: () => void;
}

const MARKER_PRESETS: Array<{ kind: MarkerKind; label: string; prefix: string }> = [
  { kind: 'decision', label: 'Decisión', prefix: 'Decisión acordada: ' },
  { kind: 'tarea', label: 'Tarea', prefix: 'Tarea propuesta: ' },
  { kind: 'plazo', label: 'Plazo', prefix: 'Plazo / fecha clave: ' },
  { kind: 'duda', label: 'Duda', prefix: 'Pendiente de confirmar: ' },
];

export function LiveMeetingView({
  systemStatus,
  onMeetingFinished,
  onMeetingsChanged,
}: LiveMeetingViewProps) {
  const titleInputId = useId();
  const participantsInputId = useId();
  const manualInputId = useId();
  const browserModelSelectId = useId();

  const [title, setTitle] = useState('');
  const [participantsText, setParticipantsText] = useState('');
  const [asrProvider, setAsrProvider] = useState<AsrProviderId>('browser-whisper');
  const [browserModelId, setBrowserModelId] = useState<BrowserWhisperModelId>(
    'onnx-community/whisper-base',
  );
  const [modelProgress, setModelProgress] = useState<BrowserWhisperProgress | null>(null);

  const [activeMeeting, setActiveMeeting] = useState<MeetingDetail | null>(null);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [captureStatus, setCaptureStatus] = useState<CaptureStatus>({
    recording: false,
    paused: false,
    level: 0,
    wakeLockActive: false,
  });
  const [micActive, setMicActive] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [manualText, setManualText] = useState('');
  const [statusNotice, setStatusNotice] = useState<{
    level: 'info' | 'aviso' | 'error';
    text: string;
  } | null>(null);
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [editingSegmentText, setEditingSegmentText] = useState('');
  const [busy, setBusy] = useState(false);
  const [transcribingCount, setTranscribingCount] = useState(0);

  const captureRef = useRef<RamAudioCapture | null>(null);
  const wsRef = useRef<TranscriptionWsClient | null>(null);
  const browserWhisperRef = useRef<BrowserWhisperClient | null>(null);
  const mockBrowserRef = useRef<MockBrowserTranscriber | null>(null);
  const startedAtMsRef = useRef<number>(0);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());

  const browserSupport = RamAudioCapture.checkBrowserSupport();
  const isServerMode = systemStatus?.modoEjecucion === 'servidor';

  useEffect(() => {
    if (!systemStatus || activeMeeting) return;
    if (systemStatus.modoEjecucion === 'autonomo') {
      setAsrProvider('browser-whisper');
    } else if (systemStatus.asrEstado['whisper-local']?.ok) {
      setAsrProvider('whisper-local');
    } else {
      setAsrProvider('browser-whisper');
    }
  }, [systemStatus, activeMeeting]);

  useEffect(() => {
    if (!activeMeeting || activeMeeting.metadatos.estado === 'finalizada') return;
    const timer = window.setInterval(() => {
      if (startedAtMsRef.current > 0) {
        setElapsedMs(Math.max(0, Date.now() - startedAtMsRef.current));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeMeeting]);

  useEffect(() => {
    return () => {
      void captureRef.current?.stop();
      wsRef.current?.close();
      browserWhisperRef.current?.dispose();
    };
  }, []);

  const parseParticipants = (raw: string): string[] =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const appendOrUpdateSegment = (incoming: TranscriptSegment) => {
    setSegments((prev) => {
      if (prev.some((s) => s.id === incoming.id)) return prev;
      return [...prev, incoming];
    });
  };

  const persistLocalTextSegment = (
    meetingId: string,
    text: string,
    kind: 'speech' | 'manual' | 'marker' = 'speech',
    markerKind?: MarkerKind,
  ): Promise<void> => {
    const clean = text.trim();
    if (!clean) return Promise.resolve();

    const task = persistQueueRef.current.then(async () => {
      const elapsed = Math.max(0, Date.now() - startedAtMsRef.current);
      const updated = await dataService.updateMeeting(meetingId, {
        nuevoSegmento: {
          text: clean,
          elapsedMs: elapsed,
          kind,
          markerKind,
        },
      });
      setSegments(updated.segmentos);
      setActiveMeeting(updated);
      onMeetingsChanged();
    });

    persistQueueRef.current = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  };

  const connectWsForMeeting = async (meetingId: string, provider: AsrProviderId) => {
    const wsClient = new TranscriptionWsClient();
    await wsClient.connect({
      onMessage: (msg) => {
        if (msg.tipo === 'segmento') {
          appendOrUpdateSegment(msg.segmento);
        } else if (msg.tipo === 'estado') {
          setStatusNotice({ level: msg.nivel, text: msg.mensaje });
        }
      },
      onError: (message) => {
        setStatusNotice({ level: 'error', text: message });
      },
    });
    wsClient.sendControl({
      tipo: 'iniciar',
      reunionId: meetingId,
      proveedorAsr: provider,
    });
    wsRef.current = wsClient;
  };

  const startSession = async (withMicrophone: boolean) => {
    setBusy(true);
    setStatusNotice(null);
    setModelProgress(null);

    try {
      const created = await dataService.createMeeting({
        titulo: title.trim() || undefined,
        participantes: parseParticipants(participantsText),
        proveedorAsr: asrProvider,
      });

      startedAtMsRef.current = new Date(created.metadatos.iniciadaEn).getTime();
      setActiveMeeting(created);
      setSegments(created.segmentos);
      setElapsedMs(0);

      if (withMicrophone) {
        // Iniciamos primero el micrófono dentro del gesto del usuario para no perder permisos en móvil
        const capture = new RamAudioCapture({
          onPcmChunk: (pcm16Buffer) => {
            if (asrProvider === 'browser-whisper' && browserWhisperRef.current) {
              setTranscribingCount((c) => c + 1);
              void browserWhisperRef.current
                .transcribePcm16(pcm16Buffer)
                .then((text) => persistLocalTextSegment(created.metadatos.id, text, 'speech'))
                .catch((err: unknown) => {
                  setStatusNotice({
                    level: 'error',
                    text:
                      err instanceof Error
                        ? err.message
                        : 'Error transcribiendo el fragmento en el navegador.',
                  });
                })
                .finally(() => {
                  setTranscribingCount((c) => Math.max(0, c - 1));
                });
              return;
            }

            if (asrProvider === 'mock' && mockBrowserRef.current) {
              const text = mockBrowserRef.current.transcribePcm16(pcm16Buffer);
              void persistLocalTextSegment(created.metadatos.id, text, 'speech');
              return;
            }

            wsRef.current?.sendPcmChunk(pcm16Buffer);
          },
          onStatus: (st) => {
            setCaptureStatus(st);
          },
          onError: (message) => {
            setStatusNotice({ level: 'error', text: message });
          },
          onBackgroundWarning: (warning) => {
            setStatusNotice({ level: 'aviso', text: warning });
          },
        });

        capture.setDispatchEnabled(asrProvider !== 'browser-whisper');
        await capture.start();
        captureRef.current = capture;
        setMicActive(true);

        if (asrProvider === 'browser-whisper') {
          const client = new BrowserWhisperClient();
          browserWhisperRef.current = client;
          setStatusNotice({
            level: 'info',
            text: 'Micrófono activo. Preparando Whisper en este navegador (sin enviar tu voz a ningún servidor)...',
          });
          const loaded = await client.loadModel(browserModelId, setModelProgress);
          capture.setDispatchEnabled(true);
          setStatusNotice({
            level: 'info',
            text: `Escuchando y transcribiendo en vivo en español (${loaded.dispositivo === 'webgpu' ? 'WebGPU' : 'WebAssembly'}). Audio solo en RAM.`,
          });
        } else if (asrProvider === 'mock') {
          mockBrowserRef.current = new MockBrowserTranscriber();
          setStatusNotice({
            level: 'info',
            text: 'Transcripción simulada en vivo iniciada. El audio se procesa solo en RAM y nunca se guarda.',
          });
        } else if (isServerMode && asrProvider === 'whisper-local') {
          await connectWsForMeeting(created.metadatos.id, asrProvider);
          setStatusNotice({
            level: 'info',
            text: 'Transcripción en vivo iniciada con servidor local. Audio solo en RAM.',
          });
        }
      } else {
        if (asrProvider === 'mock') {
          mockBrowserRef.current = new MockBrowserTranscriber();
        }
        if (isServerMode && asrProvider === 'whisper-local') {
          await connectWsForMeeting(created.metadatos.id, asrProvider);
        }
        setMicActive(false);
        setStatusNotice({
          level: 'info',
          text: 'Reunión iniciada en modo solo texto (puedes escribir notas, marcadores o simular audio en RAM).',
        });
      }

      onMeetingsChanged();
    } catch (err) {
      await captureRef.current?.stop();
      captureRef.current = null;
      wsRef.current?.close();
      wsRef.current = null;
      browserWhisperRef.current?.dispose();
      browserWhisperRef.current = null;
      setMicActive(false);
      setActiveMeeting(null);
      setStatusNotice({
        level: 'error',
        text: (err as Error).message || 'No se pudo iniciar la reunión.',
      });
    } finally {
      setBusy(false);
    }
  };

  const togglePause = () => {
    if (!captureRef.current) return;
    const nextPaused = !captureStatus.paused;
    captureRef.current.setPaused(nextPaused);
    setStatusNotice({
      level: 'info',
      text: nextPaused
        ? 'Micrófono en pausa (no se captura ni se envía audio).'
        : 'Micrófono reanudado en RAM.',
    });
  };

  const sendMockRamPulse = async () => {
    if (!activeMeeting) return;
    const sampleCount = 16_000 / 2;
    const pcm = new Int16Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      pcm[i] = Math.round(Math.sin(i * 0.08) * 1400);
    }

    if (wsRef.current) {
      wsRef.current.sendPcmChunk(pcm.buffer);
      if (pcm.buffer.byteLength > 0) pcm.fill(0);
      return;
    }

    if (!mockBrowserRef.current) {
      mockBrowserRef.current = new MockBrowserTranscriber();
    }
    const text = mockBrowserRef.current.transcribePcm16(pcm.buffer);
    if (pcm.buffer.byteLength > 0) pcm.fill(0);
    await persistLocalTextSegment(activeMeeting.metadatos.id, text, 'speech');
  };

  const addMarker = async (preset: (typeof MARKER_PRESETS)[number]) => {
    if (!activeMeeting) return;
    const custom = manualText.trim();
    const text = custom || `${preset.prefix}añadir detalle`;
    setManualText('');

    if (wsRef.current) {
      wsRef.current.sendControl({
        tipo: 'marcador',
        texto: text,
        markerKind: preset.kind,
        elapsedMs,
      });
      return;
    }

    await persistLocalTextSegment(activeMeeting.metadatos.id, text, 'marker', preset.kind);
  };

  const handleManualSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeMeeting) return;
    const clean = manualText.trim();
    if (!clean) return;
    setManualText('');

    await persistLocalTextSegment(activeMeeting.metadatos.id, clean, 'manual');
  };

  const handleManualKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      e.currentTarget.form?.requestSubmit();
    }
  };

  const saveEditedSegment = async (segmentId: string) => {
    if (!activeMeeting) return;
    const nextSegments = segments.map((s) =>
      s.id === segmentId ? { ...s, text: editingSegmentText.trim() } : s,
    );
    const updated = await dataService.updateMeeting(activeMeeting.metadatos.id, {
      segmentos: nextSegments,
    });
    setSegments(updated.segmentos);
    setActiveMeeting(updated);
    setEditingSegmentId(null);
    setEditingSegmentText('');
    onMeetingsChanged();
  };

  const handleFinishMeeting = async () => {
    if (!activeMeeting) return;
    setBusy(true);
    try {
      await captureRef.current?.stop();
      captureRef.current = null;
      setMicActive(false);

      wsRef.current?.sendControl({ tipo: 'finalizar' });
      wsRef.current?.close();
      wsRef.current = null;

      browserWhisperRef.current?.dispose();
      browserWhisperRef.current = null;

      const finished = await dataService.finishMeeting(activeMeeting.metadatos.id, elapsedMs);
      setActiveMeeting(finished);
      setSegments(finished.segmentos);
      onMeetingsChanged();
      onMeetingFinished(finished);
    } catch (err) {
      setStatusNotice({
        level: 'error',
        text: (err as Error).message || 'No se pudo finalizar la reunión.',
      });
    } finally {
      setBusy(false);
    }
  };

  const resetForNewMeeting = () => {
    setActiveMeeting(null);
    setSegments([]);
    setTitle('');
    setParticipantsText('');
    setElapsedMs(0);
    setModelProgress(null);
    setStatusNotice(null);
  };

  const whisperServerHealth = systemStatus?.asrEstado['whisper-local'];
  const browserWhisperHealth = systemStatus?.asrEstado['browser-whisper'];

  return (
    <section className="panel-stack" aria-labelledby="live-heading">
      <div className="card">
        <div className="card-header">
          <div>
            <h1 id="live-heading">Nueva reunión en vivo</h1>
            <p className="muted-text">
              El audio se transcribe en memoria RAM y se descarta al instante. Solo se conservan
              textos en Markdown.
            </p>
          </div>
          {activeMeeting && (
            <div className="clock-pill" aria-label="Duración y hora de inicio en formato 24 horas">
              <span>Inicio {activeMeeting.metadatos.iniciadaHora24}</span>
              <strong>{formatElapsedTimestamp(elapsedMs)}</strong>
            </div>
          )}
        </div>

        {!activeMeeting ? (
          <div className="form-stack">
            <div className="field-inline">
              <label htmlFor={titleInputId}>Título de la reunión (opcional)</label>
              <input
                id={titleInputId}
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ejemplo: Seguimiento semanal de proyecto"
                enterKeyHint="next"
              />
            </div>

            <div className="field-inline">
              <label htmlFor={participantsInputId}>
                Participantes (opcional, separados por comas)
              </label>
              <input
                id={participantsInputId}
                type="text"
                value={participantsText}
                onChange={(e) => setParticipantsText(e.target.value)}
                placeholder="Carlos, Laura, Marta"
                enterKeyHint="done"
              />
            </div>

            <fieldset className="field-group">
              <legend>Motor de transcripción sin API</legend>
              <div className="radio-stack">
                <div className="option-card">
                  <input
                    id="asr-browser-whisper"
                    name="asr-provider"
                    type="radio"
                    checked={asrProvider === 'browser-whisper'}
                    onChange={() => setAsrProvider('browser-whisper')}
                  />
                  <label htmlFor="asr-browser-whisper" className="option-label">
                    <strong>Whisper en este navegador (100 % autónomo · Sin servidor ni API)</strong>
                    <span>
                      {browserWhisperHealth?.detalle ??
                        'Descarga el modelo una sola vez en la caché del dispositivo donde lo uses (WebGPU o WebAssembly).'}
                    </span>
                  </label>
                </div>

                {isServerMode && (
                  <div className="option-card">
                    <input
                      id="asr-whisper"
                      name="asr-provider"
                      type="radio"
                      checked={asrProvider === 'whisper-local'}
                      onChange={() => setAsrProvider('whisper-local')}
                    />
                    <label htmlFor="asr-whisper" className="option-label">
                      <strong>
                        Whisper en servidor PC{' '}
                        {whisperServerHealth?.ok ? '· Conectado' : '· Sin iniciar'}
                      </strong>
                      <span>
                        {whisperServerHealth?.detalle ??
                          'Usa whisper-server en el ordenador anfitrión.'}
                      </span>
                    </label>
                  </div>
                )}

                <div className="option-card">
                  <input
                    id="asr-mock"
                    name="asr-provider"
                    type="radio"
                    checked={asrProvider === 'mock'}
                    onChange={() => setAsrProvider('mock')}
                  />
                  <label htmlFor="asr-mock" className="option-label">
                    <strong>Modo prueba local (simulador en español)</strong>
                    <span>
                      Ideal para verificar la app y las actas al instante sin descargar ningún
                      modelo.
                    </span>
                  </label>
                </div>
              </div>

              {asrProvider === 'browser-whisper' && (
                <div className="field-inline">
                  <label htmlFor={browserModelSelectId}>
                    Tamaño del modelo para este dispositivo
                  </label>
                  <select
                    id={browserModelSelectId}
                    value={browserModelId}
                    onChange={(e) => setBrowserModelId(e.target.value as BrowserWhisperModelId)}
                  >
                    {BROWSER_WHISPER_MODELS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.nombre} ({opt.tamanoAprox}) — {opt.recomendacion}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </fieldset>

            <div className="privacy-inline-note">
              <strong>Antes de activar el micrófono:</strong> el navegador pedirá acceso temporal al
              micrófono únicamente para transcribir tu voz en memoria RAM. Nunca se guarda audio ni
              se envía fuera de tu dispositivo.
            </div>

            {!browserSupport.supported && (
              <div role="alert" className="alert alert-warn">
                <strong>Aviso de micrófono en móvil:</strong> {browserSupport.reason} Puedes iniciar
                en «Modo solo texto» o abrir la versión HTTPS en GitHub Pages.
              </div>
            )}

            <div className="action-row">
              <button
                type="button"
                className="btn btn-primary btn-large"
                disabled={busy || !browserSupport.supported}
                onClick={() => void startSession(true)}
              >
                {busy ? 'Preparando motor en RAM...' : 'Iniciar reunión con micrófono'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-large"
                disabled={busy}
                onClick={() => void startSession(false)}
              >
                Iniciar en modo solo texto
              </button>
            </div>
          </div>
        ) : (
          <div className="live-controls">
            {modelProgress && !modelProgress.listo && (
              <div className="meter-box">
                <label htmlFor="model-progress">{modelProgress.estado}</label>
                <progress id="model-progress" max={100} value={modelProgress.porcentaje} />
              </div>
            )}

            <div className="meter-row">
              <div className="meter-box">
                <label htmlFor="mic-level">
                  {micActive
                    ? captureStatus.paused
                      ? 'Micrófono en pausa'
                      : 'Nivel de voz en RAM'
                    : 'Sesión solo texto activa'}
                </label>
                <progress
                  id="mic-level"
                  max={1}
                  value={micActive && !captureStatus.paused ? captureStatus.level : 0}
                />
              </div>
              <span className="badge badge-neutral">
                {transcribingCount > 0
                  ? 'Transcribiendo fragmento en RAM...'
                  : captureStatus.wakeLockActive
                    ? 'Pantalla activa (Wake Lock)'
                    : `Motor: ${activeMeeting.metadatos.proveedorAsr}`}
              </span>
            </div>

            {micActive && (
              <p className="muted-text">
                Consejo en móvil: mantén la aplicación visible en pantalla mientras habla el equipo
                para evitar que el sistema pause el micrófono en segundo plano.
              </p>
            )}

            <div className="action-row">
              {activeMeeting.metadatos.estado === 'en-curso' ? (
                <>
                  {micActive && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-large"
                      onClick={togglePause}
                    >
                      {captureStatus.paused ? 'Reanudar micrófono' : 'Pausar micrófono'}
                    </button>
                  )}

                  {activeMeeting.metadatos.proveedorAsr === 'mock' && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-large"
                      onClick={() => void sendMockRamPulse()}
                    >
                      Simular frase en RAM
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-finish btn-large"
                    disabled={busy}
                    onClick={() => void handleFinishMeeting()}
                  >
                    Reunión finalizada
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-large"
                    onClick={() => onMeetingFinished(activeMeeting)}
                  >
                    Abrir panel de actas y entregables
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-large"
                    onClick={resetForNewMeeting}
                  >
                    Empezar nueva reunión
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {statusNotice && (
          <div
            role={statusNotice.level === 'error' ? 'alert' : 'status'}
            aria-live={statusNotice.level === 'error' ? 'assertive' : 'polite'}
            className={`alert alert-${statusNotice.level === 'error' ? 'error' : statusNotice.level === 'aviso' ? 'warn' : 'info'}`}
          >
            {statusNotice.text}
          </div>
        )}
      </div>

      {activeMeeting && (
        <div className="card">
          <h2>Transcripción y marcadores en vivo</h2>

          {activeMeeting.metadatos.estado === 'en-curso' && (
            <form className="manual-entry-form" onSubmit={handleManualSubmit}>
              <label htmlFor={manualInputId}>
                Añadir nota manual o escribir texto rápido antes de pulsar marcador
              </label>
              <textarea
                id={manualInputId}
                rows={2}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                onKeyDown={handleManualKeyDown}
                placeholder="Escribe una nota, decisión o fecha (Enter añade nota; Shift+Enter salto de línea)"
              />
              <div className="marker-row">
                <button type="submit" className="btn btn-secondary">
                  Añadir nota
                </button>
                {MARKER_PRESETS.map((preset) => (
                  <button
                    key={preset.kind}
                    type="button"
                    className="btn btn-chip"
                    onClick={() => void addMarker(preset)}
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            </form>
          )}

          {segments.length === 0 ? (
            <p className="empty-state">
              Esperando primeros fragmentos de voz o notas manuales...
            </p>
          ) : (
            <ol className="transcript-list" aria-live="polite">
              {segments.map((seg) => (
                <li key={seg.id} className={`segment-item segment-${seg.kind ?? 'speech'}`}>
                  <div className="segment-meta">
                    <span className="segment-time">
                      [{seg.timestamp24}] · {seg.wallClock24}
                    </span>
                    {seg.kind === 'marker' && (
                      <span className="badge badge-marker">
                        {(seg.markerKind ?? 'nota').toUpperCase()}
                      </span>
                    )}
                    {seg.kind === 'manual' && <span className="badge badge-neutral">NOTA</span>}
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => {
                        setEditingSegmentId(seg.id);
                        setEditingSegmentText(seg.text);
                      }}
                    >
                      Editar <span className="visually-hidden">segmento {seg.timestamp24}</span>
                    </button>
                  </div>

                  {editingSegmentId === seg.id ? (
                    <div className="segment-edit">
                      <textarea
                        rows={2}
                        aria-label={`Editar texto del segmento ${seg.timestamp24}`}
                        value={editingSegmentText}
                        onChange={(e) => setEditingSegmentText(e.target.value)}
                      />
                      <div className="toolbar-buttons">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void saveEditedSegment(seg.id)}
                        >
                          Guardar cambio
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => setEditingSegmentId(null)}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="segment-text">{seg.text}</p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
