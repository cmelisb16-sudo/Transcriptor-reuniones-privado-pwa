import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  type AsrProviderId,
  type DeliverableId,
  type GeneratedDeliverable,
  type LlmMode,
  type MarkerKind,
  type MeetingDetail,
  type MeetingMetadata,
  type MeetingSummary,
  type TranscriptSegment,
  buildMeetingFolderSlug,
  formatDateEs,
  formatElapsedTimestamp,
  formatTime24,
  getDeliverableSpec,
  renderTranscriptMarkdown,
  renderTranscriptPlainText,
} from '@transcriptor/shared';

interface PersistedMeetingFile {
  metadatos: MeetingMetadata;
  segmentos: TranscriptSegment[];
  entregables: GeneratedDeliverable[];
}

const AUDIO_EXTENSION_REGEX = /\.(wav|mp3|webm|ogg|m4a|flac|aac|opus|pcm|wma)$/i;
const SAFE_TEXT_FILENAME_REGEX = /^[a-z0-9-]+\.(md|txt|json)$/;
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{4,80}$/;

function assertTextOnlyFilename(filename: string): string {
  const base = path.basename(filename);
  if (base !== filename || AUDIO_EXTENSION_REGEX.test(base) || !SAFE_TEXT_FILENAME_REGEX.test(base)) {
    throw new Error(`Nombre de archivo no permitido por política de privacidad: ${filename}`);
  }
  return base;
}

function assertSafeId(id: string): string {
  if (!SAFE_ID_REGEX.test(id)) {
    throw new Error(`Identificador de reunión inválido: ${id}`);
  }
  return id;
}

function sanitizeFtsQuery(rawQuery: string): string {
  const tokens = rawQuery
    .normalize('NFC')
    .replace(/["'*():^~]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (tokens.length === 0) {
    return '';
  }

  return tokens.map((token) => `"${token}"*`).join(' ');
}

/**
 * Almacén de reuniones basado exclusivamente en archivos de texto (.md, .json)
 * más un índice ligero SQLite con FTS5 para búsqueda instantánea.
 */
export class MeetingStore {
  readonly meetingsDir: string;
  private readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(private readonly dataDir: string) {
    this.meetingsDir = path.join(this.dataDir, 'reuniones');
    this.dbPath = path.join(this.dataDir, 'indice.sqlite');
    fs.mkdirSync(this.meetingsDir, { recursive: true });

    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
    this.syncFromDiskIfNeeded();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS reuniones (
        id TEXT PRIMARY KEY,
        carpeta TEXT NOT NULL UNIQUE,
        titulo TEXT NOT NULL,
        estado TEXT NOT NULL,
        iniciada_en TEXT NOT NULL,
        iniciada_fecha_es TEXT NOT NULL,
        iniciada_hora_24 TEXT NOT NULL,
        finalizada_en TEXT,
        duracion_ms INTEGER NOT NULL DEFAULT 0,
        total_segmentos INTEGER NOT NULL DEFAULT 0,
        vista_previa TEXT NOT NULL DEFAULT ''
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS reuniones_fts USING fts5(
        id UNINDEXED,
        titulo,
        transcripcion,
        entregables,
        tokenize='unicode61'
      );
    `);
  }

  private syncFromDiskIfNeeded(): void {
    const entries = fs.readdirSync(this.meetingsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(this.meetingsDir, entry.name, 'metadatos.json');
      if (!fs.existsSync(metaPath)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as PersistedMeetingFile;
        if (parsed?.metadatos?.id) {
          this.upsertIndex(parsed);
        }
      } catch {
        // Ignorar carpetas dañadas sin detener el arranque
      }
    }
  }

  private getFolderPath(folderName: string): string {
    const cleanFolder = path.basename(folderName);
    if (cleanFolder !== folderName || !cleanFolder) {
      throw new Error(`Nombre de carpeta inválido: ${folderName}`);
    }
    return path.join(this.meetingsDir, cleanFolder);
  }

  private readPersistedById(id: string): PersistedMeetingFile | null {
    const safeId = assertSafeId(id);
    const row = this.db
      .prepare('SELECT carpeta FROM reuniones WHERE id = ?')
      .get(safeId) as { carpeta: string } | undefined;

    if (!row) return null;
    const metaPath = path.join(this.getFolderPath(row.carpeta), 'metadatos.json');
    if (!fs.existsSync(metaPath)) return null;

    return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as PersistedMeetingFile;
  }

  private writePersisted(data: PersistedMeetingFile): void {
    const folderPath = this.getFolderPath(data.metadatos.carpeta);
    fs.mkdirSync(folderPath, { recursive: true });

    const metaFilename = assertTextOnlyFilename('metadatos.json');
    const transcriptFilename = assertTextOnlyFilename('transcripcion.md');

    fs.writeFileSync(
      path.join(folderPath, metaFilename),
      `${JSON.stringify(data, null, 2)}\n`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(folderPath, transcriptFilename),
      renderTranscriptMarkdown(data.metadatos, data.segmentos),
      'utf8',
    );

    for (const deliv of data.entregables) {
      const safeFile = assertTextOnlyFilename(deliv.archivoMd);
      fs.writeFileSync(path.join(folderPath, safeFile), `${deliv.contenido.trim()}\n`, 'utf8');
    }

    this.upsertIndex(data);
  }

  private upsertIndex(data: PersistedMeetingFile): void {
    const transcriptText = data.segmentos.map((s) => s.text).join(' ');
    const deliverablesText = data.entregables.map((e) => `${e.titulo}\n${e.contenido}`).join('\n');
    const preview = transcriptText.trim().slice(0, 180);

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO reuniones (
            id, carpeta, titulo, estado, iniciada_en, iniciada_fecha_es,
            iniciada_hora_24, finalizada_en, duracion_ms, total_segmentos, vista_previa
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            carpeta = excluded.carpeta,
            titulo = excluded.titulo,
            estado = excluded.estado,
            finalizada_en = excluded.finalizada_en,
            duracion_ms = excluded.duracion_ms,
            total_segmentos = excluded.total_segmentos,
            vista_previa = excluded.vista_previa`,
        )
        .run(
          data.metadatos.id,
          data.metadatos.carpeta,
          data.metadatos.titulo,
          data.metadatos.estado,
          data.metadatos.iniciadaEn,
          data.metadatos.iniciadaFechaEs,
          data.metadatos.iniciadaHora24,
          data.metadatos.finalizadaEn ?? null,
          data.metadatos.duracionMs,
          data.segmentos.length,
          preview,
        );

      this.db.prepare('DELETE FROM reuniones_fts WHERE id = ?').run(data.metadatos.id);
      this.db
        .prepare(
          'INSERT INTO reuniones_fts (id, titulo, transcripcion, entregables) VALUES (?, ?, ?, ?)',
        )
        .run(data.metadatos.id, data.metadatos.titulo, transcriptText, deliverablesText);

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private ensureUniqueFolderName(baseSlug: string): string {
    let candidate = baseSlug;
    let counter = 2;
    while (fs.existsSync(path.join(this.meetingsDir, candidate))) {
      candidate = `${baseSlug}-${counter}`;
      counter += 1;
    }
    return candidate;
  }

  createMeeting(input: {
    titulo?: string;
    participantes?: string[];
    proveedorAsr: AsrProviderId;
  }): MeetingDetail {
    const now = new Date();
    const id = randomUUID();
    const titulo = input.titulo?.trim() || `Reunión ${formatDateEs(now)} ${formatTime24(now)}`;
    const carpeta = this.ensureUniqueFolderName(buildMeetingFolderSlug(now, titulo));

    const metadatos: MeetingMetadata = {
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
      proveedorAsr: input.proveedorAsr,
      audioAlmacenado: false,
      entregablesGenerados: [],
    };

    const persisted: PersistedMeetingFile = {
      metadatos,
      segmentos: [],
      entregables: [],
    };
    this.writePersisted(persisted);

    return this.toMeetingDetail(persisted);
  }

  listMeetings(query?: string): MeetingSummary[] {
    let ids: string[];
    const cleanedQuery = query?.trim() ?? '';

    if (cleanedQuery) {
      const ftsQuery = sanitizeFtsQuery(cleanedQuery);
      if (!ftsQuery) {
        return [];
      }
      const rows = this.db
        .prepare(
          `SELECT r.id
           FROM reuniones r
           JOIN reuniones_fts f ON f.id = r.id
           WHERE reuniones_fts MATCH ?
           ORDER BY r.iniciada_en DESC`,
        )
        .all(ftsQuery) as Array<{ id: string }>;
      ids = rows.map((r) => r.id);
    } else {
      const rows = this.db
        .prepare('SELECT id FROM reuniones ORDER BY iniciada_en DESC')
        .all() as Array<{ id: string }>;
      ids = rows.map((r) => r.id);
    }

    const summaries: MeetingSummary[] = [];
    for (const id of ids) {
      const data = this.readPersistedById(id);
      if (!data) continue;
      const previewText = data.segmentos.map((s) => s.text).join(' ').trim();
      summaries.push({
        ...data.metadatos,
        totalSegmentos: data.segmentos.length,
        vistaPrevia: previewText.slice(0, 180),
      });
    }
    return summaries;
  }

  getMeeting(id: string): MeetingDetail | null {
    const data = this.readPersistedById(id);
    if (!data) return null;
    return this.toMeetingDetail(data);
  }

  appendSegment(
    id: string,
    input: {
      text: string;
      elapsedMs: number;
      speaker?: string;
      kind?: 'speech' | 'manual' | 'marker';
      markerKind?: MarkerKind;
      now?: Date;
    },
  ): { segment: TranscriptSegment; detail: MeetingDetail } {
    const data = this.readPersistedById(id);
    if (!data) {
      throw new Error(`No existe la reunión ${id}`);
    }

    const now = input.now ?? new Date();
    const safeElapsed = Math.max(0, Math.round(input.elapsedMs));
    const segment: TranscriptSegment = {
      id: randomUUID(),
      elapsedMs: safeElapsed,
      timestamp24: formatElapsedTimestamp(safeElapsed),
      wallClock24: formatTime24(now),
      text: input.text.trim(),
      speaker: input.speaker?.trim() || undefined,
      kind: input.kind ?? 'speech',
      markerKind: input.markerKind,
    };

    data.segmentos.push(segment);
    if (safeElapsed > data.metadatos.duracionMs) {
      data.metadatos.duracionMs = safeElapsed;
      data.metadatos.duracionFormato = formatElapsedTimestamp(safeElapsed);
    }

    this.writePersisted(data);
    return { segment, detail: this.toMeetingDetail(data) };
  }

  updateMeeting(
    id: string,
    patch: {
      titulo?: string;
      participantes?: string[];
      segmentos?: TranscriptSegment[];
      proveedorAsr?: AsrProviderId;
    },
  ): MeetingDetail | null {
    const data = this.readPersistedById(id);
    if (!data) return null;

    if (patch.titulo !== undefined && patch.titulo.trim()) {
      data.metadatos.titulo = patch.titulo.trim();
    }
    if (patch.participantes !== undefined) {
      data.metadatos.participantes = patch.participantes.map((p) => p.trim()).filter(Boolean);
    }
    if (patch.segmentos !== undefined) {
      data.segmentos = patch.segmentos
        .filter((s) => s.text.trim().length > 0)
        .map((s) => ({
          ...s,
          text: s.text.trim(),
          timestamp24: s.timestamp24 || formatElapsedTimestamp(s.elapsedMs),
        }));
    }
    if (patch.proveedorAsr !== undefined) {
      data.metadatos.proveedorAsr = patch.proveedorAsr;
    }

    this.writePersisted(data);
    return this.toMeetingDetail(data);
  }

  finishMeeting(id: string, durationMs?: number): MeetingDetail | null {
    const data = this.readPersistedById(id);
    if (!data) return null;

    const now = new Date();
    const computedElapsed = Math.max(
      data.metadatos.duracionMs,
      durationMs ?? Date.now() - new Date(data.metadatos.iniciadaEn).getTime(),
    );

    data.metadatos.estado = 'finalizada';
    data.metadatos.finalizadaEn = now.toISOString();
    data.metadatos.finalizadaHora24 = formatTime24(now);
    data.metadatos.duracionMs = Math.max(0, Math.round(computedElapsed));
    data.metadatos.duracionFormato = formatElapsedTimestamp(data.metadatos.duracionMs);

    this.writePersisted(data);
    return this.toMeetingDetail(data);
  }

  saveDeliverables(
    id: string,
    items: Array<{
      id: DeliverableId;
      contenido: string;
      modo: LlmMode;
      modelo?: string;
    }>,
    promptExportado?: string,
  ): GeneratedDeliverable[] {
    const data = this.readPersistedById(id);
    if (!data) {
      throw new Error(`No existe la reunión ${id}`);
    }

    const now = new Date();
    const generadoEn = now.toISOString();
    const generadoEn24h = `${formatDateEs(now)} ${formatTime24(now)}`;

    const byId = new Map<DeliverableId, GeneratedDeliverable>(
      data.entregables.map((e) => [e.id, e]),
    );

    const savedNow: GeneratedDeliverable[] = [];
    for (const item of items) {
      const spec = getDeliverableSpec(item.id);
      const record: GeneratedDeliverable = {
        id: item.id,
        titulo: spec.titulo,
        archivoMd: spec.archivoMd,
        contenido: item.contenido.trim(),
        generadoEn,
        generadoEn24h,
        modo: item.modo,
        modelo: item.modelo,
      };
      byId.set(item.id, record);
      savedNow.push(record);
    }

    data.entregables = Array.from(byId.values());
    data.metadatos.entregablesGenerados = data.entregables.map((e) => e.id);
    this.writePersisted(data);

    if (promptExportado?.trim()) {
      const promptFile = assertTextOnlyFilename('prompt-para-agente.md');
      fs.writeFileSync(
        path.join(this.getFolderPath(data.metadatos.carpeta), promptFile),
        `${promptExportado.trim()}\n`,
        'utf8',
      );
    }

    return savedNow;
  }

  exportFile(id: string, requestedFile: string): {
    filename: string;
    contentType: string;
    content: string;
  } | null {
    const data = this.readPersistedById(id);
    if (!data) return null;

    const safeFile = assertTextOnlyFilename(requestedFile);
    if (safeFile === 'transcripcion.txt') {
      return {
        filename: `${data.metadatos.carpeta}_transcripcion.txt`,
        contentType: 'text/plain; charset=utf-8',
        content: renderTranscriptPlainText(data.metadatos, data.segmentos),
      };
    }

    if (safeFile === 'transcripcion.md') {
      return {
        filename: `${data.metadatos.carpeta}_transcripcion.md`,
        contentType: 'text/markdown; charset=utf-8',
        content: renderTranscriptMarkdown(data.metadatos, data.segmentos),
      };
    }

    const filePath = path.join(this.getFolderPath(data.metadatos.carpeta), safeFile);
    if (!fs.existsSync(filePath)) return null;

    return {
      filename: `${data.metadatos.carpeta}_${safeFile}`,
      contentType: safeFile.endsWith('.json')
        ? 'application/json; charset=utf-8'
        : 'text/markdown; charset=utf-8',
      content: fs.readFileSync(filePath, 'utf8'),
    };
  }

  deleteMeeting(id: string): boolean {
    const data = this.readPersistedById(id);
    if (!data) return false;

    const folderPath = this.getFolderPath(data.metadatos.carpeta);
    if (fs.existsSync(folderPath)) {
      fs.rmSync(folderPath, { recursive: true, force: true });
    }

    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM reuniones WHERE id = ?').run(data.metadatos.id);
      this.db.prepare('DELETE FROM reuniones_fts WHERE id = ?').run(data.metadatos.id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return true;
  }

  private toMeetingDetail(data: PersistedMeetingFile): MeetingDetail {
    return {
      metadatos: data.metadatos,
      segmentos: data.segmentos,
      transcripcionMarkdown: renderTranscriptMarkdown(data.metadatos, data.segmentos),
      entregables: data.entregables,
    };
  }

  close(): void {
    this.db.close();
  }
}
