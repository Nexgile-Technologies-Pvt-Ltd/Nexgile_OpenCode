/**
 * Record the SHA-256 of every corpus file in `src/__fixtures__/corpus/SHA256SUMS` (the format of
 * `sha256sum`, so `cd src/__fixtures__/corpus && sha256sum -c SHA256SUMS` checks it too). Run it
 * after adding or changing a corpus case on purpose:
 *
 *   bun run packages/spec-editor/scripts/corpus-checksums.ts
 */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const CORPUS_DIR = join(import.meta.dir, '..', 'src', '__fixtures__', 'corpus')
export const CHECKSUMS = join(CORPUS_DIR, 'SHA256SUMS')

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** `<folder>/<file>` of every corpus document, sorted. */
export function corpusPaths(): string[] {
  const out: string[] = []
  for (const folder of readdirSync(CORPUS_DIR).sort()) {
    if (!statSync(join(CORPUS_DIR, folder)).isDirectory()) continue
    for (const file of readdirSync(join(CORPUS_DIR, folder)).sort()) out.push(`${folder}/${file}`)
  }
  return out
}

/** The recorded checksums, by path. */
export function readChecksums(): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of readFileSync(CHECKSUMS, 'utf8').split('\n')) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line)
    if (match) map.set(match[2]!, match[1]!)
  }
  return map
}

if (import.meta.main) {
  const lines = corpusPaths().map((path) => `${sha256(readFileSync(join(CORPUS_DIR, path)))}  ${path}`)
  writeFileSync(CHECKSUMS, lines.join('\n') + '\n')
  console.log(`${lines.length} corpus files recorded in ${CHECKSUMS}`)
}
