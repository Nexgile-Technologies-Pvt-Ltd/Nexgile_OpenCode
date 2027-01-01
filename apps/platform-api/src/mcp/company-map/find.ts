/**
 * `company_map_search` and `company_map_read` (USE-8): what counts in the map today for this caller, never a draft and never what is not theirs to see. What was approved and gives no number now is
 * there with the reason, so that nobody works it out in another way.
 */
import { MAP_MCP_LIMITS, MAP_SAID_NOTE, type MapMcpToolOutput } from '@nexgile/platform-client/company-map-mcp-tools'
import { COMPANY_MAP_KINDS, type CompanyMapVersionMark } from '@nexgile/platform-client'
import { Question, type Term, wordsOf } from '@nexgile/agent-spec/asked'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import type { OrgTx } from '@nexgile/db'
import { mayWrite, type Viewer } from '../../company-map/access.ts'
import { askerNow } from '../../company-map/across/ask.ts'
import { tellMap } from '../../company-map/across/told.ts'
import { countingEntries, type CountingEntry, stoppedEntries } from '../../company-map/counting.ts'
import { nameOf } from '../../company-map/needs.ts'
import { oneLine, sayingOf } from '../../company-map/notes/saying.ts'
import { namesOfPeople, personIdIn } from '../../company-map/people.ts'
import { dataEnv } from '../../data-connections/env.ts'
import type { McpToolContext, McpToolDeps } from '../tools/define.ts'
import { type MapOrganisation, stillLetIn } from './access.ts'
import { mayUse } from './scopes.ts'
import { howToAsk, NOTHING_FOUND, readText, searchedText } from './words.ts'

const MEANS_CHARS = { search: 400, read: 1_500 } as const
/** What of it can be a number, so that a reason why there is none belongs beside it. */
const ASKED: ReadonlySet<string> = new Set(['object', 'number', 'thing', 'link'])
const NOT_WHOLE = 'Something that it needs does not count now, or was stopped.'

interface SeenMap {
  version: CompanyMapVersionMark | null
  entries: CountingEntry[]
  /** Why there is no number for it now, by the names of the entries. */
  why: ReadonlyMap<string, string>
}
async function seenMap(tx: OrgTx, viewer: Viewer, now: number): Promise<SeenMap> {
  const { version, entries: counting } = await countingEntries(tx, viewer, { now })
  const stopped = await stoppedEntries(tx, viewer, counting, COMPANY_MAP_KINDS)
  const why = new Map([
    ...counting.flatMap((one) => (one.missing.length > 0 && ASKED.has(one.kind) ? [[nameOf(one), NOT_WHOLE] as const] : [])),
    ...stopped.map((one) => [nameOf(one), one.why || NOT_WHOLE] as const),
  ])
  return { version, entries: [...new Map([...counting, ...stopped].map((one) => [nameOf(one), one])).values()], why }
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).toWellFormed()}…` : text)
export const meansOf = (entry: CountingEntry, max: number): string | null => { const says = sayingOf(entry); return says === null ? null : clip(oneLine(says), max) }
const foundOf = (entry: CountingEntry, why: SeenMap['why'], max: number) => {
  const noAnswerNow = why.get(nameOf(entry))
  return { entry: nameOf(entry), kind: entry.kind, title: entry.title, means: meansOf(entry, max), sources: entry.sources, ...(noAnswerNow !== undefined && { noAnswerNow: clip(oneLine(noAnswerNow), 1_000) }) }
}

const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [])
/** What an entry is found by: how people call it weighs more than what stands in it. */
function termsOf({ id, title, content }: CountingEntry): Term[] {
  const fields = typeof content.fields === 'object' && content.fields !== null ? Object.entries(content.fields as Record<string, { title?: unknown; also?: unknown } | null>) : []
  const add = (weight: number, all: readonly string[]): Term[] => all.map((text) => ({ words: wordsOf(text), weight }))
  return [
    ...add(6, [title, ...texts(content.also)]), ...add(4, [id.replaceAll(/[-_.]/g, ' ')]), ...add(2, fields.flatMap(([name, field]) => [name.replaceAll('_', ' '), ...texts(field?.title), ...texts(field?.also)])),
    ...add(1, [...texts(content.description), ...texts(content.meaning)]),
  ]
}
/** Those that fit, the best ones first. */
export function fitting(entries: readonly CountingEntry[], query: string): CountingEntry[] {
  const fits = new Question([query]).fits(entries.map(termsOf), true)
  return entries.map((entry, index) => ({ entry, fits: fits[index]! })).filter(({ fits }) => fits > 0)
    .sort((a, b) => b.fits - a.fits || nameOf(a.entry).localeCompare(nameOf(b.entry))).map(({ entry }) => entry)
}

const mayAskHere = (ctx: McpToolContext, org: MapOrganisation): boolean => org.asks && mayUse(ctx.principal, 'data_ask')

export async function searchMap(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, { org, viewer }: { org: MapOrganisation; viewer: Viewer }, query: string): Promise<{ result: MapMcpToolOutput<'company_map_search'>; text: string }> {
  const { version, entries, why } = await seenMap(tx, viewer, deps.app.now())
  const all = fitting(entries, query)
  const found = all.slice(0, MAP_MCP_LIMITS.found).map((entry) => foundOf(entry, why, MEANS_CHARS.search))
  const next = found.length === 0 ? NOTHING_FOUND : `Read those of the question with company_map_read${mayAskHere(ctx, org) ? ', then ask with data_ask' : ''}. When two of them could be meant, ask the person which one.`
  const said = { version, entries: found, more: all.length - found.length, next }
  return { result: { organisation: org.slug, note: MAP_SAID_NOTE, ...said }, text: searchedText(said) }
}

/** Of an entry whoever wrote it and where it was found stay here. The largest fields are left out until it is short enough. */
export function saysOf(content: EntryContent, max: number): { says: Record<string, unknown>; leftOut?: string } {
  const { id: _id, owner: _owner, source: _source, ...says } = content as EntryContent & Record<string, unknown>
  const left: string[] = []
  const sizeOf = (value: unknown): number => JSON.stringify(value)?.length ?? 0
  while (sizeOf(says) > max) {
    const [largest] = Object.keys(says).sort((a, b) => sizeOf(says[b]) - sizeOf(says[a]))
    if (largest === undefined) break
    delete (says as Record<string, unknown>)[largest]
    left.push(largest)
  }
  return { says, ...(left.length > 0 && { leftOut: `Left out here, because it is long: ${left.join(', ')}. It stands on the page of the entry in Nexgile.` }) }
}

export async function readMap(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, { org, viewer }: { org: MapOrganisation; viewer: Viewer }, names: readonly string[]): Promise<{ result: MapMcpToolOutput<'company_map_read'>; text: string }> {
  const { version, entries: all, why } = await seenMap(tx, viewer, deps.app.now())
  const byName = new Map(all.map((entry) => [nameOf(entry), entry]))
  const wanted = [...new Set(names)]
  const read = wanted.flatMap((name) => byName.get(name) ?? [])
  const nameOfPerson = await namesOfPeople(tx, read.map(({ content }) => personIdIn(content.owner)))
  const entries = read.map((entry) => {
    const owner = personIdIn(entry.content.owner)
    const { says, leftOut } = saysOf(entry.content, MAP_MCP_LIMITS.entryChars)
    const notAll = [...(leftOut === undefined ? [] : [leftOut]), ...(entry.more && mayWrite(viewer) ? ['It has parts about systems that this person may not ask. They are not here.'] : [])].join(' ')
    return { ...foundOf(entry, why, MEANS_CHARS.read), says, ...(notAll !== '' && { leftOut: notAll }), responsible: owner === null ? null : (nameOfPerson(owner)?.name ?? null), approvedAt: entry.approvedAt }
  })
  const ask = entries.length > 0 && mayAskHere(ctx, org) ? await howTo(deps, tx, ctx, org, read.map(({ title }) => title)) : null
  const notFound = wanted.filter((name) => !byName.has(name))
  const next = entries.length === 0
    ? 'Look for it with company_map_search.'
    : ask ? 'Ask with data_ask when the question needs a number. Go by what the entries say, also when the person uses the word in another way, and then tell them so.' : 'Go by what the entries say. From here no system can be asked for this person, so give no number.'
  const said = { version, entries, notFound, ...(ask && { ask }), next }
  return { result: { organisation: org.slug, note: MAP_SAID_NOTE, ...said }, text: readText(said) }
}

/** How a question is written and what it can name, for somebody who may ask now. Null: they may not, or there is nothing to ask about. */
async function howTo({ app, store }: McpToolDeps, tx: OrgTx, ctx: McpToolContext, org: MapOrganisation, titles: readonly string[]): Promise<{ rules: string; tables: string } | null> {
  const who = await askerNow(tx, { userId: ctx.principal.userId, isHere: (now) => stillLetIn({ app, store }, now, ctx, org.id) })
  const told = who && (await tellMap(dataEnv(app), tx, who, { words: titles.join(', ') }))
  return told && (told.tables > 0 || told.away.length > 0) ? howToAsk(told) : null
}
