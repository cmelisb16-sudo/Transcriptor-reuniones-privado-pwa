import type { AsrProviderId, ProviderHealth } from '@transcriptor/shared';

export interface TranscribeOptions {
  language: 'es';
  contextPrompt?: string;
}

export interface TranscriptionResult {
  text: string;
}

export interface TranscriptionProvider {
  readonly id: AsrProviderId;
  readonly name: string;
  readonly mode: 'local' | 'mock';
  readonly privacyNote: string;
  healthCheck(): Promise<ProviderHealth>;
  transcribePcm16(pcm16: Buffer, options: TranscribeOptions): Promise<TranscriptionResult>;
}
