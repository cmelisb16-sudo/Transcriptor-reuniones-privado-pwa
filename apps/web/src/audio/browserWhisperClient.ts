import type { BrowserWhisperModelId } from '@transcriptor/shared';
import type { WorkerInMessage, WorkerOutMessage } from '../workers/browserWhisper.worker.js';

export interface BrowserWhisperProgress {
  porcentaje: number;
  estado: string;
  listo: boolean;
  dispositivo?: 'webgpu' | 'wasm';
}

const MOCK_SENTENCES_ES = [
  'Buenos días, iniciamos la reunión a las 09:30 en modo autónomo sin conexión a servidor.',
  'Confirmamos como hecho que el audio se procesa en memoria RAM y nunca queda guardado.',
  'Propongo revisar el borrador del acta antes de las 18:00 y confirmar responsables.',
  'Acordamos usar GitHub Pages con HTTPS para abrir la PWA directamente desde el móvil.',
  'Queda pendiente de confirmar la fecha exacta de la próxima revisión semanal.',
];

/**
 * Cliente ligero del Web Worker de Whisper en el navegador + simulador local autónomo.
 * Transfiere la propiedad del Float32Array al Worker y limpia las copias temporales en RAM.
 */
export class BrowserWhisperClient {
  private worker: Worker | null = null;
  private pending = new Map<
    string,
    { resolve: (text: string) => void; reject: (err: Error) => void }
  >();
  private loadPromise: Promise<{ dispositivo: 'webgpu' | 'wasm' }> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private reqCounter = 0;

  async loadModel(
    modelId: BrowserWhisperModelId,
    onProgress: (progress: BrowserWhisperProgress) => void,
  ): Promise<{ dispositivo: 'webgpu' | 'wasm' }> {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/browserWhisper.worker.ts', import.meta.url), {
        type: 'module',
      });
    }

    if (this.loadPromise) {
      return this.loadPromise;
    }

    this.loadPromise = new Promise((resolve, reject) => {
      const worker = this.worker!;
      const handleMessage = (event: MessageEvent<WorkerOutMessage>) => {
        const msg = event.data;
        if (msg.tipo === 'progreso') {
          onProgress({
            porcentaje: msg.porcentaje,
            estado: msg.estado,
            listo: false,
          });
        } else if (msg.tipo === 'listo') {
          onProgress({
            porcentaje: 100,
            estado: `Modelo listo (${msg.dispositivo === 'webgpu' ? 'WebGPU' : 'WebAssembly'})`,
            listo: true,
            dispositivo: msg.dispositivo,
          });
          resolve({ dispositivo: msg.dispositivo });
        } else if (msg.tipo === 'resultado') {
          const waiter = this.pending.get(msg.id);
          if (waiter) {
            this.pending.delete(msg.id);
            waiter.resolve(msg.texto);
          }
        } else if (msg.tipo === 'error') {
          if (msg.id) {
            const waiter = this.pending.get(msg.id);
            if (waiter) {
              this.pending.delete(msg.id);
              waiter.reject(new Error(msg.mensaje));
            }
          } else {
            this.loadPromise = null;
            reject(new Error(msg.mensaje));
          }
        }
      };

      worker.onmessage = handleMessage;
      worker.onerror = () => {
        const err = new Error('El hilo de transcripción del navegador encontró un fallo inesperado.');
        this.loadPromise = null;
        reject(err);
      };

      const loadMsg: WorkerInMessage = { tipo: 'cargar', modelId };
      worker.postMessage(loadMsg);
    });

    return this.loadPromise;
  }

  transcribePcm16(pcm16Buffer: ArrayBuffer): Promise<string> {
    const task = this.queue.then(async () => {
      if (!this.worker) {
        throw new Error('El motor Whisper del navegador no está iniciado.');
      }

      const int16 = new Int16Array(pcm16Buffer);
      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i += 1) {
        float32[i] = int16[i]! / 32768;
      }
      if (int16.buffer.byteLength > 0) {
        int16.fill(0);
      }

      // Ignorar bloques demasiado cortos (< 250 ms)
      if (float32.length < 4000) {
        if (float32.buffer.byteLength > 0) {
          float32.fill(0);
        }
        return '';
      }

      this.reqCounter += 1;
      const id = `seg-${this.reqCounter}`;

      return new Promise<string>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        const msg: WorkerInMessage = {
          tipo: 'transcribir',
          id,
          audio: float32,
        };
        this.worker!.postMessage(msg, [float32.buffer]);
      });
    });

    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  dispose(): void {
    for (const waiter of this.pending.values()) {
      waiter.reject(new Error('Sesión de transcripción finalizada.'));
    }
    this.pending.clear();
    if (this.worker) {
      const clearMsg: WorkerInMessage = { tipo: 'descargar-memoria' };
      this.worker.postMessage(clearMsg);
      this.worker.terminate();
      this.worker = null;
    }
    this.loadPromise = null;
  }
}

/**
 * Simulador autónomo en navegador para probar la PWA sin descargar pesos ni conectar a servidor.
 */
export class MockBrowserTranscriber {
  private index = 0;

  transcribePcm16(pcm16Buffer: ArrayBuffer): string {
    const int16 = new Int16Array(pcm16Buffer);
    const hasEnoughAudio = int16.length >= 4000;
    int16.fill(0);
    if (!hasEnoughAudio) return '';
    const sentence = MOCK_SENTENCES_ES[this.index % MOCK_SENTENCES_ES.length]!;
    this.index += 1;
    return sentence;
  }
}
