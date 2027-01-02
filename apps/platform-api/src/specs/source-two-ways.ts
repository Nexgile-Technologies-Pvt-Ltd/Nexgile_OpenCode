/**
 * Days and amounts that can be two in the passages that sources quote (#2547, docs/specs/sources.md#when-a-passage-can-be-read-in-two-ways): which
 * ones, as far as the whole file does not settle them, and which one a person said is meant (`requirement_sources.read_as`, by `sourceValueKey`).
 *
 * The rule is `twoWaysReader` of `@nexgile/spec-model/two-ways`. Kill switch `specs.two_ways` (`sourceTwoWaysShown`).
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type RequirementSourceKind, type RequirementSourceTwoWays } from '@nexgile/platform-client'
import { meantLike, sourceValueKey, type SourceValue, type SourceWithValues } from '@nexgile/spec-model/source-readings'
import { mayBeTwoWays, settledBy, twoWaysReader, type SettledText, type TwoWays } from '@nexgile/spec-model/two-ways'
import { twoWaysFound } from '@nexgile/spec-model/two-ways-rules'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { unbreakTags } from '../text-search/breaks.ts'
import { projectWritingStandard } from './templates.ts'

const MAX_VALUES = REQUIREMENT_SOURCE_LIMITS.twoWays
/** The kinds whose quote is what somebody wrote. Lines of code, a cell and a measurement are what a program reads in one way. */
const OF_PEOPLE: ReadonlySet<RequirementSourceKind> = new Set<RequirementSourceKind>(['knowledge', 'attachment', 'web', 'comment', 'ticket', 'statement'])

export const mayHaveTwoWays = ({ kind, quote }: { kind: RequirementSourceKind; quote: string | null }): boolean => quote !== null && OF_PEOPLE.has(kind) && mayBeTwoWays(quote)

/** The start of a file says how it writes its days and amounts; the rest of a long one is not read for it. */
const READ_CHARS = 400_000
const KEPT_MS = 10 * 60_000
const KEPT = 500
/** What the text of a version says of them, and no word of it. Only for so long: a version can be read again by a better reader. */
const settled = new Map<string, { text: SettledText; until: number }>()

export async function settledByFile(tx: OrgTx, userId: string, fileId: string, version: number): Promise<SettledText> {
  const key = `${tx.orgId}:${fileId}:${version}`
  const kept = settled.get(key)
  if (kept && kept.until > Date.now()) return kept.text
  const [row] = await tx.readFilesAs({ userId }, () => tx.named('specs.sources.text_around')<{ text: string | null }>`
    select left(string_agg(c.text, chr(10) || chr(10) order by c.ordinal), ${READ_CHARS}) as text from (
      select ordinal, text, sum(length(text)) over (order by ordinal) - length(text) as before from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} and version = ${version}
    ) c where c.before < ${READ_CHARS}`)
  const text = settledBy(unbreakTags(row?.text ?? ''))
  settled.delete(key)
  settled.set(key, { text, until: Date.now() + KEPT_MS })
  if (settled.size > KEPT) settled.delete(settled.keys().next().value!)
  return text
}

/** What an agent that reads a part of a file is told of the values in it that can be two (`twoWaysFound`); null for none. */
export async function twoWaysOfFile(tx: OrgTx, userId: string, file: { fileId: string; version: number; projectId?: string | undefined }, text: string): Promise<string | null> {
  if (!mayBeTwoWays(text)) return null
  const project = file.projectId ? (await projectWritingStandard(tx, file.projectId)).language : 'en'
  return twoWaysFound(twoWaysReader({ project, within: await settledByFile(tx, userId, file.fileId, file.version) })(text))
}

/** A source whose words the reader may read. */
export interface QuotedSource {
  id: string
  documentId: string
  kind: RequirementSourceKind
  quote: string | null
  fileId: string | null
  fileVersion: number | null
  readAs?: Readonly<Record<string, string>> | null
  readAsAt?: Date | null
  readAsByName?: string | null
}

type Who = { byName: string | null; at: Date }
/** What people said in a document of a file that it quotes. */
type Said = Pick<SourceValue, 'kind' | 'written'> & { key: string; meant: 0 | 1 } & Who

const fileOf = ({ documentId, fileId, fileVersion }: Pick<QuotedSource, 'documentId' | 'fileId' | 'fileVersion'>): string => `${documentId}:${fileId}:${fileVersion}`

/** Which of the two a value means, as `readAs` of its source keeps it. */
function keptIn(readAs: QuotedSource['readAs'], key: string, { values }: Pick<TwoWays, 'values'>): 0 | 1 | undefined {
  const at = values.indexOf(readAs?.[key] ?? '')
  return at === 0 || at === 1 ? at : undefined
}

/**
 * The days and amounts of the quoted words that can be two. Which one is meant was said of this source, or of another one of the document that quotes
 * the same version of the file: of the same value, or of another one that is written in the same way (`meantLike`).
 */
export async function twoWaysOfSources(tx: OrgTx, userId: string, projectId: string, sources: readonly QuotedSource[]): Promise<Map<string, RequirementSourceTwoWays>> {
  const possible = sources.filter(mayHaveTwoWays)
  if (possible.length === 0) return new Map()
  const { language } = await projectWritingStandard(tx, projectId)
  const readers = new Map<string, (text: string) => TwoWays[]>()
  const valuesOf = async (source: Pick<QuotedSource, 'documentId' | 'kind' | 'quote' | 'fileId' | 'fileVersion'>): Promise<Map<string, TwoWays>> => {
    const isOfFile = source.kind === 'knowledge' && source.fileId !== null && source.fileVersion !== null
    const name = isOfFile ? fileOf(source) : ''
    if (!readers.has(name)) readers.set(name, twoWaysReader({ project: language, ...(isOfFile ? { within: await settledByFile(tx, userId, source.fileId!, source.fileVersion!) } : {}) }))
    const values = new Map<string, TwoWays>()
    for (const value of readers.get(name)!(source.quote!)) {
      const key = sourceValueKey(value)
      if (!values.has(key) && values.size < MAX_VALUES) values.set(key, value)
    }
    return values
  }

  const read = new Map<string, Map<string, TwoWays>>()
  for (const source of possible) {
    const values = await valuesOf(source)
    if (values.size > 0) read.set(source.id, values)
  }
  const open = possible.filter((source) => source.kind === 'knowledge' && [...(read.get(source.id) ?? [])].some(([key, value]) => keptIn(source.readAs, key, value) === undefined))
  const said = open.length === 0 ? new Map<string, Said[]>() : await saidOfFiles(tx, open, valuesOf)

  const found = new Map<string, RequirementSourceTwoWays>()
  for (const source of possible) {
    const values = read.get(source.id)
    if (!values) continue
    const others = (source.kind === 'knowledge' && said.get(fileOf(source))) || []
    let last: Who | null = null
    const shown = [...values].map(([key, value]) => {
      const { kind, written, readings, values: both } = value
      const own = keptIn(source.readAs, key, value)
      const other = own === undefined ? (others.find((one) => one.key === key) ?? meantLike(value, others)) : null
      const meant = own ?? other?.meant
      if (meant !== undefined) {
        const who = own !== undefined ? { byName: source.readAsByName ?? null, at: source.readAsAt ?? new Date(0) } : others.find((one) => one.written === (other && 'like' in other ? other.like : written))!
        if (!last || who.at > last.at) last = who
      }
      return { kind, written, readings: [...readings] as [string, string], values: [...both] as [string, string], ...(meant === undefined ? {} : { meant: both[meant] }), ...(other && 'like' in other ? { like: other.like } : {}) }
    })
    found.set(source.id, { values: shown, ...saidBy(last) })
  }
  return found
}

const saidBy = (who: Who | null): Pick<RequirementSourceTwoWays, 'said'> => (who ? { said: { byName: who.byName?.slice(0, 200) ?? null, at: who.at.toISOString() } } : {})

const idList = (ids: readonly string[]): string => `{${[...new Set(ids)].join(',')}}`

/** What people said in the documents of `sources` of the files that these quote, the newest first. */
async function saidOfFiles(tx: OrgTx, sources: readonly QuotedSource[], valuesOf: (source: QuotedSource) => Promise<Map<string, TwoWays>>): Promise<Map<string, Said[]>> {
  const rows = await tx.named('specs.sources.said_of_files')<QuotedSource>`
    select r.id, r.document_id as "documentId", r.kind, r.quote, r.file_id as "fileId", r.file_version as "fileVersion", r.read_as as "readAs", r.read_as_at as "readAsAt",
      (select v.display_name from users v where v.id = r.read_as_by) as "readAsByName"
    from requirement_sources r
    where r.org_id = ${tx.orgId} and r.document_id = any(${idList(sources.map(({ documentId }) => documentId))}::uuid[]) and r.file_id = any(${idList(sources.map(({ fileId }) => fileId!))}::uuid[])
      and r.kind = 'knowledge' and r.removed_at is null and r.read_as is not null and r.quote is not null
    order by r.read_as_at desc, r.id`
  const wanted = new Set(sources.map(fileOf))
  const said = new Map<string, Said[]>()
  for (const row of rows) {
    const file = fileOf(row)
    if (!wanted.has(file)) continue
    const known = said.get(file) ?? []
    for (const [key, value] of await valuesOf(row)) {
      const meant = keptIn(row.readAs, key, value)
      if (meant !== undefined && !known.some((one) => one.key === key)) known.push({ key, kind: value.kind, written: value.written, meant, byName: row.readAsByName ?? null, at: row.readAsAt ?? new Date(0) })
    }
    said.set(file, known)
  }
  return said
}

/**
 * Keeps what a person said that a value means, for every source of the document that quotes the same version of the file (one letter writes its days
 * in one way), or for this one alone.
 */
export async function keepReading(tx: OrgTx, userId: string | null, source: { id: string; documentId: string; fileId: string | null; fileVersion: number | null }, key: string, value: string, at: Date): Promise<void> {
  await tx.named('specs.sources.read_as')`
    update requirement_sources set read_as = coalesce(read_as, '{}'::jsonb) || jsonb_build_object(${key}::text, ${value}::text), read_as_by = ${userId}, read_as_at = ${at}
    where org_id = ${tx.orgId} and document_id = ${source.documentId} and removed_at is null
      and (id = ${source.id} or (kind = 'knowledge' and file_id = ${source.fileId}::uuid and file_version = ${source.fileVersion}::int and position(${key.split(' ')[0]!} in quote) > 0))`
}

/** For the checks of a document: its sources that can be read in two ways, by the place they stand at. */
export function sourcesWithValues(sources: ReadonlyArray<{ id: string; anchor: string; anchorGone: boolean; name: string | null; twoWays?: RequirementSourceTwoWays | undefined }>): SourceWithValues[] {
  return sources.flatMap(({ id, anchor, anchorGone, name, twoWays }) => (twoWays && !anchorGone
    ? [{ sourceId: id, anchor, name: name ?? '', values: twoWays.values.map(({ kind, written, readings, values, meant, like }) => ({ kind, written, readings, values, ...(meant === undefined ? {} : { meant: meant === values[0] ? 0 as const : 1 as const }), ...(like === undefined ? {} : { like }) })) }]
    : []))
}
