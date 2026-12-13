import type { AppConfig } from '../../config/env.js';
import { MockAsrProvider } from './mockAsr.js';
import type { TranscriptionProvider } from './types.js';
import { LocalWhisperServerProvider } from './whisperLocal.js';

export type { TranscribeOptions, TranscriptionProvider, TranscriptionResult } from './types.js';
export type ServerAsrProviderId = 'whisper-local' | 'mock';

export class AsrProviderRegistry {
  private readonly providers: Record<ServerAsrProviderId, TranscriptionProvider>;

  constructor(config: AppConfig) {
    this.providers = {
      'whisper-local': new LocalWhisperServerProvider(config.whisperServerUrl),
      mock: new MockAsrProvider(),
    };
  }

  get(id: ServerAsrProviderId): TranscriptionProvider {
    return this.providers[id];
  }

  all(): TranscriptionProvider[] {
    return Object.values(this.providers);
  }
}
