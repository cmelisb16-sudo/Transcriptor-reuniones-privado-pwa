import type { ProviderHealth } from '@transcriptor/shared';
import { inspectPcm16InRam } from '../../audio/wavInMemory.js';
import type { TranscribeOptions, TranscriptionProvider, TranscriptionResult } from './types.js';

const MOCK_SENTENCES_ES = [
  'Buenos días, empezamos la reunión de seguimiento a las 09:30 para revisar los objetivos de la semana.',
  'Confirmamos como hecho que el prototipo de la PWA ya funciona sin guardar ningún archivo de audio en disco.',
  'Propongo que Carlos valide el acceso HTTPS desde el móvil con Tailscale antes del viernes 18:00.',
  'Acordamos usar whisper.cpp en la RTX 3060 como motor principal y dejar el modo de prueba para demostraciones.',
  'Queda pendiente de confirmar si el equipo prefiere generar el acta automática con Ollama local o copiar el prompt a Gemini.',
  'La entrega de la primera versión queda comprometida para el próximo lunes a las 10:00.',
];

/**
 * Adaptador ASR simulado en español para desarrollo, pruebas automatizadas y validación sin GPU.
 * Inspecciona el bloque PCM exclusivamente en memoria y devuelve frases de prueba realistas.
 */
export class MockAsrProvider implements TranscriptionProvider {
  readonly id = 'mock' as const;
  readonly name = 'Modo prueba local (simulador en español)';
  readonly mode = 'mock' as const;
  readonly privacyNote = 'Procesamiento simulado en memoria RAM sin audio guardado ni salida a internet.';
  private turnIndex = 0;

  async healthCheck(): Promise<ProviderHealth> {
    return {
      ok: true,
      detalle: 'Simulador de transcripción en español listo para pruebas sin servidor Whisper.',
    };
  }

  async transcribePcm16(pcm16: Buffer, _options: TranscribeOptions): Promise<TranscriptionResult> {
    const stats = inspectPcm16InRam(pcm16);
    if (stats.durationMs < 250) {
      return { text: '' };
    }

    const sentence = MOCK_SENTENCES_ES[this.turnIndex % MOCK_SENTENCES_ES.length]!;
    this.turnIndex += 1;
    return { text: sentence };
  }
}
