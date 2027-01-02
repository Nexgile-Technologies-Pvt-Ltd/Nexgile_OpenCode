/**
 * What a document of Knowledge that is another one now means for the entries of the company map that rest on it (DRF-3, docs/cloud/company-map-drafts.md#when-a-document-changes). Without a database:
 * the entries, what is known of the last look and how the document is now go in, and what was found comes out. The rules by the clock, and what an answer of a person means, are those of a source
 * that changed (`../../watch/judge.ts`): an entry stays in use while somebody is asked about it, because a sentence that is worded anew says seldom something else.
 */
import { textDigest } from '@nexgile/agent-ontology/entry'
import type { SourceChange } from '@nexgile/agent-ontology/evidence'
import { sentencesOf } from '@nexgile/agent-ontology/papers'
import { decide } from '@nexgile/agent-ontology/watch'
import type { CompanyMapPaperChange } from '@nexgile/platform-client'
import type { Followed } from '../../../specs/source-changes/passages.ts'
import type { TextRow } from '../../store.ts'
import { ASK_FOR_MS, type Judged, withDecision, type WatchedText } from '../../watch/judge.ts'
import type { StillRight, Watched } from '../../watch/store.ts'

export type PaperChangeCode = CompanyMapPaperChange['code']
/** The place of a change that is about the document and not about a sentence of it. */
export const WHOLE = 'document'

/** What the looks call a file among the sources of an entry. No key of a source has a space in it. */
const PAPER = 'paper '
export const paperSource = (fileId: string): string => `${PAPER}${fileId}`
export const isPaperSource = (source: string): boolean => source.startsWith(PAPER)
export const fileOfSource = (source: string): string => source.slice(PAPER.length)

/** For everybody who sees the entry, so neither a word nor the name of the document is in it: not everybody may open it. */
const FACTS: Readonly<Record<PaperChangeCode, string>> = {
  words: 'A sentence on which this entry rests says something else in its document now.',
  around: 'The words around a sentence on which this entry rests are others in its document now.',
  gone: 'A sentence on which this entry rests is not in its document any more.',
  deleted: 'The document on which this entry rests was deleted.',
  replaced: 'Another document counts instead of the one on which this entry rests.',
  ended: 'The document on which this entry rests does not count any more.',
}
/** How much of a paragraph is kept to show what stands there now. */
const MOST_SIGNS = 600

/** A change as the looks keep it. What a table and a type are for a source is nothing here. `is`: what stands there now. */
export const paperChange = (code: PaperChangeCode, place: string, is: string | null = null): SourceChange => ({
  effect: 'maybe', code: code as SourceChange['code'], place, text: FACTS[code], fact: FACTS[code], table: { schema: '', name: '' }, column: null, was: null, is, fits: [], isLikely: false,
})
export const codeOf = ({ code }: Pick<SourceChange, 'code'>): PaperChangeCode => code as PaperChangeCode
/** What names a sentence in what is kept of a look: an entry that loses the sentence leaves no word of it there. */
export const placeOfSentence = (sentence: string): Promise<string> => textDigest(sentence)

/** What became of one sentence. Null: it stands there as it did. */
export async function changeOf(sentence: string, followed: Followed): Promise<SourceChange | null> {
  if (followed.state === 'same') return null
  const place = await placeOfSentence(sentence)
  if (followed.state === 'gone') return paperChange('gone', place)
  const isSame = followed.quote === sentence
  const now = (isSame ? followed.now.passage : followed.quote).replace(/\s+/g, ' ').trim()
  return paperChange(isSame ? 'around' : 'words', place, now.length > MOST_SIGNS ? `${now.slice(0, MOST_SIGNS - 1).toWellFormed()}…` : now)
}

/** How a document stands at a look. */
export interface PaperNow {
  /** Names it, for the next look: `version 3`, `deleted`. */
  stands: string
  /** The version of the text that was read. Null: there is none. */
  version: number | null
  /** It counts no more, whatever stands in it. */
  isOver: Extract<PaperChangeCode, 'deleted' | 'replaced' | 'ended'> | null
}

const VERSION = 'version '
/** From which version on the entry was right last. */
export const versionOf = (row: Pick<Watched, 'tables'> | null): number | null => (row?.tables[0]?.startsWith(VERSION) ? Number(row.tables[0].slice(VERSION.length)) : null)
/** What an entry is right with that was held against this version of the text. */
export const rightWith = (version: number | null): string[] => (version === null ? [] : [`${VERSION}${version}`])
/** What the entries call this file. */
export const refsOf = ({ documents }: Pick<TextRow, 'documents'>, fileId: string): Set<string> => new Set(Object.entries(documents ?? {}).flatMap(([ref, file]) => (file === fileId ? [ref] : [])))
export const sentencesFrom = (text: Pick<TextRow, 'content' | 'documents'>, fileId: string): string[] => { const refs = refsOf(text, fileId); return [...new Set(sentencesOf(text.content, (ref) => refs.has(ref)))] }

export interface PaperLook {
  fileId: string
  now: PaperNow
  /** Nobody has held the entries against this document before, so nobody knows whether its sentences were ever there word by word: how it is now is taken as right. */
  isFirst: boolean
  at: Date
  /** What became of the sentences of this entry. */
  changesOf(text: WatchedText): readonly SourceChange[]
}

const isSaid = (said: readonly StillRight[], { place, is }: SourceChange): boolean => said.some((one) => one.place === place && one.is === is)

/** One entry. Null: somebody stopped it by hand, or another source did, and that is no matter of this document. */
export function judgePaper(text: WatchedText, row: Watched | null, { fileId, now, isFirst, at, changesOf }: PaperLook): Judged | null {
  const isStopped = text.state === 'outdated'
  if (isStopped && (text.isStoppedByHand || !row?.finding)) return null
  const all = now.isOver ? [paperChange(now.isOver, WHOLE)] : changesOf(text)
  // somebody approved it after the change was seen: then it is right as it is
  const isKnown = row?.finding != null && !isStopped && text.approvedAt > row.finding.foundAt
  const said: readonly StillRight[] = isKnown || (isFirst && row === null) ? all : row?.right ?? []
  const right = all.filter((one) => isSaid(said, one)).map(({ place, is }) => ({ place, is }))
  const changes = all.filter((one) => !isSaid(said, one))
  const earlier = row?.finding && !isKnown ? { ...row.finding, state: row.finding.state === 'back' ? ('stopped' as const) : row.finding.state, digest: row.digest } : null
  const decision = decide(changes, earlier, { at, digest: text.digest, askForMs: ASK_FOR_MS })
  const base = { key: text.key, source: paperSource(fileId), text, content: text.content, digest: text.digest, needs: [], right, same: [], names: [], found: [], told: row?.told ?? null, shares: null }
  return withDecision(base, row, { decision, changes, earlier, isStopped, lookedAt: at, rightAt: at, tables: now.version === null ? row?.tables ?? [] : rightWith(now.version) })
}
