import {
  type AsrProviderId,
  type DeliverableId,
  type GenerateDeliverablesRequest,
  type GenerateDeliverablesResponse,
  type GeneratedDeliverable,
  type MarkerKind,
  type MeetingDetail,
  type MeetingMetadata,
  type MeetingSummary,
  type TranscriptSegment,
  buildDeliverablePromptBundle,
  buildMeetingFolderSlug,
  formatDateEs,
  formatElapsedTimestamp,
  formatTime24,
  getDeliverableSpec,
  renderTranscriptMarkdown,
  renderTranscriptPlainText,
} from '@transcriptor/shared';

interface PersistedClientMeeting {
  metadatos: MeetingMetadata;
  segmentos: TranscriptSegment[];
  entregables: GeneratedDeliverable[];
  promptExportado?: string;
}

const DB_NAME = 'transcriptor-reuniones-solo-texto-v1';
const STORE_NAME = 'reuniones';
const memoryFallback = new Map<string, PersistedClientMeeting>();

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `reu-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return null;
  }

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'metadatos.id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readAllRecords(): Promise<PersistedClientMeeting[]> {
  const db = await openDb();
  if (!db) {
    return Array.from(memoryFallback.values());
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as PersistedClientMeeting[]) ?? []);
      req.onerror = () => resolve(Array.from(memoryFallback.values()));
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve(Array.from(memoryFallback.values()));
    }
  });
}

async function readRecord(id: string): Promise<PersistedClientMeeting | null> {
  const db = await openDb();
  if (!db) {
    return memoryFallback.get(id) ?? null;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as PersistedClientMeeting | undefined) ?? null);
      req.onerror = () => resolve(memoryFallback.get(id) ?? null);
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve(memoryFallback.get(id) ?? null);
    }
  });
}

async function writeRecord(record: PersistedClientMeeting): Promise<void> {
  // Garantía de privacidad: jamás se persisten campos distintos de metadatos de texto, segmentos y entregables
  const safeRecord: PersistedClientMeeting = {
    metadatos: {
      ...record.metadatos,
      audioAlmacenado: false,
    },
    segmentos: record.segmentos,
    entregables: record.entregables,
    promptExportado: record.promptExportado,
  };

  memoryFallback.set(safeRecord.metadatos.id, safeRecord);
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(safeRecord);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function deleteRecord(id: string): Promise<boolean> {
  const existed = Boolean(await readRecord(id));
  memoryFallback.delete(id);
  const db = await openDb();
  if (!db) return existed;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
  return existed;
}

function toDetail(record: PersistedClientMeeting): MeetingDetail {
  return {
    metadatos: record.metadatos,
    segmentos: record.segmentos,
    transcripcionMarkdown: renderTranscriptMarkdown(record.metadatos, record.segmentos),
    entregables: record.entregables,
  };
}

/**
 * Almacén local en el navegador EXCLUSIVAMENTE de texto (IndexedDB).
 * No guarda ningún byte de audio ni requiere servidor externo.
 */
export const browserTextStore = {
  async listMeetings(query = ''): Promise<MeetingSummary[]> {
    const records = await readAllRecords();
    const sorted = records.sort((a, b) =>
      b.metadatos.iniciadaEn.localeCompare(a.metadatos.iniciadaEn),
    );
    const q = normalizeSearch(query);

    const filtered = q
      ? sorted.filter((rec) => {
          const textBlob = normalizeSearch(
            [
              rec.metadatos.titulo,
              ...rec.segmentos.map((s) => s.text),
              ...rec.entregables.map((e) => `${e.titulo} ${e.contenido}`),
            ].join(' '),
          );
          return textBlob.includes(q);
        })
      : sorted;

    return filtered.map((rec) => {
      const preview = rec.segmentos
        .map((s) => s.text)
        .join(' ')
        .trim()
        .slice(0, 180);
      return {
        ...rec.metadatos,
        totalSegmentos: rec.segmentos.length,
        vistaPrevia: preview,
      };
    });
  },

  async createMeeting(input: {
    titulo?: string;
    participantes?: string[];
    proveedorAsr?: AsrProviderId;
  }): Promise<MeetingDetail> {
    const now = new Date();
    const titulo = input.titulo?.trim() || `Reunión ${formatDateEs(now)} ${formatTime24(now)}`;
    const id = generateClientId();
    const carpeta = buildMeetingFolderSlug(now, titulo);

    const record: PersistedClientMeeting = {
      metadatos: {
        id,
        carpeta,
        titulo,
        participantes: (input.participantes ?? []).map((p) => p.trim()).filter(Boolean),
        estado: 'en-curso',
        iniciadaEn: now.toISOString(),
        iniciadaFechaEs: formatDateEs(now),
        iniciadaHora24: formatTime24(now),
        duracionMs: 0,
        duracionFormato: '00:00:00',
        proveedorAsr: input.proveedorAsr ?? 'browser-whisper',
        audioAlmacenado: false,
        entregablesGenerados: [],
      },
      segmentos: [],
      entregables: [],
    };

    await writeRecord(record);
    return toDetail(record);
  },

  async getMeeting(id: string): Promise<MeetingDetail> {
    const record = await readRecord(id);
    if (!record) {
      throw new Error('Reunión no encontrada en el almacenamiento local del navegador.');
    }
    return toDetail(record);
  },

  async updateMeeting(
    id: string,
    patch: {
      titulo?: string;
      participantes?: string[];
      segmentos?: TranscriptSegment[];
      proveedorAsr?: AsrProviderId;
      nuevoSegmento?: {
        text: string;
        elapsedMs?: number;
        speaker?: string;
        kind?: 'speech' | 'manual' | 'marker';
        markerKind?: MarkerKind;
      };
    },
  ): Promise<MeetingDetail> {
    const record = await readRecord(id);
    if (!record) {
      throw new Error('Reunión no encontrada.');
    }

    if (patch.nuevoSegmento) {
      const now = new Date();
      const safeElapsed = Math.max(
        0,
        Math.round(
          patch.nuevoSegmento.elapsedMs ??
            Date.now() - new Date(record.metadatos.iniciadaEn).getTime(),
        ),
      );
      const seg: TranscriptSegment = {
        id: generateClientId(),
        elapsedMs: safeElapsed,
        timestamp24: formatElapsedTimestamp(safeElapsed),
        wallClock24: formatTime24(now),
        text: patch.nuevoSegmento.text.trim(),
        speaker: patch.nuevoSegmento.speaker?.trim() || undefined,
        kind: patch.nuevoSegmento.kind ?? 'manual',
        markerKind: patch.nuevoSegmento.markerKind,
      };
      if (seg.text) {
        record.segmentos.push(seg);
        if (safeElapsed > record.metadatos.duracionMs) {
          record.metadatos.duracionMs = safeElapsed;
          record.metadatos.duracionFormato = formatElapsedTimestamp(safeElapsed);
        }
      }
    }

    if (patch.titulo !== undefined && patch.titulo.trim()) {
      record.metadatos.titulo = patch.titulo.trim();
    }
    if (patch.participantes !== undefined) {
      record.metadatos.participantes = patch.participantes.map((p) => p.trim()).filter(Boolean);
    }
    if (patch.segmentos !== undefined) {
      record.segmentos = patch.segmentos
        .filter((s) => s.text.trim().length > 0)
        .map((s) => ({
          ...s,
          text: s.text.trim(),
          timestamp24: s.timestamp24 || formatElapsedTimestamp(s.elapsedMs),
        }));
    }
    if (patch.proveedorAsr !== undefined) {
      record.metadatos.proveedorAsr = patch.proveedorAsr;
    }

    await writeRecord(record);
    return toDetail(record);
  },

  async finishMeeting(id: string, duracionMs?: number): Promise<MeetingDetail> {
    const record = await readRecord(id);
    if (!record) {
      throw new Error('Reunión no encontrada.');
    }
    const now = new Date();
    const computed = Math.max(
      record.metadatos.duracionMs,
      duracionMs ?? Date.now() - new Date(record.metadatos.iniciadaEn).getTime(),
    );

    record.metadatos.estado = 'finalizada';
    record.metadatos.finalizadaEn = now.toISOString();
    record.metadatos.finalizadaHora24 = formatTime24(now);
    record.metadatos.duracionMs = Math.max(0, Math.round(computed));
    record.metadatos.duracionFormato = formatElapsedTimestamp(record.metadatos.duracionMs);

    await writeRecord(record);
    return toDetail(record);
  },

  async generateDeliverables(
    id: string,
    body: GenerateDeliverablesRequest,
  ): Promise<GenerateDeliverablesResponse> {
    if (body.modo !== 'export-prompt') {
      throw new Error(
        'En modo 100 % autónomo sin servidor usa «Copiar / Exportar paquete para Gemini o tu agente» (0 €, sin API). Los modos Ollama o Gemini API están disponibles al conectar con el servidor local.',
      );
    }

    const record = await readRecord(id);
    if (!record) {
      throw new Error('Reunión no encontrada.');
    }

    const detail = toDetail(record);
    const bundle = buildDeliverablePromptBundle(
      detail,
      body.entregables,
      body.instruccionesExtra,
    );

    const now = new Date();
    const generadoEn = now.toISOString();
    const generadoEn24h = `${formatDateEs(now)} ${formatTime24(now)}`;

    const byId = new Map<DeliverableId, GeneratedDeliverable>(
      record.entregables.map((e) => [e.id, e]),
    );

    const savedNow: GeneratedDeliverable[] = [];
    for (const delivId of body.entregables) {
      const spec = getDeliverableSpec(delivId);
      const item: GeneratedDeliverable = {
        id: delivId,
        titulo: spec.titulo,
        archivoMd: spec.archivoMd,
        contenido: [
          `# ${spec.titulo} (Paquete listo para Gemini o agente)`,
          '',
          '> Preparado en **modo 100 % autónomo** sin enviar audio ni texto a ningún servidor.',
          '',
          '---',
          '',
          bundle.exportMarkdown,
        ].join('\n'),
        generadoEn,
        generadoEn24h,
        modo: 'export-prompt',
        modelo: 'Exportación manual (sin API)',
      };
      byId.set(delivId, item);
      savedNow.push(item);
    }

    record.entregables = Array.from(byId.values());
    record.metadatos.entregablesGenerados = record.entregables.map((e) => e.id);
    record.promptExportado = bundle.exportMarkdown;

    await writeRecord(record);

    return {
      reunionId: id,
      modo: 'export-prompt',
      modeloUsado: 'Exportación manual (sin API)',
      promptExportado: bundle.exportMarkdown,
      entregables: savedNow,
    };
  },

  async deleteMeeting(id: string): Promise<{ eliminada: boolean }> {
    const eliminada = await deleteRecord(id);
    return { eliminada };
  },

  async exportFile(
    id: string,
    archivo: string,
  ): Promise<{ filename: string; contentType: string; content: string }> {
    const record = await readRecord(id);
    if (!record) {
      throw new Error('Reunión no encontrada.');
    }

    if (archivo === 'transcripcion.txt') {
      return {
        filename: `${record.metadatos.carpeta}_transcripcion.txt`,
        contentType: 'text/plain; charset=utf-8',
        content: renderTranscriptPlainText(record.metadatos, record.segmentos),
      };
    }

    if (archivo === 'transcripcion.md') {
      return {
        filename: `${record.metadatos.carpeta}_transcripcion.md`,
        contentType: 'text/markdown; charset=utf-8',
        content: renderTranscriptMarkdown(record.metadatos, record.segmentos),
      };
    }

    if (archivo === 'prompt-para-agente.md' && record.promptExportado) {
      return {
        filename: `${record.metadatos.carpeta}_prompt-para-agente.md`,
        contentType: 'text/markdown; charset=utf-8',
        content: record.promptExportado,
      };
    }

    const deliverable = record.entregables.find((e) => e.archivoMd === archivo);
    if (!deliverable) {
      throw new Error(`Archivo no encontrado: ${archivo}`);
    }

    return {
      filename: `${record.metadatos.carpeta}_${deliverable.archivoMd}`,
      contentType: 'text/markdown; charset=utf-8',
      content: deliverable.contenido,
    };
  },
};
