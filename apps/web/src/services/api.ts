import type {
  AsrProviderId,
  GenerateDeliverablesRequest,
  GenerateDeliverablesResponse,
  MeetingDetail,
  MeetingSummary,
  SystemStatus,
  TranscriptSegment,
} from '@transcriptor/shared';

function resolveApiUrl(path: string): string {
  const clean = path.replace(/^\/+/, '');
  return new URL(clean, document.baseURI).pathname;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(resolveApiUrl(url), {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error || `Error de servidor (${response.status})`);
  }

  return (await response.json()) as T;
}

export const apiClient = {
  getStatus(): Promise<SystemStatus> {
    return requestJson<SystemStatus>('/api/estado');
  },

  async listMeetings(query = ''): Promise<MeetingSummary[]> {
    const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    const res = await requestJson<{ reuniones: MeetingSummary[] }>(`/api/reuniones${qs}`);
    return res.reuniones;
  },

  createMeeting(input: {
    titulo?: string;
    participantes?: string[];
    proveedorAsr?: AsrProviderId;
  }): Promise<MeetingDetail> {
    return requestJson<MeetingDetail>('/api/reuniones', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getMeeting(id: string): Promise<MeetingDetail> {
    return requestJson<MeetingDetail>(`/api/reuniones/${encodeURIComponent(id)}`);
  },

  updateMeeting(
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
        markerKind?: 'decision' | 'tarea' | 'plazo' | 'duda' | 'nota';
      };
    },
  ): Promise<MeetingDetail> {
    return requestJson<MeetingDetail>(`/api/reuniones/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  finishMeeting(id: string, duracionMs?: number): Promise<MeetingDetail> {
    return requestJson<MeetingDetail>(`/api/reuniones/${encodeURIComponent(id)}/finalizar`, {
      method: 'POST',
      body: JSON.stringify({ duracionMs }),
    });
  },

  generateDeliverables(
    id: string,
    body: GenerateDeliverablesRequest,
  ): Promise<GenerateDeliverablesResponse> {
    return requestJson<GenerateDeliverablesResponse>(
      `/api/reuniones/${encodeURIComponent(id)}/entregables`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    );
  },

  deleteMeeting(id: string): Promise<{ eliminada: boolean }> {
    return requestJson<{ eliminada: boolean }>(`/api/reuniones/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  getExportUrl(id: string, archivo: string): string {
    return resolveApiUrl(
      `/api/reuniones/${encodeURIComponent(id)}/exportar/${encodeURIComponent(archivo)}`,
    );
  },
};
