/**
 * What was taken over, and from what (CLI-9): `setup-import.json` in the app's config folder. With it a second look offers only what changed, a copy that a
 * person has changed since is left alone, and one that they deleted does not come back by itself.
 *
 * It is written before the files (`pending`) and after them, so a program that is killed in between finds out at the next look which of them it had written.
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { join } from 'node:path';
import { atomicWriteFileSync } from '../utils/files.ts';
import type { SetupScope, SetupSecret } from './types.ts';

export interface TakenItem {
  /** Fingerprint of what we wrote for the file as it was there */
  wrote: string;
  /** Our file, or the file and the entry in it */
  target: string;
  at: string;
}

export interface TakenSource {
  name: string;
  scope: SetupScope;
  /** The `mcp.json` it stands in */
  file: string;
  secrets: SetupSecret[];
}

export interface SetupRecord {
  items: Record<string, TakenItem>;
  pending: Record<string, TakenItem>;
  /** By the number under which the credential store has their keys */
  sources: Record<string, TakenSource>;
}

export const SETUP_RECORD_FILE = 'setup-import.json';
const empty = (): SetupRecord => ({ items: {}, pending: {}, sources: {} });

export function readSetupRecord(configDir: string): SetupRecord {
  try {
    const raw = JSON.parse(readFileSync(join(configDir, SETUP_RECORD_FILE), 'utf-8')) as Partial<SetupRecord>;
    const part = <T>(value: Record<string, T> | undefined): Record<string, T> => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
    return { items: part(raw.items), pending: part(raw.pending), sources: part(raw.sources) };
  } catch { return empty(); }
}

export function writeSetupRecord(configDir: string, record: SetupRecord): void {
  mkdirSync(configDir, { recursive: true });
  atomicWriteFileSync(join(configDir, SETUP_RECORD_FILE), `${JSON.stringify({ version: 1, ...record }, null, 2)}\n`);
}

const inTurn = new Map<string, Promise<unknown>>();

/** The program that holds a lock was killed, or it is this one from before a restart: here everybody waits for `inTurn` */
function isLeftBehind(lock: string): boolean {
  try {
    const pid = Number(readFileSync(lock, 'utf-8'));
    if (!Number.isInteger(pid) || pid <= 0) return Date.now() - statSync(lock).mtimeMs > 2_000;
    if (pid === process.pid) return true;
    try { process.kill(pid, 0); return false; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'EPERM'; }
  } catch { return false; }
}

/** One at a time: in this program, and beside another one of the same computer (the desktop app and the terminal) */
export async function withSetupLock<T>(configDir: string, work: () => Promise<T> | T): Promise<T> {
  const before = inTurn.get(configDir) ?? Promise.resolve();
  const run = before.catch(() => undefined).then(async () => {
    const lock = join(configDir, 'setup-import.lock');
    mkdirSync(configDir, { recursive: true });
    const end = Date.now() + 20_000;
    for (;;) {
      try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (isLeftBehind(lock)) { rmSync(lock, { force: true }); continue; }
        if (Date.now() > end) throw new Error('Another window is taking over a setup. Try again in a minute.');
        await new Promise(resolve => setTimeout(resolve, 60));
      }
    }
    try { return await work(); } finally { rmSync(lock, { force: true }); }
  });
  inTurn.set(configDir, run);
  try { return await run; } finally { if (inTurn.get(configDir) === run) inTurn.delete(configDir); }
}
