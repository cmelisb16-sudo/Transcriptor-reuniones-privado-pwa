import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import type { ServerAsrProviderId } from '../providers/asr/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

const rootEnvPath = path.join(repoRoot, '.env');
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const envSchema = z.object({
  HOST: z.string().trim().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  DATA_DIR: z.string().trim().min(1).default('./datos'),
  ASR_PROVIDER: z.enum(['whisper-local', 'mock']).default('whisper-local'),
  WHISPER_SERVER_URL: z.string().trim().url().default('http://127.0.0.1:8178'),
  OLLAMA_BASE_URL: z.string().trim().url().default('http://127.0.0.1:11434'),
  OLLAMA_MODEL: z.string().trim().min(1).default('gemma3:12b'),
  GEMINI_API_KEY: z.string().trim().optional().default(''),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-4-hydrogen'),
  HTTPS_CERT_PATH: z.string().trim().optional().default(''),
  HTTPS_KEY_PATH: z.string().trim().optional().default(''),
});

export interface AppConfig {
  repoRoot: string;
  host: string;
  port: number;
  dataDir: string;
  asrProvider: ServerAsrProviderId;
  whisperServerUrl: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  geminiApiKey: string;
  geminiModel: string;
  httpsCertPath: string;
  httpsKeyPath: string;
  webDistDir: string;
  /** Invariante de privacidad: nunca se almacena audio en disco ni en nube. */
  audioPersistenceDisabled: true;
}

export function loadConfig(overrides: Partial<Record<string, string | number>> = {}): AppConfig {
  const merged = {
    ...process.env,
    ...Object.fromEntries(
      Object.entries(overrides).map(([k, v]) => [k, v === undefined ? undefined : String(v)]),
    ),
  };

  const parsed = envSchema.parse(merged);
  const resolveFromRoot = (target: string): string =>
    path.isAbsolute(target) ? target : path.resolve(repoRoot, target);

  return {
    repoRoot,
    host: parsed.HOST,
    port: parsed.PORT,
    dataDir: resolveFromRoot(parsed.DATA_DIR),
    asrProvider: parsed.ASR_PROVIDER,
    whisperServerUrl: parsed.WHISPER_SERVER_URL.replace(/\/+$/, ''),
    ollamaBaseUrl: parsed.OLLAMA_BASE_URL.replace(/\/+$/, ''),
    ollamaModel: parsed.OLLAMA_MODEL,
    geminiApiKey: parsed.GEMINI_API_KEY,
    geminiModel: parsed.GEMINI_MODEL,
    httpsCertPath: parsed.HTTPS_CERT_PATH ? resolveFromRoot(parsed.HTTPS_CERT_PATH) : '',
    httpsKeyPath: parsed.HTTPS_KEY_PATH ? resolveFromRoot(parsed.HTTPS_KEY_PATH) : '',
    webDistDir: path.join(repoRoot, 'apps/web/dist'),
    audioPersistenceDisabled: true,
  };
}
