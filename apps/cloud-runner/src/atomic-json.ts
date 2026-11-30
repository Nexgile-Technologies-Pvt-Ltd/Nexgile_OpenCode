/**
 * Writes a JSON file so a crash leaves either the old file or the new one, never half of one (RUN-08): a temporary
 * file next to it, `fsync`, then `rename` over it, mode 0600.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'

export function atomicWriteJson(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`
  const fd = openSync(tmp, 'w', 0o600)
  try {
    writeSync(fd, `${JSON.stringify(data, null, 2)}\n`)
    fsyncSync(fd)
  } catch (error) {
    closeSync(fd)
    try { unlinkSync(tmp) } catch { /* nothing to remove */ }
    throw error
  }
  closeSync(fd)
  renameSync(tmp, path)
}
