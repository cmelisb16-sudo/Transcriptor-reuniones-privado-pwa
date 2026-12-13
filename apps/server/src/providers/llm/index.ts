import type { LlmMode, ProviderHealth } from '@transcriptor/shared';
import type { AppConfig } from '../../config/env.js';
import { ExportPromptGenerator } from './exportPrompt.js';
import { GeminiOnDemandGenerator } from './geminiOnDemand.js';
import { OllamaLocalGenerator } from './ollamaLocal.js';
import type { DeliverableGenerator } from './types.js';

export type { DeliverableGenerator, LlmGenerationInput, LlmGenerationOutput } from './types.js';

export class LlmGeneratorRegistry {
  private readonly generators: Record<LlmMode, DeliverableGenerator>;

  constructor(config: AppConfig) {
    this.generators = {
      'export-prompt': new ExportPromptGenerator(),
      ollama: new OllamaLocalGenerator(config.ollamaBaseUrl, config.ollamaModel),
      gemini: new GeminiOnDemandGenerator(config.geminiApiKey, config.geminiModel),
    };
  }

  get(mode: LlmMode): DeliverableGenerator {
    return this.generators[mode];
  }

  async getStatus(): Promise<{
    exportPrompt: ProviderHealth;
    ollama: ProviderHealth;
    gemini: ProviderHealth;
  }> {
    const [exportPrompt, ollama, gemini] = await Promise.all([
      this.generators['export-prompt'].healthCheck(),
      this.generators.ollama.healthCheck(),
      this.generators.gemini.healthCheck(),
    ]);
    return { exportPrompt, ollama, gemini };
  }
}
