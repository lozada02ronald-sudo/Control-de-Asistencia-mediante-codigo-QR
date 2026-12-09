import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const backendUrl = 'http://127.0.0.1:4180';
let backend;
let vite;

async function health() {
  try {
    const response = await fetch(backendUrl + '/api/health', { signal: AbortSignal.timeout(1000) });
    return await response.json();
  } catch {
    return null;
  }
}

function ready(result) {
  return result?.status === 'online' && result.api_version === '3.1.0';
}

async function startBackend() {
  const existing = await health();
  if (ready(existing)) return;
  if (existing) throw new Error('El puerto 4180 sirve una API anterior o con errores. Cierra ese servidor y vuelve a iniciar AcadeQR.');

  const windows = process.platform === 'win32';
  const venv = fileURLToPath(new URL(windows ? '../backend/.venv/Scripts/python.exe' : '../backend/.venv/bin/python', import.meta.url));
  const venvReady =
    existsSync(venv) &&
    spawnSync(venv, ['-c', 'import uvicorn, fastapi, pymysql, bcrypt, jwt'], { stdio: 'ignore' }).status === 0;
  const python = process.env.ACADEQR_PYTHON || (venvReady ? venv : windows ? 'python' : 'python3');
  let startupError;
  backend = spawn(python, ['-m', 'uvicorn', '--app-dir', 'backend', 'app:app', '--host', '127.0.0.1', '--port', '4180'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  backend.on('error', (error) => { startupError = error; });

  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (startupError || backend.exitCode !== null || backend.signalCode !== null) break;
    if (ready(await health())) return;
    await delay(350);
  }
  throw new Error('No arrancó el servidor de cuentas. Revisa el error de Python mostrado arriba y backend/requirements.txt.', { cause: startupError });
}

try {
  if (!process.env.VITE_API_TARGET) await startBackend();

  vite = spawn(process.execPath, [
    fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)),
    '--port', '3000', '--host', '0.0.0.0', ...process.argv.slice(2),
  ], { cwd: root, stdio: 'inherit' });
  vite.on('error', (error) => {
    console.error(error.message);
    backend?.kill();
    process.exitCode = 1;
  });
  vite.on('exit', (code) => {
    backend?.kill();
    process.exitCode = code ?? 0;
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      vite.kill();
      backend?.kill();
    });
  }
} catch (error) {
  console.error(error.message);
  backend?.kill();
  process.exitCode = 1;
}
