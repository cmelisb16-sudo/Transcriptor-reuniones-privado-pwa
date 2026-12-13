import type http from 'node:http';
import type https from 'node:https';
import { type RawData, type WebSocket, WebSocketServer } from 'ws';
import type { WsClientMessage, WsServerMessage } from '@transcriptor/shared';
import { RamAudioSession } from '../audio/ramAudioSession.js';
import { wipeBuffer } from '../audio/wavInMemory.js';
import type { AppConfig } from '../config/env.js';
import type { AsrProviderRegistry } from '../providers/asr/index.js';
import type { MeetingStore } from '../storage/meetingStore.js';

function sendWs(ws: WebSocket, payload: WsServerMessage): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

export function attachTranscriptionWebSocket(deps: {
  server: http.Server | https.Server;
  config: AppConfig;
  store: MeetingStore;
  asrRegistry: AsrProviderRegistry;
}): WebSocketServer {
  const { server, config, store, asrRegistry } = deps;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 2 * 1024 * 1024, // 2 MB máx por bloque PCM en RAM
  });

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname !== '/ws/transcripcion') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    let activeMeetingId: string | null = null;
    let startedAtMs = Date.now();
    let ramSession: RamAudioSession | null = null;
    let queue: Promise<void> = Promise.resolve();

    ws.on('message', (raw, isBinary) => {
      if (!isBinary) {
        queue = queue.then(async () => {
          let msg: WsClientMessage;
          try {
            msg = JSON.parse(rawDataToBuffer(raw).toString('utf8')) as WsClientMessage;
          } catch {
            sendWs(ws, {
              tipo: 'estado',
              nivel: 'error',
              mensaje: 'Mensaje de control WebSocket inválido.',
            });
            return;
          }

          if (msg.tipo === 'iniciar') {
            const meeting = store.getMeeting(msg.reunionId);
            if (!meeting) {
              sendWs(ws, {
                tipo: 'estado',
                nivel: 'error',
                mensaje: `No se encontró la reunión ${msg.reunionId}.`,
              });
              return;
            }

            const requestedProvider =
              msg.proveedorAsr ?? meeting.metadatos.proveedorAsr ?? config.asrProvider;
            if (requestedProvider === 'browser-whisper') {
              activeMeetingId = meeting.metadatos.id;
              startedAtMs = new Date(meeting.metadatos.iniciadaEn).getTime();
              ramSession = null;
              sendWs(ws, {
                tipo: 'estado',
                nivel: 'info',
                mensaje:
                  'Whisper en el navegador transcribe localmente en el dispositivo y guarda solo texto en el servidor.',
              });
              sendWs(ws, {
                tipo: 'listo',
                reunionId: activeMeetingId,
                proveedorAsr: 'browser-whisper',
                audioAlmacenado: false,
              });
              return;
            }

            const providerId = requestedProvider;
            const provider = asrRegistry.get(providerId);
            ramSession = new RamAudioSession(provider);
            activeMeetingId = meeting.metadatos.id;
            startedAtMs = new Date(meeting.metadatos.iniciadaEn).getTime();

            if (providerId !== meeting.metadatos.proveedorAsr) {
              store.updateMeeting(activeMeetingId, { proveedorAsr: providerId });
            }

            sendWs(ws, {
              tipo: 'listo',
              reunionId: activeMeetingId,
              proveedorAsr: providerId,
              audioAlmacenado: false,
            });
            return;
          }

          if (msg.tipo === 'marcador') {
            if (!activeMeetingId) return;
            const text = msg.texto?.trim();
            if (!text) return;
            const elapsed = msg.elapsedMs ?? Math.max(0, Date.now() - startedAtMs);
            const { segment } = store.appendSegment(activeMeetingId, {
              text,
              elapsedMs: elapsed,
              kind: 'marker',
              markerKind: msg.markerKind ?? 'nota',
            });
            sendWs(ws, {
              tipo: 'segmento',
              reunionId: activeMeetingId,
              segmento: segment,
            });
            return;
          }

          if (msg.tipo === 'finalizar') {
            if (!activeMeetingId) return;
            store.finishMeeting(activeMeetingId, Math.max(0, Date.now() - startedAtMs));
            sendWs(ws, { tipo: 'finalizada', reunionId: activeMeetingId });
          }
        });
        return;
      }

      // Bloque binario de audio PCM16 16 kHz mono: se procesa SOLO en RAM y se destruye en `finally`
      const pcmChunk = rawDataToBuffer(raw);
      queue = queue.then(async () => {
        if (!activeMeetingId || !ramSession) {
          wipeBuffer(pcmChunk);
          sendWs(ws, {
            tipo: 'estado',
            nivel: 'aviso',
            mensaje: 'Se recibió audio antes de iniciar sesión en el servidor; bloque descartado de RAM.',
          });
          return;
        }

        try {
          const outcome = await ramSession.processPcmChunk(pcmChunk);
          if (outcome && outcome.text.length > 0) {
            const elapsedMs = Math.max(0, Date.now() - startedAtMs);
            const { segment } = store.appendSegment(activeMeetingId, {
              text: outcome.text,
              elapsedMs,
              kind: 'speech',
            });
            sendWs(ws, {
              tipo: 'segmento',
              reunionId: activeMeetingId,
              segmento: segment,
            });
          }
        } catch (err) {
          sendWs(ws, {
            tipo: 'estado',
            nivel: 'error',
            mensaje: (err as Error).message || 'Error transcribiendo el segmento en memoria.',
          });
        } finally {
          wipeBuffer(pcmChunk);
        }
      });
    });
  });

  return wss;
}
