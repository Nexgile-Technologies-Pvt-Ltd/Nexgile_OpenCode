/**
 * The released versions of the button, for what serves them (apps/web/build/feedback-button.ts) and for the page that
 * writes the two lines (BTN-3). Each version has its files and their hashes, and stays for ever.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Release {
  version: string
  /** The integrity hash of each file. The first one's stands in the customer's page, and the first file knows the others'. */
  files: Record<string, string>
  /** Of the sources it was built from: they do not change without a new version. */
  source: string
}

/** The first file, which a page names. */
export const buttonFile = (version: string): string => `feedback-${version}.js`

export const integrityOf = (file: Uint8Array): string => `sha384-${createHash('sha384').update(file).digest('base64')}`

/** Over the names and texts of the files in `src/` that end up in a page. */
export function sourceHash(root: string): string {
  const hash = createHash('sha256')
  for (const name of readdirSync(join(root, 'src')).filter((file) => file.endsWith('.ts') && file !== 'release.ts').sort()) {
    hash.update(`${name}\n${readFileSync(join(root, 'src', name), 'utf8').replaceAll('\r\n', '\n')}\n`)
  }
  return hash.digest('hex')
}
