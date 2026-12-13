import type { DeliverableId, ProviderHealth } from '@transcriptor/shared';
import { getDeliverableSpec } from '@transcriptor/shared';
import type { DeliverableGenerator, LlmGenerationInput, LlmGenerationOutput } from './types.js';

/**
 * Modo 1 (0 €, sin llamadas externas): prepara el paquete completo con las reglas de
 * `reunion-a-entregables` listo para copiar a Gemini o a tu agente de Antigravity.
 */
export class ExportPromptGenerator implements DeliverableGenerator {
  readonly mode = 'export-prompt' as const;

  async healthCheck(): Promise<ProviderHealth> {
    return {
      ok: true,
      detalle: 'Siempre disponible sin coste ni conexión externa.',
    };
  }

  async generate(input: LlmGenerationInput): Promise<LlmGenerationOutput> {
    const sections = {} as Record<DeliverableId, string>;
    for (const id of input.deliverableIds) {
      const spec = getDeliverableSpec(id);
      sections[id] = [
        `# ${spec.titulo} (Paquete listo para Gemini o agente)`,
        '',
        '> Este entregable se preparó en modo **Exportar/Copiar prompt** sin enviar datos a ningún servicio externo.',
        '> Pega el bloque inferior en Gemini o en tu agente para obtener el documento redactado.',
        '',
        '---',
        '',
        input.bundle.exportMarkdown,
      ].join('\n');
    }

    return {
      modo: 'export-prompt',
      modeloUsado: 'Exportación manual (sin API)',
      sections,
      promptExportado: input.bundle.exportMarkdown,
    };
  }
}
