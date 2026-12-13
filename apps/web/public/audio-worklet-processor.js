/**
 * AudioWorkletProcessor que envía muestras Float32 directamente en RAM al hilo principal.
 * No guarda ni persiste audio en disco ni almacenamiento local.
 */
class RamMicProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      // Clonamos el bloque de 128 muestras en RAM y lo transferimos para su remuestreo inmediato
      const samples = new Float32Array(input[0].length);
      samples.set(input[0]);
      this.port.postMessage(samples, [samples.buffer]);
      samples.fill(0);
    }
    return true;
  }
}

registerProcessor('ram-mic-processor', RamMicProcessor);
