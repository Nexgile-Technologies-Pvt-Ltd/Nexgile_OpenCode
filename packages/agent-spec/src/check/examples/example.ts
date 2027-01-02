/**
 * A package with one mistake: a good package of `fixtures/v1`, and what somebody changed in it. The tests of the check, the page
 * docs/agents/checks.md and the measurement with a model (`packages/agent-runtime/src/package-repair`) use the same ones.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { PackageFiles } from '../../files/index.ts'

export type Change =
  /** `from` stands once in the file. */
  | { file: string; from: string; to: string }
  /** The same in a part of a file of Word, Excel or PowerPoint, such as `word/document.xml`. */
  | { file: string; part: string; from: string; to: string }
  /** A new file, or a file with other content. */
  | { file: string; text: string }
  /** A new file that is like another one, apart from some places. */
  | { file: string; like: string; swaps: ReadonlyArray<readonly [from: string, to: string]> }

export interface Example {
  /** The one finding that the check gives. */
  code: string
  /** What somebody did, as a short name. */
  name: string
  base: 'customer-papers' | 'refund' | 'lamp-help' | 'turnover' | 'claims' | 'client-by-name' | 'closed-tickets' | 'salaries' | 'one-customer' | 'complaints' | 'credit' | 'deliveries' | 'parcels' | 'helpdesk' | 'letters' | 'offer' | 'price-check' | 'customs-news' | 'service-answers' | 'orders' | 'sales' | 'figures' | 'targets' | 'supplier-claims' | 'knowledge' | 'credit-check' | 'new-offer' | 'servers' | 'tasks' | 'freight' | 'parts-offer' | 'product-pages' | 'supplier-portal' | 'data-delivery' | 'small-repair' | 'many-repositories' | 'signed-contract' | 'opening-hours' | 'contract-changes' | 'countries' | 'delays' | 'lending' | 'waiting-orders'
  /** The first change shows the mistake. The others make sure that it is the only one. */
  changes: readonly [Change, ...Change[]]
  /** What repairs it, for the page. Without this, the page shows the good package. */
  repair?: readonly [Change, ...Change[]]
  /** Where the finding stands. */
  at: { file: string; path?: string }
}

export const swap = (file: string, from: string, to: string): Change => ({ file, from, to })
export const inOffice = (file: string, part: string, from: string, to: string): Change => ({ file, part, from, to })
export const write = (file: string, text: string): Change => ({ file, text })
export const copy = (like: string, file: string, ...swaps: Array<readonly [from: string, to: string]>): Change => ({ file, like, swaps })

function once(text: string, from: string, to: string, where: string): string {
  const parts = text.split(from)
  if (parts.length !== 2) throw new Error(`${where}: ${JSON.stringify(from)} stands there ${parts.length - 1} times, not once.`)
  return parts.join(to)
}

/** The files of the broken package, or of the repaired one. */
export function filesWith(base: PackageFiles, { code, name }: Pick<Example, 'code' | 'name'>, changes: readonly Change[]): Map<string, Uint8Array> {
  const files = new Map(base)
  const read = (file: string) => {
    const bytes = files.get(file)
    if (!bytes) throw new Error(`${code} ${name}: there is no file ${file}.`)
    return new TextDecoder().decode(bytes)
  }
  for (const change of changes) {
    const where = `${code} ${name}, ${change.file}`
    if ('part' in change) {
      const parts = unzipSync(files.get(change.file)!)
      files.set(change.file, zipSync({ ...parts, [change.part]: strToU8(once(strFromU8(parts[change.part]!), change.from, change.to, where)) }, { mtime: new Date(1980, 0, 1) }))
      continue
    }
    const text = 'text' in change ? change.text : 'like' in change ? change.swaps.reduce((copied, [from, to]) => once(copied, from, to, where), read(change.like)) : once(read(change.file), change.from, change.to, where)
    files.set(change.file, new TextEncoder().encode(text))
  }
  return files
}
