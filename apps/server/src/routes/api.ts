import { Router } from 'express';
import { z } from 'zod';
import {
  DELIVERABLE_CATALOG,
  type DeliverableId,
  type SystemStatus,
  formatDateEs,
  formatTime24,
} from '@transcriptor/shared';
import type { AppConfig } from '../config/env.js';
import type { AsrProviderRegistry } from '../providers/asr/index.js';
import type { LlmGeneratorRegistry } from '../providers/llm/index.js';
import type { MeetingStore } from '../storage/meetingStore.js';
import { buildDeliverablePromptBundle } from '../templates/reunionAEntregables.js';

const validDeliverableIds = DELIVERABLE_CATALOG.map((d) => d.id) as [
  DeliverableId,
  ...DeliverableId[],
];

const createMeetingSchema = z.object({
  titulo: z.string().trim().max(160).optional(),
  participantes: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  proveedorAsr: z.enum(['browser-whisper', 'whisper-local', 'mock']).optional(),
});

const patchMeetingSchema = z.object({
  titulo: z.string().trim().min(1).max(160).optional(),
  participantes: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  proveedorAsr: z.enum(['browser-whisper', 'whisper-local', 'mock']).optional(),
  nuevoSegmento: z
    .object({
      text: z.string().trim().min(1).max(4000),
      elapsedMs: z.number().min(0).optional(),
      speaker: z.string().trim().max(80).optional(),
      kind: z.enum(['speech', 'manual', 'marker']).optional(),
      markerKind: z.enum(['decision', 'tarea', 'plazo', 'duda', 'nota']).optional(),
    })
    .optional(),
  segmentos: z
    .array(
      z.object({
        id: z.string().min(1),
        elapsedMs: z.number().min(0),
        timestamp24: z.string().min(1),
        wallClock24: z.string().min(1),
        text: z.string().trim().max(8000),
        speaker: z.string().optional(),
        kind: z.enum(['speech', 'manual', 'marker']).optional(),
        markerKind: z.enum(['decision', 'tarea', 'plazo', 'duda', 'nota']).optional(),
      }),
    )
    .optional(),
});

const finishMeetingSchema = z.object({
  duracionMs: z.number().min(0).optional(),
});

const generateDeliverablesSchema = z.object({
  modo: z.enum(['export-prompt', 'ollama', 'gemini']),
  entregables: z.array(z.enum(validDeliverableIds)).min(1),
  modelo: z.string().trim().max(120).optional(),
  instruccionesExtra: z.string().trim().max(2000).optional(),
});

export function createApiRouter(deps: {
  config: AppConfig;
  store: MeetingStore;
  asrRegistry: AsrProviderRegistry;
  llmRegistry: LlmGeneratorRegistry;
  isHttpsConfigured: boolean;
}): Router {
  const router = Router();
  const { config, store, asrRegistry, llmRegistry, isHttpsConfigured } = deps;

  router.get('/estado', async (req, res) => {
    const now = new Date();
    const forwardedProto = req.header('x-forwarded-proto');
    const isHttps = isHttpsConfigured || req.secure || forwardedProto === 'https';

    const [whisperHealth, mockHealth, llmEstado] = await Promise.all([
      asrRegistry.get('whisper-local').healthCheck(),
      asrRegistry.get('mock').healthCheck(),
      llmRegistry.getStatus(),
    ]);

    const status: SystemStatus = {
      modoEjecucion: 'servidor',
      audioAlmacenado: false,
      horaActual24: formatTime24(now),
      fechaActualEs: formatDateEs(now),
      httpsActivo: isHttps,
      protocolo: isHttps ? 'https' : 'http',
      asrActivo: config.asrProvider,
      asrEstado: {
        'browser-whisper': {
          ok: true,
          detalle:
            'Whisper local en el navegador (WebGPU/WASM): 100 % autónomo en el dispositivo, sin servidor ni API.',
        },
        'whisper-local': whisperHealth,
        mock: mockHealth,
      },
      llmEstado,
      privacidad: {
        almacenamientoAudioDeshabilitado: true,
        procesamientoExclusivoRam: true,
        soloTextoEnDisco: true,
      },
    };

    res.json(status);
  });

  router.get('/reuniones', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ reuniones: store.listMeetings(q) });
  });

  router.post('/reuniones', (req, res) => {
    const parsed = createMeetingSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de reunión inválidos', detalle: parsed.error.flatten() });
      return;
    }

    const detail = store.createMeeting({
      titulo: parsed.data.titulo,
      participantes: parsed.data.participantes,
      proveedorAsr: parsed.data.proveedorAsr ?? config.asrProvider,
    });
    res.status(201).json(detail);
  });

  router.get('/reuniones/:id', (req, res) => {
    try {
      const detail = store.getMeeting(req.params.id);
      if (!detail) {
        res.status(404).json({ error: 'Reunión no encontrada' });
        return;
      }
      res.json(detail);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.patch('/reuniones/:id', (req, res) => {
    const parsed = patchMeetingSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Actualización inválida', detalle: parsed.error.flatten() });
      return;
    }

    try {
      if (parsed.data.nuevoSegmento) {
        const current = store.getMeeting(req.params.id);
        if (!current) {
          res.status(404).json({ error: 'Reunión no encontrada' });
          return;
        }
        const elapsed =
          parsed.data.nuevoSegmento.elapsedMs ??
          Math.max(0, Date.now() - new Date(current.metadatos.iniciadaEn).getTime());

        const { detail } = store.appendSegment(req.params.id, {
          text: parsed.data.nuevoSegmento.text,
          elapsedMs: elapsed,
          speaker: parsed.data.nuevoSegmento.speaker,
          kind: parsed.data.nuevoSegmento.kind ?? 'manual',
          markerKind: parsed.data.nuevoSegmento.markerKind,
        });
        res.json(detail);
        return;
      }

      const updated = store.updateMeeting(req.params.id, {
        titulo: parsed.data.titulo,
        participantes: parsed.data.participantes,
        segmentos: parsed.data.segmentos,
        proveedorAsr: parsed.data.proveedorAsr,
      });

      if (!updated) {
        res.status(404).json({ error: 'Reunión no encontrada' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/reuniones/:id/finalizar', (req, res) => {
    const parsed = finishMeetingSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Parámetros inválidos' });
      return;
    }

    try {
      const detail = store.finishMeeting(req.params.id, parsed.data.duracionMs);
      if (!detail) {
        res.status(404).json({ error: 'Reunión no encontrada' });
        return;
      }
      res.json(detail);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/reuniones/:id/entregables', async (req, res) => {
    const parsed = generateDeliverablesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Solicitud de entregables inválida', detalle: parsed.error.flatten() });
      return;
    }

    let detail;
    try {
      detail = store.getMeeting(req.params.id);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
      return;
    }

    if (!detail) {
      res.status(404).json({ error: 'Reunión no encontrada' });
      return;
    }

    try {
      const bundle = buildDeliverablePromptBundle(
        detail,
        parsed.data.entregables,
        parsed.data.instruccionesExtra,
      );
      const generator = llmRegistry.get(parsed.data.modo);
      const generated = await generator.generate({
        bundle,
        deliverableIds: parsed.data.entregables,
        modelOverride: parsed.data.modelo,
      });

      const saved = store.saveDeliverables(
        detail.metadatos.id,
        parsed.data.entregables.map((id) => ({
          id,
          contenido: generated.sections[id],
          modo: generated.modo,
          modelo: generated.modeloUsado,
        })),
        generated.promptExportado,
      );

      res.json({
        reunionId: detail.metadatos.id,
        modo: generated.modo,
        modeloUsado: generated.modeloUsado,
        promptExportado: generated.promptExportado,
        entregables: saved,
        advertencia: generated.advertencia,
      });
    } catch (err) {
      res.status(502).json({
        error: (err as Error).message || 'No se pudieron generar los entregables solicitados.',
      });
    }
  });

  router.get('/reuniones/:id/exportar/:archivo', (req, res) => {
    try {
      const exported = store.exportFile(req.params.id, req.params.archivo);
      if (!exported) {
        res.status(404).json({ error: 'Archivo no encontrado' });
        return;
      }

      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.content);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/reuniones/:id', (req, res) => {
    try {
      const deleted = store.deleteMeeting(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Reunión no encontrada' });
        return;
      }
      res.json({ eliminada: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  return router;
}
