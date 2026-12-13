/**
 * Captura micrófono exclusivamente en memoria RAM mediante AudioWorklet,
 * remuestrea a 16 kHz PCM16 mono, aplica detección de actividad vocal (VAD)
 * y envía bloques temporales por callback limpiando cada búfer al instante.
 *
 * Nunca crea blobs persistentes ni almacena audio en IndexedDB, localStorage o CacheStorage.
 */

const TARGET_SAMPLE_RATE = 16_000;
const VAD_RMS_THRESHOLD = 0.006;
const MAX_CHUNK_MS = 5_000;
const SILENCE_FLUSH_MS = 1_100;
const MIN_FLUSH_MS = 380;

function safeZeroFill(arr: Float32Array | Int16Array): void {
  if (arr.buffer.byteLength > 0) {
    arr.fill(0);
  }
}

export interface CaptureStatus {
  recording: boolean;
  paused: boolean;
  level: number;
  wakeLockActive: boolean;
}

export class RamAudioCapture {
  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private wakeLock: WakeLockSentinel | null = null;

  private paused = false;
  private active = false;
  private dispatchEnabled = true;
  private bufferedChunks: Int16Array[] = [];
  private bufferedSamples = 0;
  private hasSpeechInBuffer = false;
  private trailingSilenceMs = 0;

  private readonly onPcmChunk: (pcm16Buffer: ArrayBuffer) => void;
  private readonly onStatus: (status: CaptureStatus) => void;
  private readonly onError: (message: string) => void;
  private readonly onBackgroundWarning?: (message: string) => void;
  private wasSuspendedInBackground = false;

  private readonly handleVisibilityChange = (): void => {
    if (!this.active) return;

    if (document.visibilityState === 'hidden' && !this.paused) {
      if (this.audioCtx && this.audioCtx.state !== 'running') {
        this.wasSuspendedInBackground = true;
      }
      return;
    }

    if (document.visibilityState === 'visible' && !this.paused) {
      void this.acquireWakeLock();
      if (this.audioCtx && this.audioCtx.state !== 'running') {
        this.wasSuspendedInBackground = true;
        void this.audioCtx.resume().catch(() => undefined);
      }
      if (this.wasSuspendedInBackground) {
        this.wasSuspendedInBackground = false;
        this.onBackgroundWarning?.(
          'El navegador pausó temporalmente el micrófono al cambiar de aplicación o bloquear la pantalla; audio reanudado en RAM al volver.',
        );
      }
    }
  };

  constructor(callbacks: {
    onPcmChunk: (pcm16Buffer: ArrayBuffer) => void;
    onStatus: (status: CaptureStatus) => void;
    onError: (message: string) => void;
    onBackgroundWarning?: (message: string) => void;
  }) {
    this.onPcmChunk = callbacks.onPcmChunk;
    this.onStatus = callbacks.onStatus;
    this.onError = callbacks.onError;
    this.onBackgroundWarning = callbacks.onBackgroundWarning;
  }

  static checkBrowserSupport(): { supported: boolean; reason?: string } {
    if (!window.isSecureContext) {
      return {
        supported: false,
        reason:
          'El navegador bloquea el micrófono porque esta dirección usa HTTP sin cifrado. Abre la app por HTTPS (Tailscale Serve o mkcert) o desde localhost en este mismo PC.',
      };
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      return {
        supported: false,
        reason: 'Este navegador no admite captura de micrófono mediante MediaDevices.',
      };
    }

    if (typeof AudioWorkletNode === 'undefined') {
      return {
        supported: false,
        reason: 'Este navegador no soporta AudioWorklet para procesamiento en RAM.',
      };
    }

    return { supported: true };
  }

  async start(): Promise<void> {
    if (this.active) return;

    const support = RamAudioCapture.checkBrowserSupport();
    if (!support.supported) {
      throw new Error(support.reason);
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    const ctx = new AudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
    ctx.onstatechange = () => {
      if (this.active && !this.paused && ctx.state === 'suspended') {
        this.wasSuspendedInBackground = true;
        if (document.visibilityState === 'hidden') {
          this.onBackgroundWarning?.(
            'El navegador ha suspendido el micrófono mientras estás fuera de la pestaña. Vuelve a la aplicación para continuar transcribiendo.',
          );
        }
      }
    };
    const workletUrl = new URL('audio-worklet-processor.js', document.baseURI).href;
    await ctx.audioWorklet.addModule(workletUrl);

    const source = ctx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(ctx, 'ram-mic-processor');

    worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
      const floatSamples = event.data;
      if (!this.active || this.paused) {
        safeZeroFill(floatSamples);
        return;
      }

      const rms = computeRms(floatSamples);
      if (!this.dispatchEnabled) {
        safeZeroFill(floatSamples);
        this.emitStatus(Math.min(1, rms * 18));
        return;
      }

      const downsampled = downsampleTo16kInt16(floatSamples, ctx.sampleRate);
      safeZeroFill(floatSamples);

      this.pushResampledFrame(downsampled, rms);
      this.emitStatus(Math.min(1, rms * 18));
    };

    // Enlazamos a un nodo de ganancia cero para mantener el grafo activo sin eco en altavoces
    const muteSink = ctx.createGain();
    muteSink.gain.value = 0;
    source.connect(worklet);
    worklet.connect(muteSink);
    muteSink.connect(ctx.destination);

    this.mediaStream = stream;
    this.audioCtx = ctx;
    this.sourceNode = source;
    this.workletNode = worklet;
    this.active = true;
    this.paused = false;

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    await this.acquireWakeLock();
    this.emitStatus(0);
  }

  setDispatchEnabled(enabled: boolean): void {
    this.dispatchEnabled = enabled;
    if (!enabled) {
      this.clearBuffer();
    }
  }

  setPaused(paused: boolean): void {
    if (!this.active) return;
    if (paused && !this.paused) {
      this.flushBufferedAudio();
    }
    this.paused = paused;
    if (!paused) {
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => undefined);
      }
      void this.acquireWakeLock();
    }
    this.emitStatus(0);
  }

  async stop(): Promise<void> {
    if (!this.active) return;
    this.active = false;
    this.paused = false;
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    this.flushBufferedAudio();

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      await this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
    await this.releaseWakeLock();
    this.emitStatus(0);
  }

  private pushResampledFrame(frame: Int16Array, rms: number): void {
    const frameMs = (frame.length / TARGET_SAMPLE_RATE) * 1000;
    const isVoice = rms >= VAD_RMS_THRESHOLD;

    if (isVoice) {
      this.hasSpeechInBuffer = true;
      this.trailingSilenceMs = 0;
    } else {
      this.trailingSilenceMs += frameMs;
    }

    if (this.hasSpeechInBuffer || this.bufferedSamples > 0) {
      this.bufferedChunks.push(frame);
      this.bufferedSamples += frame.length;
    } else {
      safeZeroFill(frame);
    }

    const accumulatedMs = (this.bufferedSamples / TARGET_SAMPLE_RATE) * 1000;

    if (
      accumulatedMs >= MAX_CHUNK_MS ||
      (this.hasSpeechInBuffer &&
        accumulatedMs >= MIN_FLUSH_MS &&
        this.trailingSilenceMs >= SILENCE_FLUSH_MS)
    ) {
      this.flushBufferedAudio();
    } else if (!this.hasSpeechInBuffer && accumulatedMs >= 1500) {
      this.clearBuffer();
    }
  }

  private flushBufferedAudio(): void {
    const accumulatedMs = (this.bufferedSamples / TARGET_SAMPLE_RATE) * 1000;
    if (!this.hasSpeechInBuffer || accumulatedMs < MIN_FLUSH_MS) {
      this.clearBuffer();
      return;
    }

    const merged = new Int16Array(this.bufferedSamples);
    let offset = 0;
    for (const part of this.bufferedChunks) {
      merged.set(part, offset);
      offset += part.length;
      safeZeroFill(part);
    }

    this.bufferedChunks = [];
    this.bufferedSamples = 0;
    this.hasSpeechInBuffer = false;
    this.trailingSilenceMs = 0;

    const transferCopy = merged.slice();
    safeZeroFill(merged);
    this.onPcmChunk(transferCopy.buffer);
  }

  private clearBuffer(): void {
    for (const part of this.bufferedChunks) {
      safeZeroFill(part);
    }
    this.bufferedChunks = [];
    this.bufferedSamples = 0;
    this.hasSpeechInBuffer = false;
    this.trailingSilenceMs = 0;
  }

  private async acquireWakeLock(): Promise<void> {
    if (!('wakeLock' in navigator) || this.wakeLock) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => {
        this.wakeLock = null;
        this.emitStatus(0);
      });
    } catch {
      // Algunos navegadores móviles rechazan WakeLock según modo ahorro batería; no bloquea la reunión
      this.wakeLock = null;
    }
  }

  private async releaseWakeLock(): Promise<void> {
    if (!this.wakeLock) return;
    try {
      await this.wakeLock.release();
    } catch {
      // Ignorar si ya fue liberado por el navegador
    } finally {
      this.wakeLock = null;
    }
  }

  private emitStatus(level: number): void {
    try {
      this.onStatus({
        recording: this.active,
        paused: this.paused,
        level,
        wakeLockActive: Boolean(this.wakeLock),
      });
    } catch (err) {
      this.onError((err as Error).message);
    }
  }
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

function downsampleTo16kInt16(input: Float32Array, sourceRate: number): Int16Array {
  if (sourceRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, input[i]!));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }

  const ratio = sourceRate / TARGET_SAMPLE_RATE;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(newLength);

  for (let i = 0; i < newLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += input[j]!;
      count += 1;
    }
    const avg = count > 0 ? sum / count : input[Math.min(start, input.length - 1)]!;
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return out;
}
