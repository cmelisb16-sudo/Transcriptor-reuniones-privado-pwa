import type { ProviderHealth } from '@transcriptor/shared';
import { pcm16ToWavBuffer, wipeBuffer } from '../../audio/wavInMemory.js';
import type { TranscribeOptions, TranscriptionProvider, TranscriptionResult } from './types.js';

interface WhisperServerJson {
  text?: string;
}

/**
 * Adaptador para whisper.cpp (`whisper-server`) ejecutado localmente en el PC (p. ej. GPU NVIDIA RTX 3060 CUDA).
 * Envía el audio exclusivamente en RAM mediante multipart/form-data sin crear ficheros en disco.
 */
export class LocalWhisperServerProvider implements TranscriptionProvider {
  readonly id = 'whisper-local' as const;
  readonly name = 'Whisper local (whisper.cpp)';
  readonly mode = 'local' as const;
  readonly privacyNote =
    '100 % local en tu PC (loopback). El audio viaja en RAM hacia whisper-server y se destruye al instante.';

  constructor(private readonly baseUrl: string) {}

  async healthCheck(): Promise<ProviderHealth> {
    const endpoints = [`${this.baseUrl}/health`, `${this.baseUrl}/`];
    for (const url of endpoints) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
        if (res.ok || res.status === 404 || res.status === 405) {
          return {
            ok: true,
            detalle: `Conectado a whisper-server en ${this.baseUrl}`,
          };
        }
      } catch {
        // Probamos el siguiente endpoint antes de reportar desconexión
      }
    }

    return {
      ok: false,
      detalle: `whisper-server no responde en ${this.baseUrl}. Puedes arrancarlo con scripts\\iniciar-whisper.ps1 o usar el modo de prueba.`,
    };
  }

  async transcribePcm16(pcm16: Buffer, options: TranscribeOptions): Promise<TranscriptionResult> {
    const wavBuffer = pcm16ToWavBuffer(pcm16);

    try {
      const wavCopy = new Uint8Array(wavBuffer.byteLength);
      wavCopy.set(wavBuffer);
      const formData = new FormData();
      formData.append('file', new Blob([wavCopy], { type: 'audio/wav' }), 'segmento-ram.wav');
      formData.append('language', options.language);
      formData.append('response_format', 'json');
      formData.append('temperature', '0.0');
      formData.append('no_timestamps', 'true');

      if (options.contextPrompt) {
        formData.append('prompt', options.contextPrompt);
      }

      const response = await fetch(`${this.baseUrl}/inference`, {
        method: 'POST',
        body: formData,
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new Error(
          `whisper-server respondió con estado ${response.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ''}`,
        );
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const data = (await response.json()) as WhisperServerJson;
        return { text: cleanWhisperText(data.text ?? '') };
      }

      const rawText = await response.text();
      return { text: cleanWhisperText(rawText) };
    } finally {
      wipeBuffer(wavBuffer);
    }
  }
}

function cleanWhisperText(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  // Filtrar artefactos típicos de silencio en Whisper
  if (/^(\[(silencio|música|ruido|blank_audio)\]|gracias por ver.*|subtítulos.*)$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}
