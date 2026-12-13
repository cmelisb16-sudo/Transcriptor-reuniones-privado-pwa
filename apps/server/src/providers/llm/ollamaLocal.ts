import type { ProviderHealth } from '@transcriptor/shared';
import { parseDeliverableSections } from '../../templates/reunionAEntregables.js';
import type { DeliverableGenerator, LlmGenerationInput, LlmGenerationOutput } from './types.js';

interface OllamaTagsResponse {
  models?: Array<{ name?: string }>;
}

interface OllamaChatResponse {
  message?: { content?: string };
}

/**
 * Modo 2 (100 % local): genera actas y entregables usando Ollama en tu propio PC.
 */
export class OllamaLocalGenerator implements DeliverableGenerator {
  readonly mode = 'ollama' as const;

  constructor(
    private readonly baseUrl: string,
    private readonly defaultModel: string,
  ) {}

  async healthCheck(): Promise<ProviderHealth> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) {
        return {
          ok: false,
          modelo: this.defaultModel,
          detalle: `Ollama respondió con código ${res.status} en ${this.baseUrl}.`,
        };
      }
      const data = (await res.json()) as OllamaTagsResponse;
      const available = (data.models ?? [])
        .map((m) => m.name)
        .filter((name): name is string => Boolean(name));

      return {
        ok: true,
        modelo: this.defaultModel,
        modelosDisponibles: available,
        detalle:
          available.length > 0
            ? `Ollama conectado (${available.length} modelos locales disponibles).`
            : 'Ollama activo, aunque no se detectaron modelos descargados todavía.',
      };
    } catch {
      return {
        ok: false,
        modelo: this.defaultModel,
        detalle: `Ollama no responde en ${this.baseUrl}. Puedes usar el modo Exportar prompt o iniciar Ollama.`,
      };
    }
  }

  async generate(input: LlmGenerationInput): Promise<LlmGenerationOutput> {
    const model = input.modelOverride?.trim() || this.defaultModel;

    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: input.bundle.systemInstruction },
          { role: 'user', content: input.bundle.userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(180_000),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(
        `Error al generar entregables con Ollama (${response.status}): ${errorText || 'sin detalle'}`,
      );
    }

    const data = (await response.json()) as OllamaChatResponse;
    const rawText = data.message?.content?.trim() ?? '';
    if (!rawText) {
      throw new Error(`Ollama devolvió una respuesta vacía usando el modelo ${model}.`);
    }

    return {
      modo: 'ollama',
      modeloUsado: model,
      sections: parseDeliverableSections(rawText, input.deliverableIds),
    };
  }
}
