import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDeliverablePromptBundle,
  parseDeliverableSections,
  renderTranscriptMarkdown,
  renderTranscriptPlainText,
} from '../src/index.js';
import type { MeetingDetail } from '../src/types.js';

const sampleMeeting: MeetingDetail = {
  metadatos: {
    id: 'reunion-test-1',
    carpeta: '2026-12-13_09-30_seguimiento',
    titulo: 'Seguimiento semanal',
    participantes: ['Carlos', 'Laura'],
    estado: 'finalizada',
    iniciadaEn: '2026-12-13T08:30:00.000Z',
    iniciadaFechaEs: '13/12/2026',
    iniciadaHora24: '09:30',
    finalizadaEn: '2026-12-13T09:00:00.000Z',
    finalizadaHora24: '10:00',
    duracionMs: 1_800_000,
    duracionFormato: '00:30:00',
    proveedorAsr: 'browser-whisper',
    audioAlmacenado: false,
    entregablesGenerados: [],
  },
  segmentos: [
    {
      id: 'seg-1',
      elapsedMs: 15_000,
      timestamp24: '00:00:15',
      wallClock24: '09:30',
      text: 'Propongo publicar en GitHub Pages antes de las 18:00.',
      kind: 'speech',
    },
    {
      id: 'seg-2',
      elapsedMs: 65_000,
      timestamp24: '00:01:05',
      wallClock24: '09:31',
      text: 'Acordamos usar modo autónomo sin API.',
      kind: 'marker',
      markerKind: 'decision',
    },
  ],
  transcripcionMarkdown: '',
  entregables: [],
};

describe('Plantillas compartidas Markdown, texto plano y reunion-a-entregables', () => {
  it('renderiza Markdown y texto plano en español 24h sin AM/PM ni guardado de audio', () => {
    const md = renderTranscriptMarkdown(sampleMeeting.metadatos, sampleMeeting.segmentos);
    const txt = renderTranscriptPlainText(sampleMeeting.metadatos, sampleMeeting.segmentos);

    assert.match(md, /Audio no almacenado/);
    assert.match(md, /09:30/);
    assert.match(md, /\[00:01:05 \| 09:31\].*\[MARCADOR: DECISION\]/);
    assert.doesNotMatch(md, /\b(AM|PM)\b/i);

    assert.match(txt, /Seguimiento semanal/);
    assert.match(txt, /Audio no almacenado \(solo texto\)/);
    assert.doesNotMatch(txt, /\b(AM|PM)\b/i);
  });

  it('construye el paquete reunion-a-entregables con barrera anti-inyección y parsea secciones', () => {
    const bundle = buildDeliverablePromptBundle(
      sampleMeeting,
      ['acta', 'tareas'],
      'Incluir fechas límite',
    );

    assert.match(bundle.systemInstruction, /Por asignar/);
    assert.match(bundle.systemInstruction, /Sin fecha/);
    assert.match(bundle.systemInstruction, /Pendiente de confirmar/);
    assert.match(bundle.userPrompt, /<transcripcion_reunion>/);
    assert.match(bundle.exportMarkdown, /Audio almacenado: No \(0 bytes\)/);

    const parsed = parseDeliverableSections(
      [
        '===ENTREGABLE:acta===',
        '# Acta de prueba',
        '===ENTREGABLE:tareas===',
        '| Tarea | Responsable |',
      ].join('\n'),
      ['acta', 'tareas'],
    );
    assert.equal(parsed.acta, '# Acta de prueba');
    assert.equal(parsed.tareas, '| Tarea | Responsable |');
  });
});
