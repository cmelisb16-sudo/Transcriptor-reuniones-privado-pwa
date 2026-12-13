import os from 'node:os';
import { formatTime24WithSeconds } from '@transcriptor/shared';
import { createServerApp } from './app.js';

function getLocalLanAddresses(): string[] {
  const interfaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

const instance = createServerApp();
const { config, httpServer, isHttpsConfigured } = instance;
const protocol = isHttpsConfigured ? 'https' : 'http';

httpServer.listen(config.port, config.host, () => {
  const hora = formatTime24WithSeconds(new Date());
  console.log(`\n[${hora}] Transcriptor de Reuniones iniciado`);
  console.log(`  • Local:      ${protocol}://localhost:${config.port}`);
  for (const ip of getLocalLanAddresses()) {
    console.log(`  • Red local:  ${protocol}://${ip}:${config.port}`);
  }
  console.log(`  • HTTPS:      ${isHttpsConfigured ? 'Activo con certificados locales' : 'Desactivado (usa Tailscale Serve o mkcert para micrófono en móvil)'}`);
  console.log(`  • Motor ASR:  ${config.asrProvider} (${config.whisperServerUrl})`);
  console.log(`  • Datos:      ${config.dataDir} (SOLO TEXTO: .md, .json y sqlite)`);
  console.log(`  • Privacidad: Cero almacenamiento de audio activado`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`\n[${formatTime24WithSeconds(new Date())}] Cerrando servidor (${signal})...`);
  await instance.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
