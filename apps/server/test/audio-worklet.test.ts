import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workletPath = path.resolve(
  __dirname,
  '../../web/public/audio-worklet-processor.js',
);

describe('Regresión de AudioWorkletProcessor en RAM', () => {
  it('transfiere muestras Float32 sin lanzar TypeError por buffer desconectado', () => {
    const code = fs.readFileSync(workletPath, 'utf8');
    const postedSamples: Float32Array[] = [];
    let RegisteredClass: (new () => {
      port: { postMessage: (msg: unknown, transfer?: Transferable[]) => void };
      process: (inputs: Float32Array[][]) => boolean;
    }) | null = null;

    class MockAudioWorkletProcessor {
      port = {
        postMessage: (msg: unknown, transfer: Transferable[] = []) => {
          const cloned = structuredClone(msg, { transfer }) as Float32Array;
          postedSamples.push(cloned);
        },
      };
    }

    const context = vm.createContext({
      AudioWorkletProcessor: MockAudioWorkletProcessor,
      Float32Array,
      registerProcessor: (_name: string, ctor: typeof RegisteredClass) => {
        RegisteredClass = ctor;
      },
    });

    vm.runInContext(code, context);
    assert.ok(RegisteredClass, 'Debe registrar ram-mic-processor');

    const processor = new RegisteredClass();
    const input = new Float32Array(128).fill(0.25);

    const keepAlive = processor.process([[input]]);
    assert.equal(keepAlive, true);
    assert.equal(postedSamples.length, 1);
    assert.equal(postedSamples[0]!.length, 128);
    assert.equal(postedSamples[0]![0], 0.25);
  });
});
