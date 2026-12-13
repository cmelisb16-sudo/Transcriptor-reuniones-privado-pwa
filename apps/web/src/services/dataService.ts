import {
  type AppRuntimeMode,
  type AsrProviderId,
  type GenerateDeliverablesRequest,
  type GenerateDeliverablesResponse,
  type MarkerKind,
  type MeetingDetail,
  type MeetingSummary,
  type SystemStatus,
  type TranscriptSegment,
  formatDateEs,
  formatTime24,
} from '@transcriptor/shared';
import { browserTextStore } from '../storage/browserTextStore.js';
import { apiClient } from './api.js';

function buildAutonomousStatus(): SystemStatus {
  const now = new Date();
  const isHttps = window.isSecureContext;
  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;

  return {
    modoEjecucion: 'autonomo',
    audioAlmacenado: false,
    horaActual24: formatTime24(now),
    fechaActualEs: formatDateEs(now),
    httpsActivo: isHttps,
    protocolo: window.location.protocol === 'https:' ? 'https' : 'http',
    asrActivo: 'browser-whisper',
    asrEstado: {
      'browser-whisper': {
        ok: true,
        detalle: hasWebGpu
          ? 'Whisper 100 % en este navegador (WebGPU disponible con respaldo WASM), sin servidor ni API.'
          : 'Whisper 100 % en este navegador (WebAssembly), sin servidor ni API.',
      },
      'whisper-local': {
        ok: false,
        detalle: 'Solo disponible cuando ejecutas el servidor Node.js local en tu PC.',
      },
      mock: {
        ok: true,
        detalle: 'Simulador integrado en el navegador para probar sin descargar modelos.',
      },
    },
    llmEstado: {
      exportPrompt: {
        ok: true,
        detalle: 'Siempre disponible por 0 € y sin clave API.',
      },
      ollama: {
        ok: false,
        detalle: 'Requiere servidor local con Ollama ejecutándose en tu equipo.',
      },
      gemini: {
        ok: false,
        detalle: 'Opcional solo cuando usas el servidor local con GEMINI_API_KEY.',
      },
    },
    privacidad: {
      almacenamientoAudioDeshabilitado: true,
      procesamientoExclusivoRam: true,
      soloTextoEnDisco: true,
    },
  };
}

let detectedMode: AppRuntimeMode | null = null;

async function detectRuntimeMode(): Promise<{ mode: AppRuntimeMode; status: SystemStatus }> {
  try {
    const estadoUrl = new URL('api/estado', document.baseURI).pathname;
    const res = await fetch(estadoUrl, { signal: AbortSignal.timeout(1500) });
    const contentType = res.headers.get('content-type') ?? '';
    if (res.ok && contentType.includes('application/json')) {
      const serverStatus = (await res.json()) as SystemStatus;
      detectedMode = 'servidor';
      return {
        mode: 'servidor',
        status: {
          ...serverStatus,
          modoEjecucion: 'servidor',
        },
      };
    }
  } catch {
    // Sin servidor local (GitHub Pages o vista estática): activamos modo 100 % autónomo
  }

  detectedMode = 'autonomo';
  return {
    mode: 'autonomo',
    status: buildAutonomousStatus(),
  };
}

function triggerBrowserTextDownload(filename: string, contentType: string, content: string): void {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const dataService = {
  async getStatus(): Promise<SystemStatus> {
    const { status } = await detectRuntimeMode();
    return status;
  },

  getCachedMode(): AppRuntimeMode {
    return detectedMode ?? 'autonomo';
  },

  async listMeetings(query = ''): Promise<MeetingSummary[]> {
    if (detectedMode === null) {
      await detectRuntimeMode();
    }
    return detectedMode === 'servidor'
      ? apiClient.listMeetings(query)
      : browserTextStore.listMeetings(query);
  },

  async createMeeting(input: {
    titulo?: string;
    participantes?: string[];
    proveedorAsr?: AsrProviderId;
  }): Promise<MeetingDetail> {
    if (detectedMode === null) {
      await detectRuntimeMode();
    }
    return detectedMode === 'servidor'
      ? apiClient.createMeeting(input)
      : browserTextStore.createMeeting(input);
  },

  async getMeeting(id: string): Promise<MeetingDetail> {
    if (detectedMode === null) {
      await detectRuntimeMode();
    }
    return detectedMode === 'servidor'
      ? apiClient.getMeeting(id)
      : browserTextStore.getMeeting(id);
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
    if (detectedMode === null) {
      await detectRuntimeMode();
    }
    return detectedMode === 'servidor'
      ? apiClient.updateMeeting(id, patch)
      : browserTextStore.updateMeeting(id, patch);
  },

  async finishMeeting(id: string, duracionMs?: number): Promise<MeetingDetail> {
    if (detectedMode === null) {
      await detectRuntimeMode();
    }
    return detectedMode === 'servidor'
      ? apiClient.finishMeeting(id, duracionMs)
      : browserTextStore.finishMeeting(id, duracionMs);
  },

  async generateDeliverables(
    id: string,
    body: GenerateDeliverablesRequest,
  ): Promise<GenerateDeliverablesResponse> {
    if (detectedMode === null) {
      await detectRuntimeMode();
    }
    return detectedMode === 'servidor'
      ? apiClient.generateDeliverables(id, body)
      : browserTextStore.generateDeliverables(id, body);
  },

  async deleteMeeting(id: string): Promise<{ eliminada: boolean }> {
    if (detectedMode === null) {
      await detectRuntimeMode();
    }
    return detectedMode === 'servidor'
      ? apiClient.deleteMeeting(id)
      : browserTextStore.deleteMeeting(id);
  },

  async downloadFile(id: string, archivo: string): Promise<void> {
    if (detectedMode === null) {
      await detectRuntimeMode();
    }

    if (detectedMode === 'servidor') {
      const url = apiClient.getExportUrl(id, archivo);
      const link = document.createElement('a');
      link.href = url;
      link.download = archivo;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }

    const exported = await browserTextStore.exportFile(id, archivo);
    triggerBrowserTextDownload(exported.filename, exported.contentType, exported.content);
  },
};
