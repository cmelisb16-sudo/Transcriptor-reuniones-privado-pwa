import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const useShell = process.platform === 'win32';

function formatHora24(date = new Date()) {
  return new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

console.log(`[${formatHora24()}] Compilando paquete compartido (@transcriptor/shared)...`);
const sharedBuild = spawnSync('npm', ['run', 'build', '-w', '@transcriptor/shared'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: useShell,
});

if (sharedBuild.status !== 0) {
  console.error(`[${formatHora24()}] Error al compilar @transcriptor/shared.`);
  process.exit(sharedBuild.status ?? 1);
}

console.log(`[${formatHora24()}] Iniciando servidor local y PWA en modo desarrollo...`);

const children = [
  spawn('npm', ['run', 'dev', '-w', '@transcriptor/server'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: useShell,
  }),
  spawn('npm', ['run', 'dev', '-w', '@transcriptor/web'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: useShell,
  }),
];

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[${formatHora24()}] Cerrando procesos (${signal})...`);
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(0), 300).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

for (const child of children) {
  child.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`[${formatHora24()}] Un proceso finalizó con código ${code}.`);
      shutdown('ERROR');
      process.exitCode = code;
    }
  });
}
