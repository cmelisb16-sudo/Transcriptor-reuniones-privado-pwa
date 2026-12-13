import type { TranscriptionProvider } from '../providers/asr/types.js';
import { PCM_SAMPLE_RATE, inspectPcm16InRam, wipeBuffer } from './wavInMemory.js';

/** Tope de seguridad por bloque en RAM: 60 s a 16 kHz PCM16 mono (~1,92 MB). */
export const MAX_RAM_CHUNK_BYTES = PCM_SAMPLE_RATE * 2 * 60;

export interface RamTranscriptionOutcome {
  text: string;
  durationMs: number;
  bytesProcessed: number;
  bytesWiped: number;
}

/**
 * Gestiona una sesión de transcripción efímera en memoria RAM.
 * Garantiza el borrado con ceros del bloque PCM tras procesar cada segmento.
 */
export class RamAudioSession {
  private contextPrompt = '';

  constructor(private provider: TranscriptionProvider) {}

  setProvider(provider: TranscriptionProvider): void {
    this.provider = provider;
  }

  getProvider(): TranscriptionProvider {
    return this.provider;
  }

  async processPcmChunk(pcm16Chunk: Buffer): Promise<RamTranscriptionOutcome | null> {
    if (pcm16Chunk.byteLength === 0) {
      return null;
    }

    if (pcm16Chunk.byteLength > MAX_RAM_CHUNK_BYTES) {
      wipeBuffer(pcm16Chunk);
      throw new RangeError(
        `El bloque de audio en RAM (${pcm16Chunk.byteLength} bytes) supera el límite seguro de ${MAX_RAM_CHUNK_BYTES} bytes.`,
      );
    }

    const bytesProcessed = pcm16Chunk.byteLength;
    try {
      const stats = inspectPcm16InRam(pcm16Chunk);
      // Ignorar micro-bloques menores a 250 ms
      if (stats.durationMs < 250) {
        return null;
      }

      const result = await this.provider.transcribePcm16(pcm16Chunk, {
        language: 'es',
        contextPrompt: this.contextPrompt,
      });

      const cleanText = result.text.trim();
      if (cleanText) {
        this.contextPrompt = `${this.contextPrompt} ${cleanText}`.trim().slice(-240);
      }

      return {
        text: cleanText,
        durationMs: stats.durationMs,
        bytesProcessed,
        bytesWiped: bytesProcessed,
      };
    } finally {
      // Garantía estricta: el audio se destruye en memoria inmediatamente después de transcribirse.
      wipeBuffer(pcm16Chunk);
    }
  }
}
