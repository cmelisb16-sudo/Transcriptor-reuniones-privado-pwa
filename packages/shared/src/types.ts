import type { DeliverableId } from './deliverables.js';

export type AsrProviderId = 'browser-whisper' | 'whisper-local' | 'mock';
export type AppRuntimeMode = 'autonomo' | 'servidor';
export type LlmMode = 'export-prompt' | 'ollama' | 'gemini';
export type MarkerKind = 'decision' | 'tarea' | 'plazo' | 'duda' | 'nota';
export type MeetingStatus = 'en-curso' | 'finalizada';

export type BrowserWhisperModelId =
  | 'onnx-community/whisper-tiny'
  | 'onnx-community/whisper-base'
  | 'onnx-community/whisper-small';

export interface BrowserWhisperModelOption {
  id: BrowserWhisperModelId;
  nombre: string;
  tamanoAprox: string;
  recomendacion: string;
}

export const BROWSER_WHISPER_MODELS: readonly BrowserWhisperModelOption[] = [
  {
    id: 'onnx-community/whisper-tiny',
    nombre: 'Ligero (whisper-tiny)',
    tamanoAprox: '~40 MB',
    recomendacion: 'Ideal para móvil: descarga rápida y menor consumo de RAM y batería.',
  },
  {
    id: 'onnx-community/whisper-base',
    nombre: 'Equilibrado (whisper-base)',
    tamanoAprox: '~75 MB',
    recomendacion: 'Recomendado por defecto: buen equilibrio entre velocidad y español.',
  },
  {
    id: 'onnx-community/whisper-small',
    nombre: 'Alta precisión (whisper-small)',
    tamanoAprox: '~240 MB',
    recomendacion: 'Recomendado para portátil con WebGPU o buena CPU.',
  },
] as const;

export interface TranscriptSegment {
  id: string;
  elapsedMs: number;
  /** Marca relativa de tiempo transcurrido: HH:MM:SS */
  timestamp24: string;
  /** Hora local real en formato 24h: HH:MM */
  wallClock24: string;
  text: string;
  speaker?: string;
  kind?: 'speech' | 'manual' | 'marker';
  markerKind?: MarkerKind;
}

export interface GeneratedDeliverable {
  id: DeliverableId;
  titulo: string;
  archivoMd: string;
  contenido: string;
  generadoEn: string;
  generadoEn24h: string;
  modo: LlmMode;
  modelo?: string;
}

export interface MeetingMetadata {
  id: string;
  carpeta: string;
  titulo: string;
  participantes: string[];
  estado: MeetingStatus;
  iniciadaEn: string;
  iniciadaFechaEs: string;
  iniciadaHora24: string;
  finalizadaEn?: string;
  finalizadaHora24?: string;
  duracionMs: number;
  duracionFormato: string;
  proveedorAsr: AsrProviderId;
  audioAlmacenado: false;
  entregablesGenerados: DeliverableId[];
}

export interface MeetingSummary extends MeetingMetadata {
  totalSegmentos: number;
  vistaPrevia: string;
}

export interface MeetingDetail {
  metadatos: MeetingMetadata;
  segmentos: TranscriptSegment[];
  transcripcionMarkdown: string;
  entregables: GeneratedDeliverable[];
}

export interface ProviderHealth {
  ok: boolean;
  detalle: string;
  modelo?: string;
  modelosDisponibles?: string[];
}

export interface SystemStatus {
  modoEjecucion?: AppRuntimeMode;
  audioAlmacenado: false;
  horaActual24: string;
  fechaActualEs: string;
  httpsActivo: boolean;
  protocolo: 'http' | 'https';
  asrActivo: AsrProviderId;
  asrEstado: Record<AsrProviderId, ProviderHealth>;
  llmEstado: {
    exportPrompt: ProviderHealth;
    ollama: ProviderHealth;
    gemini: ProviderHealth;
  };
  privacidad: {
    almacenamientoAudioDeshabilitado: true;
    procesamientoExclusivoRam: true;
    soloTextoEnDisco: true;
  };
}

export type WsClientMessage =
  | {
      tipo: 'iniciar';
      reunionId: string;
      proveedorAsr?: AsrProviderId;
      contextoInicial?: string;
    }
  | {
      tipo: 'marcador';
      texto: string;
      markerKind?: MarkerKind;
      elapsedMs?: number;
    }
  | {
      tipo: 'finalizar';
    };

export type WsServerMessage =
  | {
      tipo: 'listo';
      reunionId: string;
      proveedorAsr: AsrProviderId;
      audioAlmacenado: false;
    }
  | {
      tipo: 'segmento';
      reunionId: string;
      segmento: TranscriptSegment;
    }
  | {
      tipo: 'estado';
      mensaje: string;
      nivel: 'info' | 'aviso' | 'error';
    }
  | {
      tipo: 'finalizada';
      reunionId: string;
    };

export interface GenerateDeliverablesRequest {
  modo: LlmMode;
  entregables: DeliverableId[];
  modelo?: string;
  instruccionesExtra?: string;
}

export interface GenerateDeliverablesResponse {
  reunionId: string;
  modo: LlmMode;
  modeloUsado?: string;
  promptExportado?: string;
  entregables: GeneratedDeliverable[];
  advertencia?: string;
}
