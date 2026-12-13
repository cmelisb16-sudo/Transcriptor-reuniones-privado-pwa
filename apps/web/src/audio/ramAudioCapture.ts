/**
 * Captura micrófono exclusivamente en memoria RAM mediante AudioWorklet,
 * remuestrea a 16 kHz PCM16 mono, aplica detección adaptativa de actividad vocal (VAD)
 * con recorte de silencios y envía bloques temporales limpios por callback.
 *
 * Nunca crea blobs persistentes ni almacena audio en IndexedDB, localStorage o CacheStorage.
 */

const TARGET_SAMPLE_RATE = 16_000;
const PRE_ROLL_MAX_SAMPLES = 4_000; // 250 ms en RAM para no cortar la primera sílaba
const MAX_CHUNK_MS = 9_000;
const SILENCE_FLUSH_MS = 1_200;
const MIN_FLUSH_MS = 850;
const MIN_VOICED_MS = 280;
const MIN_PEAK_RMS = 0.02;
const MIN_OVERALL_RMS = 0.009;
const SILENCE_MARGIN_SAMPLES = 2_560; // 160 ms de margen al recortar silencios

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
  private preRollChunks: Int16Array[] = [];
  private preRollSamples = 0;

  private hasSpeechInBuffer = false;
  private trailingSilenceMs = 0;
  private voicedMs = 0;
  private peakRms = 0;
  private noiseFloorRms = 0.005;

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
    this.clearPreRoll();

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
    const dynamicThreshold = Math.min(0.05, Math.max(0.015, this.noiseFloorRms * 2.6));
    const isVoice = rms >= dynamicThreshold;

    if (!isVoice && rms < dynamicThreshold * 0.9) {
      const updated = this.noiseFloorRms * 0.95 + rms * 0.05;
      this.noiseFloorRms = Math.min(0.02, Math.max(0.002, updated));
    }

    if (isVoice) {
      if (!this.hasSpeechInBuffer && this.preRollChunks.length > 0) {
        this.bufferedChunks.push(...this.preRollChunks);
        this.bufferedSamples += this.preRollSamples;
        this.preRollChunks = [];
        this.preRollSamples = 0;
      }
      this.hasSpeechInBuffer = true;
      this.trailingSilenceMs = 0;
      this.voicedMs += frameMs;
      if (rms > this.peakRms) {
        this.peakRms = rms;
      }
      this.bufferedChunks.push(frame);
      this.bufferedSamples += frame.length;
    } else if (this.hasSpeechInBuffer) {
      this.trailingSilenceMs += frameMs;
      this.bufferedChunks.push(frame);
      this.bufferedSamples += frame.length;
    } else {
      this.preRollChunks.push(frame);
      this.preRollSamples += frame.length;
      while (this.preRollSamples > PRE_ROLL_MAX_SAMPLES && this.preRollChunks.length > 0) {
        const dropped = this.preRollChunks.shift()!;
        this.preRollSamples -= dropped.length;
        safeZeroFill(dropped);
      }
      return;
    }

    const accumulatedMs = (this.bufferedSamples / TARGET_SAMPLE_RATE) * 1000;

    if (
      accumulatedMs >= MAX_CHUNK_MS ||
      (this.hasSpeechInBuffer &&
        accumulatedMs >= MIN_FLUSH_MS &&
        this.trailingSilenceMs >= SILENCE_FLUSH_MS)
    ) {
      this.flushBufferedAudio();
    }
  }

  private flushBufferedAudio(): void {
    const accumulatedMs = (this.bufferedSamples / TARGET_SAMPLE_RATE) * 1000;
    if (
      !this.hasSpeechInBuffer ||
      accumulatedMs < 500 ||
      this.voicedMs < MIN_VOICED_MS ||
      this.peakRms < MIN_PEAK_RMS
    ) {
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
    this.voicedMs = 0;
    this.peakRms = 0;

    const silenceGate = Math.max(0.01, this.noiseFloorRms * 1.8);
    const trimmed = trimSilenceInt16(merged, silenceGate, SILENCE_MARGIN_SAMPLES);
    safeZeroFill(merged);

    if (trimmed.length < TARGET_SAMPLE_RATE * 0.5) {
      safeZeroFill(trimmed);
      return;
    }

    const overallRms = computeInt16Rms(trimmed);
    if (overallRms < MIN_OVERALL_RMS) {
      safeZeroFill(trimmed);
      return;
    }

    const transferCopy = trimmed.slice();
    safeZeroFill(trimmed);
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
    this.voicedMs = 0;
    this.peakRms = 0;
  }

  private clearPreRoll(): void {
    for (const part of this.preRollChunks) {
      safeZeroFill(part);
    }
    this.preRollChunks = [];
    this.preRollSamples = 0;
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

function computeInt16Rms(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const norm = samples[i]! / 32768;
    sum += norm * norm;
  }
  return Math.sqrt(sum / samples.length);
}

function trimSilenceInt16(
  samples: Int16Array,
  rmsThreshold: number,
  marginSamples: number,
): Int16Array {
  const windowSize = 320; // 20 ms a 16 kHz
  let firstSpeech = -1;
  let lastSpeech = -1;

  for (let start = 0; start < samples.length; start += windowSize) {
    const end = Math.min(samples.length, start + windowSize);
    let sum = 0;
    for (let i = start; i < end; i += 1) {
      const v = samples[i]! / 32768;
      sum += v * v;
    }
    const winRms = Math.sqrt(sum / Math.max(1, end - start));
    if (winRms >= rmsThreshold) {
      if (firstSpeech === -1) firstSpeech = start;
      lastSpeech = end;
    }
  }

  if (firstSpeech === -1 || lastSpeech === -1) {
    return new Int16Array(0);
  }

  const trimStart = Math.max(0, firstSpeech - marginSamples);
  const trimEnd = Math.min(samples.length, lastSpeech + marginSamples);
  return samples.slice(trimStart, trimEnd);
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
