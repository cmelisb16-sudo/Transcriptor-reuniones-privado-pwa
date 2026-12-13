import { GoogleGenAI } from '@google/genai';
import type { ProviderHealth } from '@transcriptor/shared';
import { parseDeliverableSections } from '../../templates/reunionAEntregables.js';
import type { DeliverableGenerator, LlmGenerationInput, LlmGenerationOutput } from './types.js';

/**
 * Modo 3 (bajo demanda, solo texto): envía únicamente la transcripción de texto a Gemini API
 * cuando el usuario lo solicita explícitamente al finalizar la reunión (`store: false`).
 */
export class GeminiOnDemandGenerator implements DeliverableGenerator {
  readonly mode = 'gemini' as const;

  constructor(
    private readonly apiKey: string,
    private readonly defaultModel: string,
  ) {}

  async healthCheck(): Promise<ProviderHealth> {
    if (!this.apiKey) {
      return {
        ok: false,
        modelo: this.defaultModel,
        detalle:
          'GEMINI_API_KEY no configurada en .env. Puedes copiar el prompt manualmente o añadir la clave cuando quieras.',
      };
    }

    return {
      ok: true,
      modelo: this.defaultModel,
      detalle: `Gemini API lista bajo demanda (${this.defaultModel}). Solo se envía texto al pulsar generar.`,
    };
  }

  async generate(input: LlmGenerationInput): Promise<LlmGenerationOutput> {
    if (!this.apiKey) {
      throw new Error(
        'Falta GEMINI_API_KEY en el archivo .env. Puedes usar «Copiar/Exportar para Gemini» sin API key.',
      );
    }

    const model = input.modelOverride?.trim() || this.defaultModel;
    const ai = new GoogleGenAI({ apiKey: this.apiKey });

    const interaction = await ai.interactions.create({
      model,
      system_instruction: input.bundle.systemInstruction,
      input: input.bundle.userPrompt,
      store: false,
    });

    const rawText = interaction.output_text?.trim() ?? '';
    if (!rawText) {
      throw new Error('Gemini API no devolvió texto en la respuesta.');
    }

    return {
      modo: 'gemini',
      modeloUsado: model,
      sections: parseDeliverableSections(rawText, input.deliverableIds),
    };
  }
}
