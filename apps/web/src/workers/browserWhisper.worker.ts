import { type BrowserWhisperModelId, filterWhisperHallucinations } from '@transcriptor/shared';

type AsrPipelineFn = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{ text?: string } | Array<{ text?: string }>>;

export type WorkerInMessage =
  | {
      tipo: 'cargar';
      modelId: BrowserWhisperModelId;
    }
  | {
      tipo: 'transcribir';
      id: string;
      audio: Float32Array;
    }
  | {
      tipo: 'descargar-memoria';
    };

export type WorkerOutMessage =
  | {
      tipo: 'progreso';
      porcentaje: number;
      estado: string;
    }
  | {
      tipo: 'listo';
      modelId: BrowserWhisperModelId;
      dispositivo: 'webgpu' | 'wasm';
    }
  | {
      tipo: 'resultado';
      id: string;
      texto: string;
    }
  | {
      tipo: 'error';
      id?: string;
      mensaje: string;
    };

let activeModelId: BrowserWhisperModelId | null = null;
let asrPipeline: AsrPipelineFn | null = null;

function postMsg(msg: WorkerOutMessage): void {
  self.postMessage(msg);
}

async function detectWebGpu(): Promise<boolean> {
  try {
    const nav = navigator as unknown as {
      gpu?: { requestAdapter(): Promise<unknown> };
    };
    if (!nav.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function computeAudioRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

async function ensureModelLoaded(modelId: BrowserWhisperModelId): Promise<void> {
  if (asrPipeline && activeModelId === modelId) {
    return;
  }

  asrPipeline = null;
  activeModelId = null;

  postMsg({
    tipo: 'progreso',
    porcentaje: 5,
    estado: 'Iniciando motor local en el navegador...',
  });

  const transformers = await import('@huggingface/transformers');
  if (transformers.env) {
    transformers.env.allowLocalModels = false;
  }

  const hasWebGpu = await detectWebGpu();
  const preferredDevice: 'webgpu' | 'wasm' = hasWebGpu ? 'webgpu' : 'wasm';

  const onProgress = (info: { status?: string; progress?: number; file?: string }) => {
    const pct = typeof info.progress === 'number' ? Math.round(info.progress) : undefined;
    if (info.status === 'progress' && pct !== undefined) {
      postMsg({
        tipo: 'progreso',
        porcentaje: Math.max(5, Math.min(99, pct)),
        estado: `Descargando modelo en la caché de este dispositivo (${pct} %)...`,
      });
    } else if (info.status === 'ready') {
      postMsg({
        tipo: 'progreso',
        porcentaje: 100,
        estado: 'Modelo preparado en memoria.',
      });
    }
  };

  let usedDevice: 'webgpu' | 'wasm' = preferredDevice;
  try {
    const loaded = await transformers.pipeline('automatic-speech-recognition', modelId, {
      device: preferredDevice,
      dtype:
        preferredDevice === 'webgpu'
          ? {
              encoder_model: 'fp32',
              decoder_model_merged: 'q4',
            }
          : 'q8',
      progress_callback: onProgress,
    });
    asrPipeline = loaded as unknown as AsrPipelineFn;
  } catch (primaryError) {
    if (preferredDevice === 'webgpu') {
      usedDevice = 'wasm';
      postMsg({
        tipo: 'progreso',
        porcentaje: 15,
        estado: 'WebGPU no disponible; cambiando automáticamente a WebAssembly (CPU)...',
      });
      const fallbackLoaded = await transformers.pipeline('automatic-speech-recognition', modelId, {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: onProgress,
      });
      asrPipeline = fallbackLoaded as unknown as AsrPipelineFn;
    } else {
      throw primaryError;
    }
  }

  activeModelId = modelId;
  postMsg({
    tipo: 'listo',
    modelId,
    dispositivo: usedDevice,
  });
}

self.addEventListener('message', (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;

  if (msg.tipo === 'descargar-memoria') {
    asrPipeline = null;
    activeModelId = null;
    return;
  }

  if (msg.tipo === 'cargar') {
    void ensureModelLoaded(msg.modelId).catch((err: unknown) => {
      postMsg({
        tipo: 'error',
        mensaje:
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el modelo Whisper en este navegador.',
      });
    });
    return;
  }

  if (msg.tipo === 'transcribir') {
    const audio = msg.audio;
    void (async () => {
      try {
        if (!asrPipeline) {
          throw new Error('El modelo Whisper del navegador aún no está cargado.');
        }
        const durationSec = audio.length / 16_000;
        const rms = computeAudioRms(audio);
        if (durationSec < 0.45 || rms < 0.009) {
          postMsg({
            tipo: 'resultado',
            id: msg.id,
            texto: '',
          });
          return;
        }

        const maxNewTokens = Math.min(160, Math.max(24, Math.ceil(durationSec * 12)));
        const output = await asrPipeline(audio, {
          language: 'spanish',
          task: 'transcribe',
          return_timestamps: false,
          do_sample: false,
          no_repeat_ngram_size: 3,
          repetition_penalty: 1.15,
          max_new_tokens: maxNewTokens,
        });
        const rawText = Array.isArray(output) ? (output[0]?.text ?? '') : (output.text ?? '');
        postMsg({
          tipo: 'resultado',
          id: msg.id,
          texto: filterWhisperHallucinations(rawText, {
            rms,
            durationMs: Math.round(durationSec * 1000),
          }),
        });
      } catch (err) {
        postMsg({
          tipo: 'error',
          id: msg.id,
          mensaje:
            err instanceof Error ? err.message : 'Error al transcribir audio en el navegador.',
        });
      } finally {
        // Garantía de privacidad: limpiamos el array temporal de audio inmediatamente
        if (audio.buffer.byteLength > 0) {
          audio.fill(0);
        }
      }
    })();
  }
});
