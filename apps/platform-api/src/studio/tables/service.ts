/**
 * Asks a connected Runtime what is in a test database (DAT-4, docs/agents/questions.md). It is an order like the tests of a draft
 * (`../runtimes/orders.ts`): Studio has no way to a database of a customer and no model, and the password stays in the customer's network.
 *
 * Drafts change nothing: they come back to the person, who takes them into the map (`studio.map.drafts`). Results of a check go into the map
 * with the answer of the Runtime, as `studio.map.checks` would take them, so that a known answer that is wrong shows also when nobody waits.
 */
import { databasesOf as databasesIn } from '@nexgile/agent-ontology/checks'
import { entryKey, keyOf, type EntryContent } from '@nexgile/agent-ontology/entry'
import { TablesChecked, TablesDrafted, TablesListed, type EntryToCheck, type StudioLinkAnswer, type StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_TABLES_LIMITS as L, StudioMapChecks, type StudioMapChecked, type StudioTablesAsk, type StudioTablesPlaces, type StudioTablesWork, type StudioTablesWorkKind } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import { currentMap } from '../ontology/catch-up.ts'
import { putChecks } from '../ontology/checks.ts'
import { readEntries, type MapRow } from '../ontology/store.ts'
import { openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { makeOrder, ORDER_LABEL, readOrder, stopOrder, type OrderFailure, type OrderKeeper } from '../runtimes/orders.ts'
import { databasesOf, othersOf } from './places.ts'

export interface TablesEnv extends StudioEnv {
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

type TablesOrder = Extract<StudioLinkOrder, { do: 'tables' }>
type Head = Omit<StudioTablesWork, 'message' | 'result' | 'checked'>

const refuse = (reason: string, message: string): never => { throw new ApiError('conflict', message, { details: { reason } }) }
const noWork = () => new ApiError('not_found', 'There is no such work in this project.')

/** Why there is no result, when no answer came. */
const WHY: Partial<Record<OrderFailure, string>> = {
  not_taken: 'The Runtime did not take the work within 15 minutes. Look whether its program runs and reaches Studio, and start again.',
  lost: 'The program of the Runtime stopped while it worked, again and again. Its log says more.',
  key_taken_back: 'The Runtime was disconnected before the work was over.',
}

export async function tablesPlaces(env: TablesEnv, tx: OrgTx, userId: string, projectId: string): Promise<StudioTablesPlaces> {
  await openProject(tx, projectId)
  const databases = await databasesOf(env, tx)
  return { databases, others: await othersOf(tx, databases), last: await lastDraft(env, tx, userId, projectId) }
}

/** What was asked stands encrypted, so the last few are opened to find the draft among them. */
async function lastDraft(env: TablesEnv, tx: OrgTx, userId: string, projectId: string): Promise<StudioTablesPlaces['last']> {
  const rows = await tx.named('studio.tables.last')<{ id: string }>`
    select id from studio_runtime_orders where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'tables' and created_by = ${userId} and state <> 'stopped' and created_at > ${new Date(env.now() - L.lastHours * 3_600_000)}
    order by created_at desc, id desc limit 10`
  for (const { id } of rows) {
    const work = await workOf(env, tx, projectId, id)
    // null: it ran in a Runtime of a unit that they no longer see
    if (work?.do !== 'draft') continue
    const { message: _message, result: _result, checked: _checked, ...head } = work
    return head
  }
  return null
}

export async function tablesWork(env: TablesEnv, tx: OrgTx, projectId: string, id: string): Promise<StudioTablesWork> {
  await openProject(tx, projectId)
  const work = await workOf(env, tx, projectId, id)
  if (!work) throw noWork()
  return work
}

async function workOf(env: TablesEnv, tx: OrgTx, projectId: string, id: string): Promise<StudioTablesWork | null> {
  const found = await readOrder(env.decryptForOrg, tx, id)
  if (!found || found.order.projectId !== projectId || found.order.kind !== 'tables') return null
  const { order, answer } = found
  const [row] = await tx.named('studio.tables.asked')<{ runtime: string; person: string | null; asked: Uint8Array }>`
    select r.name as runtime, u.display_name as person, o.order_encrypted as asked
    from studio_runtime_orders o join studio_runtimes r on r.org_id = o.org_id and r.id = o.runtime_id left join users u on u.id = o.created_by where o.org_id = ${tx.orgId} and o.id = ${id}`
  const { connection, work } = JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label: ORDER_LABEL, id }, unpackEncrypted(new Uint8Array(row!.asked))))) as TablesOrder
  const head: Head = {
    id, do: work.do satisfies StudioTablesWorkKind, runtimeId: order.runtimeId, runtime: row!.runtime, area: order.area, connection, state: order.state === 'taken' ? 'running' : order.state,
    startedBy: person(order.createdBy, row!.person), startedAt: order.createdAt.toISOString(), endedAt: order.endedAt?.toISOString() ?? null,
  }
  const result = order.state === 'done' && answer && 'result' in answer ? (answer.result as Record<string, unknown>) : null
  return {
    ...head,
    message: order.state !== 'failed' ? null : answer && 'failed' in answer ? answer.message : (WHY[order.failed!] ?? 'The Runtime could not do this.'),
    result: work.do === 'check' ? null : result,
    checked: work.do === 'check' && result ? (result as unknown as StudioTablesWork['checked']) : null,
  }
}

export async function askTables(env: TablesEnv, tx: OrgTx, actor: StudioActor, projectId: string, asked: z.output<typeof StudioTablesAsk>): Promise<StudioTablesWork> {
  const project = await openProject(tx, projectId)
  const { runtimeId, area, connection } = asked
  const place = (await databasesOf(env, tx)).find((one) => one.runtimeId === runtimeId && one.area === area && one.connection === connection)
  // without a place: `makeOrder` says better what is wrong with the Runtime or its area
  if (place && asked.do === 'draft' && asked.model !== null && !place.models.some(({ role }) => role === asked.model)) {
    refuse('model_unknown', `The area "${area}" has no model for the role "${asked.model}". Its administrator names one in the settings of the Runtime.`)
  }
  let work: TablesOrder['work']
  if (asked.do === 'list') work = { do: 'list' }
  else if (asked.do === 'draft') work = { do: 'draft', tables: asked.tables, model: asked.model, examples: asked.examples }
  else {
    await currentMap(tx, project)
    work = { do: 'check', entries: toCheck(await readEntries(tx, projectId), connection, asked.entries && new Set(asked.entries.map(({ kind, id }) => entryKey(kind, id)))) }
  }
  const { orderId } = await makeOrder(env, tx, actor, { do: 'tables', runtimeId, projectId, version: project.version, area, connection, work })
  if (!place) refuse('no_database', `The area "${area}" of this Runtime has no connection "${connection}" that is marked for tests.`)
  return (await workOf(env, tx, projectId, orderId))!
}

/**
 * The entries of the map about the tables of this connection: the objects, the links between two of them, and their numbers. With `only`:
 * these, and the objects that they need.
 */
function toCheck(rows: readonly MapRow[], connection: string, only?: ReadonlySet<string>): EntryToCheck[] {
  const entries = rows.filter((row) => !row.removed).map(({ entry }) => entry)
  const objects = new Set(entries.filter(({ kind, content }) => kind === 'object' && databasesIn(content).includes(connection)).map(({ content }) => content.id))
  const objectsOf = ({ kind, content }: { kind: string; content: EntryContent }): unknown[] =>
    kind === 'object' ? [content.id] : kind === 'number' ? [content.object] : kind === 'link' ? [content.from, content.to].map((side) => (side as { object?: unknown } | undefined)?.object) : []
  const about = entries.filter((entry) => { const named = objectsOf(entry); return named.length > 0 && named.every((id) => typeof id === 'string' && objects.has(id)) })
  const wanted = only ? about.filter((entry) => only.has(keyOf(entry))) : about
  if (wanted.length === 0) refuse('nothing_to_check', only ? 'None of these entries is about a table of this connection.' : 'The map has no entry about a table of this connection.')
  const needed = new Set(wanted.flatMap((entry) => objectsOf(entry).map((id) => entryKey('object', String(id)))))
  const sent = about.filter((entry) => wanted.includes(entry) || needed.has(keyOf(entry)))
  if (sent.length > L.checked) throw new ApiError('limit_reached', `One check can be about at most ${L.checked} entries. Check them with "map check" on the command line, or fewer at once.`, { details: { limit: 'studio_tables_checked', max: L.checked } })
  return sent.map(({ kind, content }) => ({ kind: kind as EntryToCheck['kind'], id: content.id, content }))
}

export async function stopTables(env: TablesEnv, tx: OrgTx, actor: StudioActor, projectId: string, id: string): Promise<StudioTablesWork> {
  await tablesWork(env, tx, projectId, id)
  await stopOrder(env, tx, actor, id)
  return (await workOf(env, tx, projectId, id))!
}

const notReadable = (): StudioLinkAnswer => ({ failed: 'could_not_run', message: 'The Runtime asked the database and sent no result that Studio can read. Install a newer version of it.' })

export const tablesKeeper = (env: TablesEnv): OrderKeeper => async (tx, order, answer) => {
  if ('failed' in answer) return answer
  const found = (await forNobody(tx, () => workOf(env, tx, order.projectId, order.id)))!
  if (found.do !== 'check') {
    const read = (found.do === 'list' ? TablesListed : TablesDrafted).safeParse(answer.result)
    return read.success ? { result: read.data } : notReadable()
  }
  const read = TablesChecked.safeParse(answer.result)
  if (!read.success) return notReadable()
  const { at, entries } = read.data
  const none = { passed: 0, failed: 0, notKnown: 0, leftOut: 0, notTaken: [] } satisfies StudioMapChecked
  if (entries.length === 0) return { result: { ...none, asked: 0 } }
  const checks = StudioMapChecks.safeParse({ from: 'studio-tables', at: new Date(at).toISOString(), entries })
  if (!checks.success) return notReadable()
  // the person who asked for it, whose account can be gone by now
  const actor: StudioActor = { userId: order.createdBy, audit: { type: 'system', id: 'studio-link' }, meta: { requestId: null, ip: null, userAgent: null } }
  try {
    return { result: { ...(await putChecks(env, tx, actor, order.projectId, checks.data)), asked: entries.length } }
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    return { failed: 'could_not_run', message: `The database was asked, and what it said cannot be kept: ${error.message}` }
  }
}
