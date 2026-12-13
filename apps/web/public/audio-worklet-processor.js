/**
 * AudioWorkletProcessor que envía muestras Float32 directamente en RAM al hilo principal.
 * Al transferir la propiedad del ArrayBuffer, el hilo de audio libera sus bytes sin copias en disco.
 */
class RamMicProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs?.[0]?.[0];
    if (channel && channel.length > 0) {
      const samples = new Float32Array(channel.length);
      samples.set(channel);
      this.port.postMessage(samples, [samples.buffer]);
    }
    return true;
  }
}

registerProcessor('ram-mic-processor', RamMicProcessor);
