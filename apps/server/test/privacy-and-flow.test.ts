import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { WebSocket } from 'ws';
import type {
  GenerateDeliverablesResponse,
  MeetingDetail,
  MeetingSummary,
  SystemStatus,
  WsServerMessage,
} from '@transcriptor/shared';
import { createServerApp } from '../src/app.js';
import { RamAudioSession } from '../src/audio/ramAudioSession.js';
import { MockAsrProvider } from '../src/providers/asr/mockAsr.js';

const AUDIO_EXTENSIONS = new Set([
  '.wav',
  '.mp3',
  '.webm',
  '.ogg',
  '.m4a',
  '.flac',
  '.aac',
  '.opus',
  '.pcm',
  '.wma',
]);

function collectFilesRecursively(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe('Privacidad estricta en RAM y flujo completo de reunión', () => {
  it('sobrescribe con ceros el búfer PCM en RAM tras transcribir un segmento', async () => {
    const session = new RamAudioSession(new MockAsrProvider());
    const pcmChunk = Buffer.alloc(16_000, 0x5a); // 500 ms PCM16 no nulo

    const outcome = await session.processPcmChunk(pcmChunk);
    assert.ok(outcome);
    assert.ok(outcome.text.length > 0);
    assert.equal(outcome.bytesWiped, 16_000);
    assert.equal(
      pcmChunk.every((byte) => byte === 0),
      true,
      'El buffer PCM original debe quedar completamente borrado con ceros',
    );
  });

  it('transcribe por WebSocket sin guardar audio, usa 24h, genera entregables y busca en FTS5', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'transcriptor-test-'));
    const serverApp = createServerApp({
      HOST: '127.0.0.1',
      PORT: 0,
      DATA_DIR: tempDir,
      ASR_PROVIDER: 'mock',
      GEMINI_API_KEY: '',
    });

    await new Promise<void>((resolve) => {
      serverApp.httpServer.listen(0, '127.0.0.1', () => resolve());
    });

    const address = serverApp.httpServer.address();
    assert.ok(address && typeof address === 'object');
    const baseHttp = `http://127.0.0.1:${address.port}`;
    const baseWs = `ws://127.0.0.1:${address.port}/ws/transcripcion`;

    try {
      // 1. Estado del sistema
      const statusRes = await fetch(`${baseHttp}/api/estado`);
      assert.equal(statusRes.status, 200);
      const status = (await statusRes.json()) as SystemStatus;
      assert.equal(status.audioAlmacenado, false);
      assert.equal(status.privacidad.almacenamientoAudioDeshabilitado, true);
      assert.equal(status.llmEstado.exportPrompt.ok, true);
      assert.doesNotMatch(status.horaActual24, /\b(AM|PM)\b/i);

      // 2. Crear reunión
      const createRes = await fetch(`${baseHttp}/api/reuniones`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titulo: 'Revisión Arquitectura Privada',
          participantes: ['Carlos', 'Ana'],
          proveedorAsr: 'mock',
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as MeetingDetail;
      assert.equal(created.metadatos.audioAlmacenado, false);
      assert.match(created.metadatos.iniciadaHora24, /^\d{2}:\d{2}$/);

      // 3. Conectar WebSocket, enviar audio binario en RAM + marcador y finalizar
      const receivedSegments: string[] = [];
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(baseWs);
        let audioSent = false;
        let markerSent = false;

        ws.on('error', reject);
        ws.on('open', () => {
          ws.send(
            JSON.stringify({
              tipo: 'iniciar',
              reunionId: created.metadatos.id,
              proveedorAsr: 'mock',
            }),
          );
        });

        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString('utf8')) as WsServerMessage;
          if (msg.tipo === 'listo' && !audioSent) {
            audioSent = true;
            const pcm16 = Buffer.alloc(16_000, 0x11); // 500 ms en RAM
            ws.send(pcm16);
            pcm16.fill(0);
          } else if (msg.tipo === 'segmento') {
            receivedSegments.push(msg.segmento.text);
            assert.match(msg.segmento.timestamp24, /^\d{2}:\d{2}:\d{2}$/);
            assert.match(msg.segmento.wallClock24, /^\d{2}:\d{2}$/);
            if (!markerSent) {
              markerSent = true;
              ws.send(
                JSON.stringify({
                  tipo: 'marcador',
                  texto: 'Acordamos revisar el prototipo a las 18:00',
                  markerKind: 'decision',
                  elapsedMs: 12_000,
                }),
              );
            } else {
              ws.send(JSON.stringify({ tipo: 'finalizar' }));
            }
          } else if (msg.tipo === 'finalizada') {
            ws.close();
            resolve();
          }
        });
      });

      assert.equal(receivedSegments.length, 2);

      // 4. Finalizar por REST y generar entregables (modo export-prompt)
      const finishRes = await fetch(
        `${baseHttp}/api/reuniones/${created.metadatos.id}/finalizar`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ duracionMs: 15_000 }),
        },
      );
      assert.equal(finishRes.status, 200);

      const delivRes = await fetch(
        `${baseHttp}/api/reuniones/${created.metadatos.id}/entregables`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            modo: 'export-prompt',
            entregables: ['acta', 'tareas'],
          }),
        },
      );
      assert.equal(delivRes.status, 200);
      const delivData = (await delivRes.json()) as GenerateDeliverablesResponse;
      assert.ok(delivData.promptExportado);
      assert.match(delivData.promptExportado, /<transcripcion_reunion>/);
      assert.match(delivData.promptExportado, /Por asignar/);
      assert.match(delivData.promptExportado, /Sin fecha/);
      assert.match(delivData.promptExportado, /Pendiente de confirmar/);
      assert.equal(delivData.entregables.length, 2);

      // 5. Verificar que NO existe ningún archivo de audio en disco y sí .md/.json en español 24h
      const diskFiles = collectFilesRecursively(tempDir);
      for (const file of diskFiles) {
        const ext = path.extname(file).toLowerCase();
        assert.equal(
          AUDIO_EXTENSIONS.has(ext),
          false,
          `Se encontró un archivo de audio prohibido en disco: ${file}`,
        );
      }

      const meetingFolder = path.join(tempDir, 'reuniones', created.metadatos.carpeta);
      const transcriptMd = fs.readFileSync(path.join(meetingFolder, 'transcripcion.md'), 'utf8');
      assert.match(transcriptMd, /Audio no almacenado/);
      assert.doesNotMatch(transcriptMd, /\b(AM|PM)\b/i);
      assert.ok(fs.existsSync(path.join(meetingFolder, 'acta.md')));
      assert.ok(fs.existsSync(path.join(meetingFolder, 'tareas.md')));
      assert.ok(fs.existsSync(path.join(meetingFolder, 'prompt-para-agente.md')));

      // 6. Búsqueda FTS5 + exportación texto plano + borrado
      const searchRes = await fetch(`${baseHttp}/api/reuniones?q=prototipo`);
      assert.equal(searchRes.status, 200);
      const searchData = (await searchRes.json()) as { reuniones: MeetingSummary[] };
      assert.equal(searchData.reuniones.length, 1);
      assert.equal(searchData.reuniones[0]!.id, created.metadatos.id);

      const txtRes = await fetch(
        `${baseHttp}/api/reuniones/${created.metadatos.id}/exportar/transcripcion.txt`,
      );
      assert.equal(txtRes.status, 200);
      const txtBody = await txtRes.text();
      assert.match(txtBody, /Acordamos revisar el prototipo a las 18:00/);

      const delRes = await fetch(`${baseHttp}/api/reuniones/${created.metadatos.id}`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 200);

      const afterDelete = await fetch(`${baseHttp}/api/reuniones/${created.metadatos.id}`);
      assert.equal(afterDelete.status, 404);
    } finally {
      await serverApp.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
