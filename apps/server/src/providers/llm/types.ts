import type { DeliverableId, LlmMode, ProviderHealth } from '@transcriptor/shared';
import type { DeliverablePromptBundle } from '../../templates/reunionAEntregables.js';

export interface LlmGenerationInput {
  bundle: DeliverablePromptBundle;
  deliverableIds: DeliverableId[];
  modelOverride?: string;
}

export interface LlmGenerationOutput {
  modo: LlmMode;
  modeloUsado?: string;
  sections: Record<DeliverableId, string>;
  promptExportado?: string;
  advertencia?: string;
}

export interface DeliverableGenerator {
  readonly mode: LlmMode;
  healthCheck(): Promise<ProviderHealth>;
  generate(input: LlmGenerationInput): Promise<LlmGenerationOutput>;
}
