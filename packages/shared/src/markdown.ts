import type { MeetingMetadata, TranscriptSegment } from './types.js';

/**
 * Genera el contenido Markdown completo de una transcripción en español y formato 24h.
 */
export function renderTranscriptMarkdown(
  metadatos: MeetingMetadata,
  segmentos: TranscriptSegment[],
): string {
  const participantes =
    metadatos.participantes.length > 0 ? metadatos.participantes.join(', ') : 'No indicado';
  const fin = metadatos.finalizadaHora24 ?? 'En curso';

  const header = [
    `# ${metadatos.titulo}`,
    '',
    `- **Fecha:** ${metadatos.iniciadaFechaEs}`,
    `- **Inicio (24h):** ${metadatos.iniciadaHora24}`,
    `- **Finalización (24h):** ${fin}`,
    `- **Duración:** ${metadatos.duracionFormato}`,
    `- **Participantes:** ${participantes}`,
    `- **Motor de transcripción:** ${metadatos.proveedorAsr}`,
    `- **Privacidad:** Audio no almacenado (0 bytes en disco ni en la nube)`,
    '',
    '## Transcripción',
    '',
  ];

  if (segmentos.length === 0) {
    header.push('_Sin segmentos transcritos todavía._');
    return `${header.join('\n')}\n`;
  }

  const lines = segmentos.map((seg) => {
    const tag =
      seg.kind === 'marker'
        ? ` [MARCADOR: ${(seg.markerKind ?? 'nota').toUpperCase()}]`
        : seg.kind === 'manual'
          ? ' [NOTA MANUAL]'
          : '';
    const speaker = seg.speaker ? ` **${seg.speaker}:**` : '';
    return `- **[${seg.timestamp24} | ${seg.wallClock24}]**${tag}${speaker} ${seg.text}`;
  });

  return `${[...header, ...lines].join('\n')}\n`;
}

/**
 * Genera la versión en texto plano (.txt) de una transcripción en español y formato 24h.
 */
export function renderTranscriptPlainText(
  metadatos: MeetingMetadata,
  segmentos: TranscriptSegment[],
): string {
  const header = [
    `${metadatos.titulo}`,
    `Fecha: ${metadatos.iniciadaFechaEs} | Inicio: ${metadatos.iniciadaHora24} | Fin: ${metadatos.finalizadaHora24 ?? 'En curso'} | Duración: ${metadatos.duracionFormato}`,
    `Participantes: ${metadatos.participantes.length > 0 ? metadatos.participantes.join(', ') : 'No indicado'}`,
    `Privacidad: Audio no almacenado (solo texto)`,
    '------------------------------------------------------------',
  ];

  const lines = segmentos.map((seg) => {
    const tag = seg.kind === 'marker' ? `[${(seg.markerKind ?? 'nota').toUpperCase()}] ` : '';
    const speaker = seg.speaker ? `${seg.speaker}: ` : '';
    return `[${seg.timestamp24} | ${seg.wallClock24}] ${tag}${speaker}${seg.text}`;
  });

  return `${[...header, ...lines].join('\n')}\n`;
}
