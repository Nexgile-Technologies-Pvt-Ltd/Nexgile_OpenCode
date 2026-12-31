/**
 * What a push changes in a wiki (docs/cloud/repository-wiki.md): only the pages whose lines read otherwise now are written again.
 *
 * Lines that moved are put to their new place without a model. A part that a person wrote stays as it is: when the code beside it
 * changed it is offered for a look. A new file belongs to the page that is written from its folder; the files that no page has
 * anything near are given back, so that a new part of the repository gets a page of its own.
 *
 * Pure but for `read`, which gives a file as it is now.
 */
import { isTestPath, isWorthDocumenting } from '@nexgile/shared/codebase-index/worth-documenting'
import type { WikiPageKind } from '@nexgile/platform-client'
import type { RepoFile } from './choose.ts'
import { isSameRange, placeOf, printOf, type KeptLines, type LineRange } from './lines.ts'
import { pageOfNewFile } from './plan.ts'

export interface KeptSection {
  id: string
  heading: string
  /** The lines behind its sentences. `at`: they read otherwise since a push that somebody was asked about already. */
  lines: ReadonlyArray<KeptLines & { at?: string }>
  isByHand: boolean
  /** The lines of what the agent would write in place of a person's part. */
  offer?: readonly KeptLines[] | null
}

export interface KeptPage {
  id: string
  slug: string
  kind: WikiPageKind
  files: readonly string[]
  sections: readonly KeptSection[]
}

export interface SectionChange {
  id: string
  /** Its lines as they are now, those that did not change: at the same place or at a new one. */
  lines: KeptLines[]
  moved: Array<{ from: LineRange; to: LineRange }>
  /** The lines that read otherwise since this push, or are gone. */
  changed: LineRange[]
  /** These, and the ones of earlier pushes that nobody has looked at. */
  stale: LineRange[]
  /** What is offered in place of the part, where its lines are now; null when they read otherwise, too. */
  offer: { lines: KeptLines[]; moved: Array<{ from: LineRange; to: LineRange }> } | null
}

export interface PageChange {
  page: KeptPage
  sections: SectionChange[]
  /** The parts that the agent writes again: its own ones, and those of a person for which it makes an offer. */
  again: string[]
  /** Of them the ones that a person wrote. */
  byHand: string[]
  newFiles: string[]
}

export interface Changes {
  pages: PageChange[]
  /** New files that no page has anything near. */
  unplaced: string[]
}

const rangeOf = ({ path, from, to }: LineRange): LineRange => ({ path, from, to })

/** As much of a blob's name as is kept of files that no page speaks of. */
export const shortSha = (sha: string): string => sha.slice(0, 10)

export async function changesOf(input: {
  pages: readonly KeptPage[]
  /** The files as they are now, and as they were when the pages were compared last: their paths with the first letters of their blobs (`shortSha`). */
  now: ReadonlyMap<string, RepoFile>
  before: ReadonlyMap<string, string>
  /** The lines of a file as it is now; null when it cannot be read as text. */
  read: (path: string) => Promise<readonly string[] | null>
}): Promise<Changes> {
  const { pages, now, before, read } = input
  // a file that has another name now and the same text is the same file
  const bySha = new Map<string, string[]>()
  for (const file of now.values()) if (file.sha !== '') bySha.set(file.sha, [...(bySha.get(file.sha) ?? []), file.path])
  const renamed = (path: string, blob: string): string | null => {
    const same = (bySha.get(blob) ?? []).filter((other) => !before.has(other))
    return same.length === 1 ? same[0]! : (same.find((other) => other.slice(other.lastIndexOf('/')) === path.slice(path.lastIndexOf('/'))) ?? null)
  }
  const files = new Map<string, readonly string[] | null>()
  const linesOf = async (path: string) => {
    if (!files.has(path)) files.set(path, await read(path))
    return files.get(path) ?? null
  }
  const nowOf = async (kept: KeptLines): Promise<KeptLines | null> => {
    const file = now.get(kept.path)
    if (file && file.sha !== '' && file.sha === kept.blob) return kept
    if (!file) {
      const path = renamed(kept.path, kept.blob)
      return path === null ? null : { ...kept, path }
    }
    const lines = await linesOf(kept.path)
    if (!lines) return null
    const place = placeOf(kept, lines)
    return place && { path: kept.path, ...place, blob: file.sha, print: printOf(lines, place) }
  }

  const out: PageChange[] = []
  for (const page of pages) {
    const sections: SectionChange[] = []
    const isChanged = new Set<string>()
    for (const section of page.sections) {
      const change: SectionChange = { id: section.id, lines: [], moved: [], changed: [], stale: [], offer: null }
      for (const { at: since, ...kept } of section.lines) {
        const at = await nowOf(kept)
        if (at) {
          change.lines.push(at)
          if (!isSameRange(kept, at)) change.moved.push({ from: rangeOf(kept), to: rangeOf(at) })
          continue
        }
        change.stale.push(rangeOf(kept))
        if (since === undefined) change.changed.push(rangeOf(kept))
      }
      let isOfferOld = false
      if (section.offer) {
        const lines = await Promise.all(section.offer.map(nowOf))
        isOfferOld = lines.includes(null)
        if (!isOfferOld) change.offer = { lines: lines as KeptLines[], moved: section.offer.flatMap((kept, i) => (isSameRange(kept, lines[i]!) ? [] : [{ from: rangeOf(kept), to: rangeOf(lines[i]!) }])) }
      }
      if (change.changed.length > 0 || isOfferOld) isChanged.add(section.id)
      sections.push(change)
    }
    // a part of a person without any lines stands beside all the code of its page
    if (isChanged.size > 0) for (const section of page.sections) if (section.isByHand && section.lines.length === 0) isChanged.add(section.id)
    out.push({ page, sections, again: [...isChanged], byHand: page.sections.filter((section) => section.isByHand && isChanged.has(section.id)).map((section) => section.id), newFiles: [] })
  }

  const gone = new Set([...before].filter(([path]) => !now.has(path)).map(([, sha]) => sha))
  const unplaced: string[] = []
  for (const file of now.values()) {
    if (before.has(file.path) || isTestPath(file.path) || !isWorthDocumenting(file.path)) continue
    // it has another name now, and is not new
    if (gone.has(shortSha(file.sha))) continue
    const page = pageOfNewFile(file.path, pages)
    if (page) out.find((change) => change.page === page)!.newFiles.push(file.path)
    else unplaced.push(file.path)
  }
  return { pages: out, unplaced }
}

export const isToWrite = (change: PageChange): boolean => change.again.length > 0 || change.newFiles.length > 0
