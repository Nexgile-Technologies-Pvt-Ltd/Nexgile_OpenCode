/**
 * TRC-6: the text of a knowledge file part by part, as agents read it, and the place of a passage in it
 * (`specs.knowledge.text`).
 *
 * A part is a search chunk without what it repeats of the one before. The last version that was read has its chunks in
 * `knowledge_chunks`; an earlier one has them in `knowledge_version_texts` (TRC-2). Of a long file only the headings are
 * read, the parts that are asked for, and those that may hold the words of the passage: the ones with most of its numbers and longest words.
 */
import type { OrgTx } from '@nexgile/db'
import {
  KNOWLEDGE_CONTENTS_MAX,
  KNOWLEDGE_LEFT_OUT_CHARS,
  KNOWLEDGE_TEXT_PARTS,
  KNOWLEDGE_TEXT_PARTS_BEFORE,
  type KnowledgeLeftOut,
  type KnowledgeText,
  type KnowledgeTextPassage,
  type KnowledgeTextQuery,
} from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { chaptersOf, outlineOf, quoteIndex } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { ownPiece, unbreakTags } from '../chunker.ts'
import { chapterKey, chapterWords } from '../outline/chapters.ts'
import { underSection } from '../text.ts'
import { passageOf, type StoredPassage } from './store.ts'

/** The words of a quote that are looked for, and the parts in which most of them stand that are looked through. */
const WORDS = 12
const CANDIDATES = 200
/** A run of letters longer than this is cut: writing without spaces, or a word that a line end may part. */
const LONGEST_WORD = 14
const WORD_PIECE = 6

interface Part {
  ordinal: number
  headingPath: string[]
  page: number | null
}

/** The parts of one version, with their texts read on demand. */
export interface VersionText {
  version: number
  /** False for an earlier version, whose text is only kept. */
  isLast: boolean
  parts: Part[]
  /** The stored texts of parts by their ordinals. */
  textsOf(ordinals: readonly number[]): Promise<Map<number, string>>
  /** SRC-16: the words that are left out of parts, by the parts' ordinals. */
  leftOutOf(ordinals: readonly number[]): Promise<Map<number, KnowledgeLeftOut[]>>
  /** The ordinals of the parts that hold most of the words, in the text's order. */
  withWords(words: readonly string[]): Promise<number[]>
}

const ints = (values: readonly number[]) => `{${values.join()}}`
const list = (values: readonly string[]) => ({ list: values })

function lastRead(tx: OrgTx, fileId: string, version: number, parts: Part[]): VersionText {
  return {
    version,
    isLast: true,
    parts,
    async textsOf(ordinals) {
      const rows = await tx.named('knowledge.passages.texts')<{ ordinal: number; text: string }>`
        select ordinal, text from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} and ordinal = any(${ints(ordinals)}::int[])`
      return new Map(rows.map((r) => [r.ordinal, r.text]))
    },
    async leftOutOf(ordinals) {
      const rows = await tx.named('knowledge.passages.left_out')<{ ordinal: number; leftOut: KnowledgeLeftOut[] }>`
        select ordinal, left_out as "leftOut" from knowledge_chunks
        where org_id = ${tx.orgId} and file_id = ${fileId} and left_out is not null and ordinal = any(${ints(ordinals)}::int[])`
      return new Map(rows.map((r) => [r.ordinal, r.leftOut]))
    },
    async withWords(words) {
      const rows = await tx.named('knowledge.passages.words')<{ ordinal: number }>`
        select c.ordinal from knowledge_chunks c
        cross join lateral (select count(*) as hits from jsonb_array_elements_text(${list(words)}::jsonb -> 'list') w where strpos(c.text, w) > 0) h
        where c.org_id = ${tx.orgId} and c.file_id = ${fileId} and h.hits > 0 order by h.hits desc, c.ordinal limit ${CANDIDATES}`
      return rows.map((r) => r.ordinal).sort((a, b) => a - b)
    },
  }
}

function earlier(tx: OrgTx, fileId: string, version: number, parts: Part[]): VersionText {
  return {
    version,
    isLast: false,
    parts,
    async textsOf(ordinals) {
      const rows = await tx.named('knowledge.passages.earlier_texts')<{ ordinal: number; text: string }>`
        select (p.at - 1)::int as ordinal, p.passage ->> 't' as text from knowledge_version_texts t, jsonb_array_elements(t.passages) with ordinality p(passage, at)
        where t.org_id = ${tx.orgId} and t.file_id = ${fileId} and t.version = ${version} and p.at - 1 = any(${ints(ordinals)}::int[])`
      return new Map(rows.map((r) => [r.ordinal, r.text]))
    },
    async leftOutOf(ordinals) {
      const rows = await tx.named('knowledge.passages.earlier_left_out')<{ ordinal: number; leftOut: KnowledgeLeftOut[] }>`
        select (p.at - 1)::int as ordinal, p.passage -> 'l' as "leftOut" from knowledge_version_texts t, jsonb_array_elements(t.passages) with ordinality p(passage, at)
        where t.org_id = ${tx.orgId} and t.file_id = ${fileId} and t.version = ${version} and p.passage ? 'l' and p.at - 1 = any(${ints(ordinals)}::int[])`
      return new Map(rows.map((r) => [r.ordinal, r.leftOut]))
    },
    async withWords(words) {
      const rows = await tx.named('knowledge.passages.earlier_words')<{ ordinal: number }>`
        select (p.at - 1)::int as ordinal from knowledge_version_texts t, jsonb_array_elements(t.passages) with ordinality p(passage, at)
        cross join lateral (select count(*) as hits from jsonb_array_elements_text(${list(words)}::jsonb -> 'list') w where strpos(p.passage ->> 't', w) > 0) h
        where t.org_id = ${tx.orgId} and t.file_id = ${fileId} and t.version = ${version} and h.hits > 0 order by h.hits desc, p.at limit ${CANDIDATES}`
      return rows.map((r) => r.ordinal).sort((a, b) => a - b)
    },
  }
}

/** The text of `wanted`, or of the last version that was read when it is not kept; null without any text. */
export async function versionText(tx: OrgTx, fileId: string, wanted: number | undefined): Promise<VersionText | null> {
  const [last] = await tx.named('knowledge.passages.version')<{ version: number }>`select version from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} limit 1`
  if (wanted !== undefined && wanted !== last?.version) {
    const kept = await tx.named('knowledge.passages.earlier_parts')<Part>`
      select (p.at - 1)::int as ordinal, array(select jsonb_array_elements_text(p.passage -> 'h')) as "headingPath", (p.passage ->> 'p')::int as page
      from knowledge_version_texts t, jsonb_array_elements(t.passages) with ordinality p(passage, at)
      where t.org_id = ${tx.orgId} and t.file_id = ${fileId} and t.version = ${wanted} order by p.at`
    if (kept.length > 0) return earlier(tx, fileId, wanted, [...kept])
  }
  if (!last) return null
  const parts = await tx.named('knowledge.passages.parts')<Part>`
    select ordinal, heading_path as "headingPath", page from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} order by ordinal`
  return lastRead(tx, fileId, last.version, [...parts])
}

const samePath = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((heading, i) => heading === b[i])

/** The headings that are new before a part. */
function headingsBefore(parts: readonly Part[], i: number): Array<{ depth: number; text: string }> {
  const [here, before] = [parts[i]!.headingPath, parts[i - 1]?.headingPath ?? []]
  let common = 0
  while (common < here.length && common < before.length && here[common] === before[common]) common++
  return here.slice(common).map((text, k) => ({ depth: common + k + 1, text: redactSecretsInText(text) }))
}

export interface OwnText {
  /** As it is shown: a part that goes on with a table begins with the table's heading row. */
  text: string
  /** Characters of that heading row. */
  repeated: number
}

/** The texts of parts `from` to `to` (left out), secrets redacted. */
export async function ownTexts(text: VersionText, from: number, to: number): Promise<OwnText[]> {
  const first = Math.max(0, from - 1)
  const stored = await text.textsOf(text.parts.slice(first, to).map((p) => p.ordinal))
  const read = (i: number) => unbreakTags(stored.get(text.parts[i]!.ordinal) ?? '')
  return Array.from({ length: Math.max(0, to - from) }, (_, k) => {
    const i = from + k
    const before = i > 0 && samePath(text.parts[i]!.headingPath, text.parts[i - 1]!.headingPath) ? read(i - 1) : null
    const own = ownPiece(before, read(i))
    const heading = redactSecretsInText(own.tableHeading)
    return { text: heading + redactSecretsInText(own.text), repeated: heading.length }
  })
}

/** The words of a quote by which its parts are found: numbers first, which tell alike sentences apart, then the longest. */
export function wordsToFind(quote: string): string[] {
  const runs = quote.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  const words = runs.flatMap((run) => (run.length <= LONGEST_WORD ? [run] : Array.from({ length: Math.floor(run.length / WORD_PIECE) }, (_, i) => run.slice(i * WORD_PIECE, (i + 1) * WORD_PIECE))))
  const weight = (word: string) => word.length + (/\p{N}/u.test(word) ? 100 : 0)
  return [...new Set(words)].sort((a, b) => weight(b) - weight(a)).slice(0, WORDS)
}

export interface Found {
  start: { part: number; at: number }
  end: { part: number; at: number }
}

/** Where the quote stands in the text, under `section` before anywhere else. */
export async function placeOf(text: VersionText, quote: string, section: string): Promise<Found | null> {
  const byOrdinal = new Map(text.parts.map((p, i) => [p.ordinal, i]))
  const near = new Set((await text.withWords(wordsToFind(quote))).flatMap((ordinal) => [-1, 0, 1].map((step) => byOrdinal.get(ordinal)! + step)))
  const runs: Array<{ from: number; to: number }> = []
  for (const part of [...near].filter((i) => i >= 0 && i < text.parts.length).sort((a, b) => a - b)) {
    const last = runs.at(-1)
    if (last?.to === part) last.to++
    else runs.push({ from: part, to: part + 1 })
  }
  let first: Found | null = null
  for (const run of runs) {
    const own = await ownTexts(text, run.from, run.to)
    const place = quoteIndex(own.map((o, k) => ({ headingPath: text.parts[run.from + k]!.headingPath, text: o.text.slice(o.repeated) }))).place(quote, section || null)
    if (typeof place === 'string') continue
    const at = (p: { passage: number; at: number }) => ({ part: run.from + p.passage, at: p.at + own[p.passage]!.repeated })
    const found = { start: at(place.start), end: at(place.end) }
    if (!section || underSection(text.parts[found.start.part]!.headingPath, section)) return found
    first ??= found
  }
  return first
}

/** The first part under the headings, or under the last of them; -1 when the text has neither. */
export function partUnder(parts: readonly Part[], headingPath: readonly string[]): number {
  const exact = parts.findIndex((p) => headingPath.every((heading, i) => p.headingPath[i] === heading))
  return exact !== -1 ? exact : parts.findIndex((p) => underSection(p.headingPath, headingPath.at(-1)!))
}

/** Where the passage stands in this version's text. */
async function passageIn(text: VersionText | null, stored: StoredPassage | null): Promise<KnowledgeTextPassage> {
  const none = { quote: null, headingPath: [], page: null, pageTo: null, start: null, end: null }
  if (!stored) return { state: 'not_kept', ...none }
  const known = { quote: stored.quote && redactSecretsInText(stored.quote), headingPath: stored.headingPath.map(redactSecretsInText) }
  if (!text) return { ...none, state: 'changed', ...known }
  const at = ({ start, end }: Found) => ({ start, end, page: text.parts[start.part]!.page, pageTo: (text.parts[end.part + 1] ?? text.parts[end.part]!).page })
  if (stored.quote === null) {
    const part = partUnder(text.parts, stored.headingPath)
    return part === -1 ? { ...none, state: 'changed', ...known } : { state: 'heading', ...known, ...at({ start: { part, at: 0 }, end: { part, at: 0 } }), end: null }
  }
  const section = stored.headingPath.join(' > ')
  const found = await placeOf(text, stored.quote, section)
  if (found) return { state: 'marked', ...known, ...at(found) }
  const now = stored.now?.version === text.version ? await placeOf(text, stored.now.quote, section) : null
  return { ...none, state: 'changed', ...known, ...(now ? at(now) : {}) }
}

/** A search hit: the whole part. */
async function hitIn(tx: OrgTx, fileId: string, text: VersionText | null, id: string): Promise<KnowledgeTextPassage | null> {
  const [row] = await tx.named('knowledge.passages.hit')<{ ordinal: number; version: number }>`select ordinal, version from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} and id = ${id}`
  const part = text && row?.version === text.version ? text.parts.findIndex((p) => p.ordinal === row.ordinal) : -1
  if (!text || part === -1) return null
  const [own] = await ownTexts(text, part, part + 1)
  const { headingPath, page } = text.parts[part]!
  return { state: 'marked', quote: own!.text, headingPath, page, pageTo: (text.parts[part + 1] ?? text.parts[part]!).page, start: { part, at: 0 }, end: { part, at: own!.text.length } }
}

/** The headings of the text; those of the deepest levels are left out when there are too many. */
function contentsOf(parts: readonly Part[], words: ReadonlyMap<string, string>): Pick<KnowledgeText, 'contents' | 'contentsLeftOut'> {
  const all = parts.flatMap((p, part) => headingsBefore(parts, part).map((heading) => ({ part, ...heading, page: p.page })))
  let shown = all
  for (let depth = Math.max(0, ...all.map((h) => h.depth)) - 1; shown.length > KNOWLEDGE_CONTENTS_MAX && depth >= 1; depth--) shown = all.filter((h) => h.depth <= depth)
  shown = shown.slice(0, KNOWLEDGE_CONTENTS_MAX)
  // TRC-8: what an agent wrote of a chapter stands with its heading
  const chapters = words.size === 0 ? [] : chaptersOf(outlineOf(parts.map((p) => ({ headingPath: p.headingPath, chars: 1, page: null }))))
  const about = new Map(chapters.map((c) => [`${c.from}:${c.depth}`, words.get(chapterKey(c))]))
  return {
    contents: shown.map((h) => {
      const sentence = about.get(`${h.part}:${h.depth}`)
      return sentence ? { ...h, about: sentence } : h
    }),
    contentsLeftOut: all.length - shown.length,
  }
}

/** The text of a file of the organisation; 404 without the file. */
export async function knowledgeText(tx: OrgTx, fileId: string, query: KnowledgeTextQuery): Promise<KnowledgeText> {
  const [file] = await tx.named('knowledge.passages.file')<{ currentVersion: number }>`
    select current_version as "currentVersion" from knowledge_files where org_id = ${tx.orgId} and id = ${fileId} and status <> 'deleted'`
  if (!file) throw new ApiError('not_found')
  const text = await versionText(tx, fileId, query.version)
  const parts = text?.parts ?? []
  const isHit = query.passage !== undefined && /^\d+$/.test(query.passage)
  const passage =
    query.passage === undefined ? null : ((isHit ? await hitIn(tx, fileId, text, query.passage) : null) ?? (await passageIn(text, await passageOf(tx, fileId, query.passage))))
  const from = Math.min(query.from ?? Math.max(0, (passage?.start?.part ?? 0) - KNOWLEDGE_TEXT_PARTS_BEFORE), parts.length)
  const to = Math.min(from + KNOWLEDGE_TEXT_PARTS, parts.length)
  const own = text ? await ownTexts(text, from, to) : []
  const leftOut = text ? await text.leftOutOf(parts.slice(from, to).map((p) => p.ordinal)) : new Map<number, KnowledgeLeftOut[]>()
  const leftOutOf = (part: Part) => {
    const words = leftOut.get(part.ordinal)?.map((w) => ({ ...w, words: redactSecretsInText(w.words).slice(0, KNOWLEDGE_LEFT_OUT_CHARS) }))
    return words ? { leftOut: words } : {}
  }
  const version = text?.version ?? file.currentVersion
  return {
    version,
    currentVersion: file.currentVersion,
    kept: query.version === undefined || (text !== null && version === query.version),
    total: parts.length,
    parts: own.map((o, k) => ({ part: from + k, headings: headingsBefore(parts, from + k), text: o.text, page: parts[from + k]!.page, ...leftOutOf(parts[from + k]!) })),
    ...contentsOf(parts, text?.isLast ? await chapterWords(tx, fileId, null) : new Map()),
    passage,
  }
}
