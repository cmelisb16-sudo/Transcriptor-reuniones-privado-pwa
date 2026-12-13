import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterWhisperHallucinations } from '../src/whisperFilter.js';

describe('Filtro anti-alucinaciones de Whisper en español', () => {
  it('elimina marcadores de ruido y frases fantasma de subtítulos', () => {
    assert.equal(filterWhisperHallucinations('[SILENCIO]'), '');
    assert.equal(filterWhisperHallucinations('(música)'), '');
    assert.equal(filterWhisperHallucinations('Gracias por ver el vídeo.'), '');
    assert.equal(filterWhisperHallucinations('¡Suscríbete al canal!'), '');
    assert.equal(filterWhisperHallucinations('Subtítulos realizados por la comunidad'), '');
    assert.equal(filterWhisperHallucinations('...'), '');
  });

  it('elimina bucles repetitivos y combinaciones fantasma de despedida', () => {
    assert.equal(filterWhisperHallucinations('Adiós tienes que ver adiós gracias adiós.'), '');
    assert.equal(filterWhisperHallucinations('adiós adiós adiós'), '');
    assert.equal(
      filterWhisperHallucinations('gracias a dios gracias a dios gracias a dios'),
      '',
    );
  });

  it('descarta despedidas breves en baja energía pero conserva frases reales', () => {
    assert.equal(
      filterWhisperHallucinations('Gracias a Dios.', { rms: 0.012, durationMs: 900 }),
      '',
    );
    assert.equal(
      filterWhisperHallucinations('Adiós.', { rms: 0.015, durationMs: 1100 }),
      '',
    );

    const realPhrase = 'Muchas gracias a todos por asistir, cerramos a las 18:00.';
    assert.equal(
      filterWhisperHallucinations(realPhrase, { rms: 0.03, durationMs: 3200 }),
      realPhrase,
    );
    assert.equal(
      filterWhisperHallucinations('Adiós, nos vemos mañana a las 09:30.', {
        rms: 0.032,
        durationMs: 2400,
      }),
      'Adiós, nos vemos mañana a las 09:30.',
    );
  });
});
