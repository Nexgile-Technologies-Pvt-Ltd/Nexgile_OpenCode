/**
 * `company_map_propose` (USE-8): what another AI tool puts into the company map is a draft, or waits beside what a person approved, and a person decides it in Nexgile. It goes the way of every
 * program (company-map/drafts.ts), which never approves. The person whose sign-in it is counts as the writer, so they do not approve it themselves.
 */
import { type MapMcpToolInput, type MapMcpToolOutput } from '@nexgile/platform-client/company-map-mcp-tools'
import { type EntryContent, idFrom } from '@nexgile/agent-ontology/entry'
import { fold } from '@nexgile/agent-spec/asked'
import type { Source } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import type { Viewer } from '../../company-map/access.ts'
import { countingEntries, type CountingEntry } from '../../company-map/counting.ts'
import { type CompanyFind, putFinds, readDrafts } from '../../company-map/drafts.ts'
import { nameOf } from '../../company-map/needs.ts'
import type { Doer } from '../../company-map/service.ts'
import { oneLine } from '../../company-map/notes/saying.ts'
import { lockMap } from '../../company-map/store.ts'
import { issuerOf } from '../../modules/oauth/metadata.ts'
import { API_TOKEN_CLIENT_ID, callerKeyOf, historyClientNameOf } from '../actor.ts'
import { McpToolFailure } from '../errors.ts'
import { withRequestId } from '../idempotency.ts'
import type { McpToolContext, McpToolDeps } from '../tools/define.ts'
import { noteScope } from '../tools/lookup.ts'
import { enter, named } from './access.ts'
import { proposedText } from './words.ts'

type Input = MapMcpToolInput<'company_map_propose'>
type One = Input['proposals'][number]
type Became = Omit<MapMcpToolOutput<'company_map_propose'>['proposals'][number], 'title'>

/** The program as the map names it: `mcp-claude-code`. Behind `mcp-`, so that no client calls itself as one of ours does. */
export const programOf = (name: string | null): string => {
  const slug = (name ?? '').normalize('NFKD').toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-+|-+$/g, '').slice(0, 58).replace(/-+$/, '')
  return slug === '' ? 'mcp-tool' : `mcp-${slug}`
}

const listOf = ({ source }: EntryContent): Source[] => (Array.isArray(source) ? source : source ? [source] : [])
/** What nobody but a person says of an entry, and what the map writes itself. */
const NOT_THEIRS = ['id', 'owner', 'state', 'approved', 'source'] as const
function wordsOf(content: One['content']): Record<string, unknown> {
  const words: Record<string, unknown> = { ...content }
  for (const field of NOT_THEIRS) delete words[field]
  return words
}

const NO_ENTRY = 'There is no such entry for this person. Take its name from company_map_search.'
/** The find of a proposal, or why there is none. `same`: the entry says it already. `counting`: what counts for this person. */
export function findFor({ kind, entry: name, content, from }: One, counting: readonly CountingEntry[]): { find: CompanyFind; onto?: string } | { why: string; entry?: string } | { same: string } {
  // one handbook has many words, and the map knows a find again by its place in its source
  const said: Source = { kind: 'person', ref: from, place: oneLine(content.title), found_by: { method: 'model' } }
  const words = wordsOf(content)
  if (name === undefined) {
    const title = fold(content.title)
    const same = counting.find((one) => one.kind === kind && (one.id === idFrom(content.title, kind as Parameters<typeof idFrom>[1]) || fold(one.title) === title))
    if (same) return { entry: nameOf(same), why: `The map has an entry with this name: ${nameOf(same)}. Read it. When it has to say something else, propose that with entry ${nameOf(same)}.` }
    return { find: { kind, content: { ...words, title: content.title, source: said } } as CompanyFind }
  }
  const before = counting.find((one) => nameOf(one) === name)
  if (!before) return { why: NO_ENTRY }
  if (before.kind !== kind) return { entry: name, why: `${name} is no ${kind}. What an entry is does not change.` }
  // what the proposal does not name stays. Null takes a field away
  const next = Object.fromEntries(Object.entries({ ...before.content, ...words }).filter(([, value]) => value !== null))
  if (Bun.deepEquals(next, before.content)) return { same: name }
  // the first source stays the first: by it the program that reads that source knows the entry again
  const sources = listOf(before.content)
  const isNamed = sources.some((one) => one.kind === said.kind && one.ref === said.ref)
  return { onto: name, find: { kind, content: { ...next, id: before.id, title: content.title, source: isNamed ? sources : [...sources, said] } } as CompanyFind }
}

const LEFT = {
  not_readable: 'It has a value that no entry can have, or is too large. Look at says of an entry of the same kind.',
  no_such_source: 'It names a system that is not connected, or that this person may not ask.',
  names: 'It names something that the map does not have.',
} as const
const TAKEN_OUT = 'A person took this out of the map. They decide whether it comes back.'

async function put(deps: McpToolDeps, tx: OrgTx, ctx: McpToolContext, viewer: Viewer, proposals: readonly One[]): Promise<Became[]> {
  const { app: { auditSink: audit, now } } = deps
  const { principal, meta } = ctx
  const doer: Doer = {
    audit: principal.kind === 'api_token' ? { type: 'api_token', id: principal.tokenId } : { type: 'user', id: principal.userId },
    meta: { requestId: meta.requestId ?? null, ip: meta.ip ?? null, userAgent: meta.userAgent ?? null },
  }
  // nobody changes the map between the look and the writing
  await lockMap(tx)
  const { entries } = await countingEntries(tx, viewer, { now: now() })
  const found = proposals.map((one) => findFor(one, entries))
  const finds: CompanyFind[] = []
  const placeIn = new Map<number, number>()
  const onto = new Map<number, string>()
  for (const [index, one] of found.entries()) {
    if (!('find' in one)) continue
    placeIn.set(index, finds.length)
    if (one.onto !== undefined) onto.set(finds.length, one.onto)
    finds.push(one.find)
  }
  const notFound = (one: Exclude<ReturnType<typeof findFor>, { find: unknown }>): Became => ('same' in one ? { entry: one.same, became: 'same' } : { entry: one.entry ?? null, became: 'not_taken', why: one.why })
  if (finds.length === 0) return found.flatMap((one) => ('find' in one ? [] : [notFound(one)]))
  const read = await readDrafts(tx, viewer, finds)
  const from = programOf(principal.clientId === API_TOKEN_CLIENT_ID ? (ctx.client?.name ?? 'api-token') : historyClientNameOf(principal))
  const { placed, news } = await putFinds({ audit, now }, tx, doer, viewer, { from, finds, writer: principal.userId, onto }, read)
  return found.map((one, index): Became => {
    if (!('find' in one)) return notFound(one)
    const at = placeIn.get(index)!
    const entry = placed[at] ?? null
    if (entry !== null) return { entry, became: news.has(entry) ? 'waits' : 'same' }
    const left = read.taken.left.get(at)
    return { entry: null, became: 'not_taken', why: left ? LEFT[left.why] : TAKEN_OUT }
  })
}

export async function proposeForMap(deps: McpToolDeps, input: Input, ctx: McpToolContext): Promise<{ result: MapMcpToolOutput<'company_map_propose'>; text: string }> {
  const org = named(ctx, input.organisation)
  // what is stored for a retry holds names of entries and no words of them
  const became = await withRequestId(deps.app.idempotency, callerKeyOf(ctx.principal), 'company_map_propose', input as Record<string, unknown>, () =>
    deps.app.db.withOrg(org.id, async (tx) => put(deps, tx, ctx, await enter(deps, tx, ctx, org, 'company_map.write'), input.proposals), { userId: ctx.principal.userId, name: 'mcp.company_map.propose' }))
  noteScope(ctx, org)
  if (became.length !== input.proposals.length) throw new McpToolFailure('unavailable', 'The stored answer of this requestId cannot be read. Send the proposals with a new one.')
  const proposals = became.map((one, index) => ({ title: input.proposals[index]!.content.title, ...one }))
  const link = `${issuerOf(deps.app.config.publicUrl)}/o/${encodeURIComponent(org.slug)}/map/entries?state=open`
  const isWaiting = proposals.some((one) => one.became === 'waits')
  const said = { proposals, link, next: isWaiting ? 'Tell the person that somebody else has to approve it there. Until then go by what the map says now. You cannot approve it, and you cannot see what waits.' : 'Nothing waits for a person. Tell them so.' }
  return { result: { organisation: org.slug, ...said }, text: proposedText(said) }
}
