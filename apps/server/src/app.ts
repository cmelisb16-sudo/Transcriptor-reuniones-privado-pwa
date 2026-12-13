import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { type AppConfig, loadConfig } from './config/env.js';
import { AsrProviderRegistry } from './providers/asr/index.js';
import { LlmGeneratorRegistry } from './providers/llm/index.js';
import { createApiRouter } from './routes/api.js';
import { MeetingStore } from './storage/meetingStore.js';
import { attachTranscriptionWebSocket } from './ws/transcriptionWs.js';

export interface ServerAppInstance {
  app: express.Express;
  httpServer: http.Server | https.Server;
  store: MeetingStore;
  config: AppConfig;
  isHttpsConfigured: boolean;
  close: () => Promise<void>;
}

export function createServerApp(
  configOverrides: Partial<Record<string, string | number>> = {},
): ServerAppInstance {
  const config = loadConfig(configOverrides);
  const store = new MeetingStore(config.dataDir);
  const asrRegistry = new AsrProviderRegistry(config);
  const llmRegistry = new LlmGeneratorRegistry(config);

  const hasCertFiles =
    Boolean(config.httpsCertPath) &&
    Boolean(config.httpsKeyPath) &&
    fs.existsSync(config.httpsCertPath) &&
    fs.existsSync(config.httpsKeyPath);

  const app = express();
  app.set('trust proxy', true);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          connectSrc: [
            "'self'",
            'ws:',
            'wss:',
            'https://huggingface.co',
            'https://*.hf.co',
            'https://*.huggingface.co',
            'https://cdn.jsdelivr.net',
          ],
          imgSrc: ["'self'", 'data:'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
          workerSrc: ["'self'", 'blob:'],
          upgradeInsecureRequests: null,
        },
      },
      crossOriginOpenerPolicy: false,
      strictTransportSecurity: hasCertFiles ? undefined : false,
    }),
  );
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.use(
    '/api',
    createApiRouter({
      config,
      store,
      asrRegistry,
      llmRegistry,
      isHttpsConfigured: hasCertFiles,
    }),
  );

  // En producción sirve los archivos estáticos compilados de la PWA
  if (fs.existsSync(config.webDistDir)) {
    app.use(express.static(config.webDistDir));
    app.get(/^(?!\/api(?:\/|$)|\/ws(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(config.webDistDir, 'index.html'));
    });
  }

  const httpServer = hasCertFiles
    ? https.createServer(
        {
          cert: fs.readFileSync(config.httpsCertPath),
          key: fs.readFileSync(config.httpsKeyPath),
        },
        app,
      )
    : http.createServer(app);

  const wss = attachTranscriptionWebSocket({
    server: httpServer,
    config,
    store,
    asrRegistry,
  });

  const close = async (): Promise<void> => {
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    store.close();
  };

  return {
    app,
    httpServer,
    store,
    config,
    isHttpsConfigured: hasCertFiles,
    close,
  };
}
