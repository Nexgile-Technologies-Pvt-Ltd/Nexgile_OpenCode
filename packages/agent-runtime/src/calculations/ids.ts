import { createHash } from 'node:crypto'

/** The same number each time for the same thing: a program whose answer was lost runs again, and nothing of it is kept twice. */
export function idFrom(kind: 'file' | 'obs', of: readonly string[]): string {
  const digest = createHash('sha256').update(JSON.stringify(of)).digest('hex')
  return `${kind}-${[digest.slice(0, 8), digest.slice(8, 12), digest.slice(12, 16), digest.slice(16, 20), digest.slice(20, 32)].join('-')}`
}
