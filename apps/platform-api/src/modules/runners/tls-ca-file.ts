/**
 * RUNNER_TLS_CA_FILE as platform-api's clients of runners read it: PLT-15's `callRunner` (call-runner.ts) and the
 * gateway's upstream (gateway/upstream.ts). The file is read when first needed and again whenever it changes (its
 * device, inode, size or modification time, as `RunnerCaIssuer` in providers/runner-ca.ts watches the CA files), so a
 * rotated CA needs no restart: `RunnerCaIssuer` signs new runners' certificates with the new key as soon as it sees
 * the change, and these clients trust them from their next connection on. During a rotation the file holds the new
 * and the old certificate, so runners whose certificates either CA signed are trusted; once the old certificate leaves
 * the file, its runners are not (on their next connection). A file that cannot be read throws `unreadable()`, each
 * time: nothing is trusted that the file does not hold now.
 */
import { readFileSync, statSync } from 'node:fs'

/** A reader of the CA file's text (null when `file` is null: the system's authorities). */
export function caFileReader(file: string | null, unreadable: () => Error): () => string | null {
  if (!file) return () => null
  let stamp = ''
  let text = ''
  return () => {
    let next: string
    try {
      const s = statSync(file)
      next = `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}`
    } catch {
      throw unreadable()
    }
    if (next === stamp) return text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      stamp = ''
      throw unreadable()
    }
    stamp = next
    return text
  }
}
