/**
 * Utilidades de encapsulado WAV y borrado seguro exclusivamente en memoria RAM.
 * Nunca escribe archivos ni rutas temporales en disco.
 */

export const PCM_SAMPLE_RATE = 16_000;
export const PCM_CHANNELS = 1;
export const PCM_BITS_PER_SAMPLE = 16;

/**
 * Envuelve muestras PCM16 mono de 16 kHz en una cabecera RIFF/WAV de 44 bytes dentro de RAM.
 */
export function pcm16ToWavBuffer(
  pcm16: Buffer,
  sampleRate = PCM_SAMPLE_RATE,
  channels = PCM_CHANNELS,
): Buffer {
  const usableLength = pcm16.byteLength - (pcm16.byteLength % 2);
  const blockAlign = channels * (PCM_BITS_PER_SAMPLE / 8);
  const byteRate = sampleRate * blockAlign;

  const wav = Buffer.allocUnsafe(44 + usableLength);
  wav.write('RIFF', 0, 4, 'ascii');
  wav.writeUInt32LE(36 + usableLength, 4);
  wav.write('WAVE', 8, 4, 'ascii');
  wav.write('fmt ', 12, 4, 'ascii');
  wav.writeUInt32LE(16, 16); // Tamaño subchunk PCM
  wav.writeUInt16LE(1, 20); // Formato audio PCM sin compresión
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(byteRate, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(PCM_BITS_PER_SAMPLE, 34);
  wav.write('data', 36, 4, 'ascii');
  wav.writeUInt32LE(usableLength, 40);

  if (usableLength > 0) {
    pcm16.copy(wav, 44, 0, usableLength);
  }

  return wav;
}

/**
 * Sobreescribe un Buffer con ceros en memoria RAM tras usarlo para transcripción.
 */
export function wipeBuffer(buffer: Buffer | null | undefined): void {
  if (buffer && buffer.byteLength > 0) {
    buffer.fill(0);
  }
}

/**
 * Calcula la energía RMS normalizada (0..1) y la duración estimada de un bloque PCM16.
 */
export function inspectPcm16InRam(
  pcm16: Buffer,
  sampleRate = PCM_SAMPLE_RATE,
): { durationMs: number; rms: number; sampleCount: number } {
  const sampleCount = Math.floor(pcm16.byteLength / 2);
  if (sampleCount === 0) {
    return { durationMs: 0, rms: 0, sampleCount: 0 };
  }

  let sumSquares = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = pcm16.readInt16LE(i * 2) / 32768;
    sumSquares += sample * sample;
  }

  return {
    durationMs: Math.round((sampleCount / sampleRate) * 1000),
    rms: Math.sqrt(sumSquares / sampleCount),
    sampleCount,
  };
}
