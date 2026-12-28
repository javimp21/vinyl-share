import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';

const POT_HOST = '127.0.0.1';
const POT_PORT = Number(process.env.BGUTIL_PORT || 4416);
const POT_BASE_URL =
  process.env.BGUTIL_BASE_URL?.trim().replace(/\/+$/, '') || `http://${POT_HOST}:${POT_PORT}`;
const POT_SERVER_PATH = process.env.BGUTIL_SERVER_PATH?.trim() || '';
const POT_MAX_HEAP_MB = Math.max(64, Number(process.env.BGUTIL_MAX_HEAP_MB || 160));
const READY_CACHE_MS = 15_000;
const MAX_RESTARTS = 5;

let child: ChildProcess | null = null;
let started = false;
let shuttingDown = false;
let restartCount = 0;
let restartTimer: NodeJS.Timeout | null = null;
let readyUntil = 0;

function logPrefixed(level: 'log' | 'warn', chunk: Buffer): void {
  const lines = chunk
    .toString('utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    console[level]('[bgutil]', line);
  }
}

export function getPotProviderBaseUrl(): string {
  return POT_BASE_URL;
}

export function isPotProviderConfigured(): boolean {
  return Boolean((POT_SERVER_PATH && existsSync(POT_SERVER_PATH)) || process.env.BGUTIL_BASE_URL?.trim());
}

function spawnPotChild(): void {
  if (shuttingDown || child || !POT_SERVER_PATH || !existsSync(POT_SERVER_PATH)) return;

  const cwd = dirname(dirname(POT_SERVER_PATH));
  let proc: ChildProcess;
  try {
    proc = spawn(
      process.execPath,
      [`--max-old-space-size=${POT_MAX_HEAP_MB}`, POT_SERVER_PATH, '--host', POT_HOST, '--port', String(POT_PORT)],
      {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
  } catch (err) {
    console.warn('[bgutil] failed to spawn POT server:', err instanceof Error ? err.message : err);
    return;
  }

  child = proc;
  proc.stdout?.on('data', (chunk: Buffer) => logPrefixed('log', chunk));
  proc.stderr?.on('data', (chunk: Buffer) => logPrefixed('warn', chunk));
  proc.on('error', (err) => {
    console.warn('[bgutil] process error:', err.message);
  });
  proc.on('exit', (code, signal) => {
    if (child === proc) child = null;
    readyUntil = 0;
    if (shuttingDown) return;

    console.warn(`[bgutil] exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
    if (restartCount >= MAX_RESTARTS) {
      console.warn(`[bgutil] max restarts (${MAX_RESTARTS}) reached; stopping auto-restart`);
      return;
    }
    restartCount++;
    const delayMs = Math.min(1000 * 2 ** (restartCount - 1), 15_000);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      spawnPotChild();
    }, delayMs);
    restartTimer.unref();
  });
}

export function startPotProvider(): void {
  if (started || shuttingDown) return;
  if (!POT_SERVER_PATH || !existsSync(POT_SERVER_PATH)) return;
  started = true;
  spawnPotChild();
}

export function stopPotProvider(): void {
  shuttingDown = true;
  readyUntil = 0;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  const proc = child;
  child = null;
  if (!proc) return;
  try {
    proc.kill('SIGTERM');
  } catch {
    // ignore already-exited child
  }
}

async function pingPotProvider(timeoutMs: number): Promise<boolean> {
  try {
    const res = await fetch(`${POT_BASE_URL}/ping`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    readyUntil = Date.now() + READY_CACHE_MS;
    restartCount = 0;
    return true;
  } catch {
    return false;
  }
}

export async function isPotProviderReady(): Promise<boolean> {
  if (!isPotProviderConfigured()) return false;
  if (Date.now() < readyUntil) return true;
  return pingPotProvider(1500);
}

export async function waitForPotProviderReady(maxWaitMs = 8_000): Promise<boolean> {
  if (!isPotProviderConfigured()) return false;
  if (await isPotProviderReady()) return true;

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    if (await pingPotProvider(1000)) return true;
  }
  return false;
}
