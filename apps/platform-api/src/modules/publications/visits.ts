/**
 * Those who come to a published page (SHW-3, docs/cloud/published-creations.md): whether it opens to them, its file, what is kept with it, and its questions to a
 * model. Each step asks again whom the page opens to, so that Unpublish, a rule or a shorter list of people holds from the next one on.
 *
 * A name that never was, one that ended, one that is too old and one of an organisation that the person is not in are the same "not found". Whoever is in the
 * organisation and not among those it is for learns whom to ask, as with the address of an app (SHW-1).
 */
import type { OrgTx } from '@nexgile/db'
import {
  PUBLICATION_LIMITS, type PublicationReach, type PublicationRules, type PublishedPage, type PublishedRowsResponse, type PublishedRowWrite, type VisitPublicationResponse, type WritePublishedRowsResponse,
} from '@nexgile/platform-client'
import { artifactAiPrompt, artifactAiSystemPrompt } from '@nexgile/shared/artifacts/ai'
import { credentialsInText } from '@nexgile/shared/artifacts/secret-patterns'
import { randomBytes } from 'node:crypto'
import { deniedError } from '../../authz/authorize.ts'
import type { Standing } from '../../authz/policy.ts'
import type { Principal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { ModelRefused, wikiModels } from '../../wiki/model.ts'
import type { CameFrom } from '../address-lists/came-from.ts'
import { WRITES_OF_A_PAGE } from './limits.ts'
import { asksModelNow, hashOfName, keepsData, makerStands, mayWith, opensTo, PUBLICATIONS_FLAG } from './service.ts'
import {
  countLink, countPerson, dropRow, fileOf, findPublication, lockRows, organisationName, publicationByAddress, type PublicationRow, putRow, readRow, readRows, readRules, rowsChanged,
} from './store.ts'

export type VisitDeps = Pick<AppDeps, 'addressLists' | 'auditSink' | 'authorizer' | 'config' | 'db' | 'flags' | 'keys' | 'logger' | 'now' | 'objects' | 'rateLimitStore' | 'usage'>

export interface Visitor {
  /** Null: without an account. */
  principal: Extract<Principal, { kind: 'user' }> | null
  from: CameFrom
  requestId?: string
  ip?: string | null
  userAgent?: string | null
}

interface Visit {
  tx: OrgTx
  at: Date
  row: PublicationRow
  rules: PublicationRules
  opensTo: PublicationReach
  /** Null: a stranger, also one who is signed in and not in the organisation. */
  userId: string | null
  /** They may change it, or end it. */
  manages: boolean
  mayOpen: boolean
}

const notFound = () => new ApiError('not_found')

/** Whoever comes, with what they may do there. `fn` runs in the transaction in which that was asked. */
async function visit<T>(deps: VisitDeps, who: Visitor, name: string, step: string, fn: (visit: Visit) => Promise<T>): Promise<T> {
  const there = await deps.db.system('publications.door', (tx) => publicationByAddress(tx, hashOfName(name)), { name: 'publications.by_address' })
  if (!there || !deps.flags.isEnabled(PUBLICATIONS_FLAG, { orgId: there.orgId })) throw notFound()
  const at = new Date(deps.now())
  const come = async (tx: OrgTx, person: { userId: string; standing: Standing } | null): Promise<T> => {
    const row = await findPublication(tx, there.id)
    if (!row || row.endedAt !== null || row.expiresAt <= at) throw notFound()
    const { rules } = await readRules(tx)
    const open = await opensTo(tx, rules, row)
    if (!person) {
      if (open !== 'link') throw notFound()
      return fn({ tx, at, row, rules, opensTo: open, userId: null, manages: false, mayOpen: true })
    }
    const { userId, standing } = person
    const may = await mayWith(tx, rules, row, { userId, isService: false }, standing)
    // Whoever may change the creation reads it anyway
    const mayOpen = may.change || row.createdBy === userId || open === 'org' || open === 'link' || (open === 'people' && row.people.some((one) => one.userId === userId))
    return fn({ tx, at, row, rules, opensTo: open, userId, manages: may.end, mayOpen })
  }
  if (who.principal) {
    const { userId } = who.principal
    const answer = await deps.authorizer.inOrg(who.principal, 'workspace.list', { orgId: there.orgId }, ({ tx, standing }) => come(tx, { userId, standing }), { name: `publications.${step}` })
    if (answer.allowed) return answer.value
    if (answer.decision.reason !== 'not_member') throw deniedError(answer.decision)
  }
  deps.addressLists.requireStranger(who.from, there.orgId)
  return deps.db.withOrg(there.orgId, (tx) => come(tx, null), { name: `publications.${step}_link` })
}

const only = (v: Visit): Visit => {
  if (!v.mayOpen) throw notFound()
  return v
}

export async function open(deps: VisitDeps, who: Visitor, name: string): Promise<VisitPublicationResponse> {
  return visit(deps, who, name, 'open', async (v) => {
    const { tx, row, rules, userId } = v
    const organization = await organisationName(tx)
    const by = userId !== null && row.maker !== null ? row.createdByName : null
    if (!v.mayOpen) return { state: 'ask', person: by, organization }
    const page: PublishedPage = {
      title: row.title, type: row.type, version: row.version, publishedAt: row.publishedAt.toISOString(), by, organization, declares: row.declares,
      mayWrite: row.visitorsWrite && keepsData(row), asksModel: userId !== null && asksModelNow(row, rules), rowsRev: row.rowsRev, manage: v.manages ? { orgId: tx.orgId, publicationId: row.id } : null,
    }
    return { state: 'open', page }
  })
}

/** The file of the version that `open` named. It is counted here, where somebody gets to see it; who made it is no visitor. */
export async function page(deps: VisitDeps, who: Visitor, name: string, version: number): Promise<ReadableStream<Uint8Array>> {
  const file = await visit(deps, who, name, 'page', async (v) => {
    const { tx, row, userId, at } = only(v)
    const there = row.version === version ? await fileOf(tx, row.id, version) : null
    if (!there) throw new ApiError('conflict', 'Another version of this page is out by now. Load it again.', { details: { reason: 'other_version', version: row.version } })
    if (userId === null) await countLink(tx, row.id, at)
    else if (userId !== row.createdBy) await countPerson(tx, row.id, userId, at)
    return { orgId: tx.orgId, objectId: there.objectId }
  })
  return deps.objects.read(file.orgId, file.objectId)
}

// ── what is kept with a page ─────────────────────────────────────────────────

export async function rows(deps: VisitDeps, who: Visitor, name: string, rev: number | undefined): Promise<PublishedRowsResponse> {
  return visit(deps, who, name, 'rows', async (v) => {
    const { tx, row, userId } = only(v)
    if (!keepsData(row)) return { rev: row.rowsRev, collections: [] }
    return { rev: row.rowsRev, collections: rev === row.rowsRev ? null : await readRows(tx, row.id, userId !== null) }
  })
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** As `ARTIFACT_ROW_LIMITS` has it. Walked without a call for each level, because the visitor says how many there are. */
const MAX_DEPTH = 32
function isTooDeep(value: unknown): boolean {
  let level: unknown[] = [value]
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > MAX_DEPTH) return true
    level = level.flatMap((one) => (typeof one === 'object' && one !== null ? Object.values(one) : []))
  }
  return false
}

const refusedWrite = (reason: 'bad_request' | 'too_large' | 'not_found', message: string, i: number) =>
  new ApiError(reason === 'too_large' ? 'limit_reached' : reason === 'not_found' ? 'conflict' : 'validation_failed', `Write ${i + 1}: ${message} Nothing was written.`, { details: { reason: reason === 'not_found' ? 'no_such_row' : reason, write: i } })

/** The JSON of a row, checked: as deep, as large and as free of keys as one of a creation. */
function jsonOf(data: unknown, i: number): { json: string; bytes: number } {
  if (isTooDeep(data)) throw refusedWrite('bad_request', `the data goes deeper than ${MAX_DEPTH} levels.`, i)
  const json = JSON.stringify(data)
  const bytes = Buffer.byteLength(json)
  if (bytes > PUBLICATION_LIMITS.rowBytes) throw refusedWrite('too_large', `the row is larger than ${PUBLICATION_LIMITS.rowBytes / 1024} KB.`, i)
  if (json.includes('\\u0000')) throw refusedWrite('bad_request', 'the data holds a character that can not be kept.', i)
  if (credentialsInText(json).length > 0) throw refusedWrite('bad_request', 'the data holds something that looks like a key.', i)
  return { json, bytes }
}

/** All of them, one after the other as a creation's rows are written, or none. */
export async function write(deps: VisitDeps, who: Visitor, name: string, writes: readonly PublishedRowWrite[]): Promise<WritePublishedRowsResponse> {
  return visit(deps, who, name, 'write', async (v) => {
    const { tx, row, userId, at } = only(v)
    if (!row.visitorsWrite || !keepsData(row)) throw new ApiError('forbidden', 'This page is for reading.', { details: { reason: 'read_only' } })
    const { allowed, resetAt } = await deps.rateLimitStore.hit(`publications:write:${row.id}`, WRITES_OF_A_PAGE.limit, WRITES_OF_A_PAGE.windowSeconds)
    if (!allowed) throw busy(deps, resetAt, 'busy_page')
    const page = await lockRows(tx, row.id)
    if (!page) throw notFound()
    const collections = new Set(page.collections)
    let { bytes, rows: count } = page
    const ids: string[] = []
    let changed = 0
    const put = async (i: number, collection: string, id: string, data: unknown, before: { bytes: number; n: number } | null) => {
      const next = jsonOf(data, i)
      bytes += next.bytes - (before?.bytes ?? 0)
      if (!before) count += 1
      collections.add(collection)
      if (bytes > PUBLICATION_LIMITS.rowsBytes || count > PUBLICATION_LIMITS.rows || collections.size > PUBLICATION_LIMITS.collections) throw refusedWrite('too_large', 'the page keeps as much as it can.', i)
      await putRow(tx, row.id, { collection, id, n: before?.n ?? at.getTime() * 1000 + i, ...next, userId, at })
      changed += 1
    }
    for (const [i, one] of writes.entries()) {
      if (one.op === 'add') {
        const id = randomBytes(6).toString('hex')
        await put(i, one.collection, id, one.data, null)
        ids.push(id)
        continue
      }
      const before = await readRow(tx, row.id, one.collection, one.id)
      if (one.op === 'set') await put(i, one.collection, one.id, one.data, before)
      else if (one.op === 'delete') {
        if (!before) continue
        await dropRow(tx, row.id, one.collection, one.id, at)
        bytes -= before.bytes
        count -= 1
        changed += 1
      } else if (before) {
        if (!isPlainObject(before.data)) throw refusedWrite('bad_request', `row "${one.id}" of "${one.collection}" is not an object, so its fields cannot be updated.`, i)
        await put(i, one.collection, one.id, { ...before.data, ...(one.data as Record<string, unknown>) }, before)
      } else if (one.create) await put(i, one.collection, one.id, one.data, null)
      else throw refusedWrite('not_found', `there is no row "${one.id}" in "${one.collection}" to update.`, i)
    }
    if (changed === 0) return { rev: page.rev, ids }
    const rev = page.rev + 1
    await rowsChanged(tx, row.id, { rev, bytes: Math.max(0, bytes) })
    await deps.auditSink.record({
      orgId: tx.orgId, actor: userId === null ? { type: 'system', id: 'publications.link' } : { type: 'user', id: userId }, action: 'publication.rows_written', target: { type: 'publication', id: row.id }, outcome: 'success',
      details: { writes: changed, without_account: userId === null }, requestId: who.requestId, ip: who.ip, userAgent: who.userAgent,
    }, tx)
    return { rev, ids }
  })
}

const ASKS_OF_A_DAY = { limit: PUBLICATION_LIMITS.asksPerDay, windowSeconds: 86_400 } as const
const busy = (deps: VisitDeps, resetAt: number, reason: string) => {
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))
  return new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfterSeconds) }, details: { retryAfterSeconds, reason } })
}

// ── a model ──────────────────────────────────────────────────────────────────

const ASK_MS = 90_000

/** Asked for a person of the organisation, in the name of who published the page: their budgets count, and the models that they may use. */
export async function ask(deps: VisitDeps, who: Visitor, body: { name: string; prompt: string; system?: string; maxTokens: number }, log: Logger, signal: AbortSignal): Promise<{ text: string }> {
  const refused = (reason: string, message: string) => new ApiError('forbidden', message, { details: { reason } })
  // All its tokens went into thinking: a page would show an empty answer as one
  const empty = () => new ApiError('unavailable', 'The model gave no answer. Ask for a shorter one, or for more tokens.', { details: { reason: 'empty' } })
  // As in the app: a prompt with a key in it goes to no model
  if (credentialsInText(`${body.system ?? ''}\n${body.prompt}`).length > 0) throw new ApiError('validation_failed', 'The question holds something that looks like a key, so it was not asked.', { details: { reason: 'bad_request' } })
  const { orgId, maker, title } = await visit(deps, who, body.name, 'ask', async (v) => {
    const { tx, row, rules, userId } = only(v)
    if (userId === null || !asksModelNow(row, rules) || !makerStands(row)) throw refused('no_model', 'This page asks no model here.')
    const { allowed, resetAt } = await deps.rateLimitStore.hit(`publications:ask:${row.id}`, ASKS_OF_A_DAY.limit, ASKS_OF_A_DAY.windowSeconds)
    if (!allowed) throw busy(deps, resetAt, 'asks_of_a_day')
    return { orgId: tx.orgId, maker: row.createdBy!, title: row.title }
  })
  const model = await wikiModels(deps, { work: 'other', source: 'published_page', fakeModel: 'nexgile-fake-page' }).of(orgId, null, { userId: maker })
  if (!model) throw refused('no_model', 'The organisation has no model for this page.')
  try {
    const { text } = await model.ask({ instructions: artifactAiSystemPrompt(title, body.system), message: artifactAiPrompt(body.prompt) }, { signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]), maxTokens: body.maxTokens, mostToThink: body.maxTokens })
    if (text.trim() === '') throw empty()
    return { text }
  } catch (err) {
    if (!(err instanceof ModelRefused)) throw err
    log.info('A published page got no answer of a model', { event: 'publication_ask_failed', problem: err.problem, org_id: orgId })
    if (err.isOnlyThought) throw empty()
    if (err.problem === 'budget') throw refused('budget', 'The budget for this page is used up.')
    throw new ApiError('unavailable', 'The model did not answer. Try again.', { details: { reason: err.problem } })
  }
}
