/**
 * An engine that starts can wait for a person: the system asks whether it may open its key store. The programs that wait for the engine
 * then say so, and wait longer. A file beside the engine's own says it, because nobody can talk to the engine yet.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineDir } from '@nexgile/server-core/bootstrap/engine-endpoint'

const askedFile = (configDir: string): string => join(engineDir(configDir), 'asks')

export const ASKING = 'Your system asks whether the saved keys may be read. Answer in its window.'

export async function whileAsking<T>(configDir: string, what: Promise<T>, afterMs = 1_000): Promise<T> {
  const file = askedFile(configDir)
  const timer = setTimeout(() => {
    mkdirSync(engineDir(configDir), { recursive: true, mode: 0o700 })
    writeFileSync(file, String(process.pid), { mode: 0o600 })
  }, afterMs)
  try {
    return await what
  } finally {
    clearTimeout(timer)
    rmSync(file, { force: true })
  }
}

export function isAsking(configDir: string): boolean {
  try {
    const pid = Number(readFileSync(askedFile(configDir), 'utf8'))
    // One that was killed leaves its file behind
    return Number.isSafeInteger(pid) && pid > 0 && process.kill(pid, 0)
  } catch {
    return false
  }
}
