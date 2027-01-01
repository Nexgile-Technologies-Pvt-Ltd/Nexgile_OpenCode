/**
 * Entries of the company map that rest on a document (DRF-3), in a project and back (CMP-5, docs/agents/from-company-map.md). The files of a project are for everybody who can open it, so a copy
 * names a document, and says its words, only when whoever takes it and everybody of the project may open it. Otherwise its file says that there is one, and not which. From that line the copy is
 * compared with what the map said without the document, so that leaving it out is a change of nobody.
 */
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import type { SharedEntry } from '@nexgile/agent-spec/library'
import type { Source } from '@nexgile/agent-spec/schema'
import { IN_WORDS, isFromFile, linesOf, NOT_OPEN, paperIn, papersIn, withLines, withoutPapers } from '../../company-map/papers/hide.ts'

const NONE: ReadonlySet<string> = new Set()
const placeIn = (line: unknown): unknown => (line as Source).place ?? null

/** The documents that the map names here, and that this file is without. */
export function leftOut(here: SharedEntry, text: EntryContent): ReadonlySet<string> {
  if (!linesOf(here as unknown as EntryContent).some(isFromFile)) return NONE
  const named = new Set(papersIn(here as unknown as EntryContent))
  return new Set(papersIn(text).filter((ref) => !named.has(ref)))
}

export interface ForProject {
  content: EntryContent
  /** A document is left out of it. */
  isWithout: boolean
  /** The project would lose something that it has: whoever may not read what stands there now must not take the older words away. */
  isLess: boolean
}
/** A text of the map for a file of a project, without these documents. `had`: what the map said when the project took it, as its file has it: what stands there already stays. */
export function forProject(text: EntryContent, closed: ReadonlySet<string>, had: EntryContent | null): ForProject {
  const cut = withoutPapers(text, closed)
  if (cut === text) return { content: text, isWithout: false, isLess: false }
  const [all, was] = [text, had ?? {}] as unknown as Array<Record<string, unknown>> as [Record<string, unknown>, Record<string, unknown>]
  const words: Record<string, unknown> = { ...cut }
  const hidden = IN_WORDS.filter((name) => all[name] !== undefined && words[name] === undefined)
  for (const name of hidden) if (was[name] === all[name]) words[name] = all[name]
  const before = had ? linesOf(had) : []
  const kept = linesOf(text).filter((line) => { const ref = paperIn(line); return ref === null || !closed.has(ref) || before.some((one) => paperIn(one) === ref && placeIn(one) === placeIn(line)) })
  const isWithout = kept.length < linesOf(text).length
  const stays = new Set(kept.flatMap((line) => paperIn(line) ?? []))
  return {
    content: withLines(words as unknown as EntryContent, isWithout ? [...kept, NOT_OPEN] : kept), isWithout: isWithout || hidden.some((name) => words[name] === undefined),
    isLess: hidden.some((name) => was[name] !== undefined && was[name] !== all[name]) || (had !== null && papersIn(had).some((ref) => closed.has(ref) && papersIn(text).includes(ref) && !stays.has(ref))),
  }
}
