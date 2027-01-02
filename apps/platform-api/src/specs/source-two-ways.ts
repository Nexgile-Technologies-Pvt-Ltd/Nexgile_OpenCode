/**
 * Days and amounts that can be two in the passages that sources quote (#2547, docs/specs/sources.md#when-a-passage-can-be-read-in-two-ways): which
 * ones, as far as the whole file does not settle them, and which one a person said is meant (`requirement_sources.read_as`, by `sourceValueKey`).
 *
 * The rule is `twoWaysReader` of `@nexgile/spec-model/two-ways`. Kill switch `specs.two_ways` (`sourceTwoWaysShown`).
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type RequirementSourceKind, type RequirementSourceTwoWays } from '@nexgile/platform-client'
import { sourceValueKey, type SourceWithValues } from '@nexgile/spec-model/source-readings'
import { mayBeTwoWays, settledBy, twoWaysReader, type SettledText } from '@nexgile/spec-model/two-ways'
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
  kind: RequirementSourceKind
  quote: string | null
  fileId: string | null
  fileVersion: number | null
  readAs?: Readonly<Record<string, string>> | null
  readAsAt?: Date | null
  readAsByName?: string | null
}

export async function twoWaysOfSources(tx: OrgTx, userId: string, projectId: string, sources: readonly QuotedSource[]): Promise<Map<string, RequirementSourceTwoWays>> {
  const found = new Map<string, RequirementSourceTwoWays>()
  let language: SpecLanguage | undefined
  for (const source of sources) {
    if (!mayHaveTwoWays(source)) continue
    language ??= (await projectWritingStandard(tx, projectId)).language
    const within = source.kind === 'knowledge' && source.fileId && source.fileVersion !== null ? await settledByFile(tx, userId, source.fileId, source.fileVersion) : undefined
    const values = new Map<string, RequirementSourceTwoWays['values'][number]>()
    for (const { kind, written, readings, values: both } of twoWaysReader({ project: language, ...(within ? { within } : {}) })(source.quote!)) {
      const key = sourceValueKey({ kind, written, values: both })
      if (values.has(key) || values.size >= MAX_VALUES) continue
      const meant = source.readAs?.[key]
      values.set(key, { kind, written, readings: [...readings], values: [...both], ...(meant !== undefined && both.includes(meant) ? { meant } : {}) })
    }
    if (values.size === 0) continue
    const isSaid = source.readAsAt && [...values.values()].some(({ meant }) => meant !== undefined)
    found.set(source.id, { values: [...values.values()], ...(isSaid ? { said: { byName: source.readAsByName?.slice(0, 200) ?? null, at: source.readAsAt!.toISOString() } } : {}) })
  }
  return found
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
    ? [{ sourceId: id, anchor, name: name ?? '', values: twoWays.values.map(({ kind, written, readings, values, meant }) => ({ kind, written, readings, values, ...(meant === undefined ? {} : { meant: meant === values[0] ? 0 as const : 1 as const }) })) }]
    : []))
}
