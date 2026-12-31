import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import type { PackageFiles } from '../../files/index.ts'
import { fixtureRoot } from '../../schema/__tests__/fixtures.ts'
import { pathText } from '../../schema/index.ts'
import { EXAMPLE_APPS, filesWith, type Change, type Example } from '../examples/index.ts'
import { checkPackage, type Finding } from '../index.ts'

const read = new Map<string, PackageFiles>()
/** The files of a good package. */
export function good(name: Example['base'] | 'smallest' | 'everything' | 'incoming-letters' | 'judges' | 'judged-desk' | 'severe-desk' | 'bills' | 'talks' | 'notes' | 'orders' | 'bulk-order' | 'parcels' | 'region' | 'claims' | 'open-invoices'): PackageFiles {
  let files = read.get(name)
  if (!files) read.set(name, (files = filesOf(join(fixtureRoot, name))))
  return files
}

/** `WRITE_WITHOUT_LIMIT ontology/actions/book-refund.yaml limit` */
export const short = ({ code, file, path }: Finding) => [code, file, ...(path.length > 0 ? [pathText(path)] : [])].join(' ')

export const changed = (base: Example['base'], ...changes: readonly Change[]) => filesWith(good(base), { code: 'a package', name: 'of a test' }, changes)
export const found = (base: Example['base'], ...changes: readonly Change[]) => checkPackage(changed(base, ...changes), { cedar, apps: EXAMPLE_APPS }).findings
/** What is found in a good package after these changes. */
export const codes = (base: Example['base'], ...changes: readonly Change[]) => found(base, ...changes).map(short)

export const bytes = (text: string) => new TextEncoder().encode(text)
export const text = (value: Uint8Array | undefined) => new TextDecoder().decode(value)
