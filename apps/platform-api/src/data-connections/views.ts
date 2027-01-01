/** WIS-4 (#2366): the rows of the connections as the routes answer them. */
import type { OrgTx } from '@nexgile/db'
import type { DataBudget, DataConnection, DataLoad, DataQuestion, DataState, DataTable, DataTableEntry } from '@nexgile/platform-client'
import { DATA_LIMITS } from '@nexgile/platform-client'
import { isUnsaid } from './check.ts'
import { behindView, markOf } from './seen.ts'
import { callsOf, costOf, ofTheDay } from './steps.ts'
import * as store from './store.ts'
import { type OwnAccount, ownAccounts } from './own-accounts.ts'
import { placesNow, TRIED_EVERY_MS, workOfHour } from './turns-order.ts'
import { beforeQuestions, type LoadRow, loadsOf } from './turns-store.ts'

export function stateOf(row: Pick<store.ConnectionRow, 'system' | 'isPaused' | 'provenAt' | 'proof' | 'confirmed' | 'seen'>): DataState {
  const { isPaused, provenAt, proof, confirmed, seen } = row
  if (isPaused) return 'paused'
  if (!proof) return 'checking'
  // once somebody has said it, what is in it is read by the next check
  if (provenAt === null && isUnsaid(row, proof)) return confirmed === null ? 'confirm' : 'checking'
  if (provenAt === null || proof.steps.some(({ state }) => state === 'no')) return 'failing'
  return seen.schemas.length === 0 && seen.tables.length === 0 ? 'choose' : 'ready'
}

/** The same with what the relays say now: another machine behind the same name is not the one that somebody connected. */
export function stateNow(row: store.ConnectionRow, known: ReadonlyMap<string, store.RelayOf>): DataState {
  const relay = relayView(row, known)
  return !row.isPaused && (relay?.isChanged || relay?.isGone) ? 'failing' : stateOf(row)
}

/** Behind a relay: what is there now, beside what was chosen. */
function relayView({ relaySystemId, relayDigest }: store.ConnectionRow, known: ReadonlyMap<string, store.RelayOf>): DataConnection['relay'] {
  if (relaySystemId === null) return null
  const of = known.get(relaySystemId)
  return { systemId: relaySystemId, name: of?.name ?? null, isChanged: of !== undefined && of.digest !== relayDigest, isGone: of?.isGone ?? true, kind: of?.kind ?? 'tcp', signsIn: of?.signsIn ?? false }
}

export interface Viewer extends store.Asker {
  /** A person, who can ask. A program of the organisation only reads. */
  isPerson: boolean
}

const myAccountView = (account: OwnAccount | undefined): DataConnection['myAccount'] => (account ? { account: account.account, isEnded: account.isEnded, setAt: account.setAt.toISOString() } : null)

/** ACR-9: how a source is now. Who asks there, and how much, is for whoever looks after it. */
export function loadView(load: LoadRow | undefined, { atOnce }: Pick<DataBudget, 'atOnce'>, manages: boolean, now = Date.now()): DataLoad {
  const { awaySince = null, triedAt = null, slowSince = null, slowTimes = null, work = null, running = 0, waiting = 0 } = load ?? {}
  return {
    away: awaySince && { since: awaySince.toISOString(), nextAt: new Date(Math.max(now, (triedAt ?? awaySince).getTime() + TRIED_EVERY_MS)).toISOString() },
    slow: slowSince && slowTimes !== null ? { since: slowSince.toISOString(), times: Math.max(1, slowTimes), atOnce: placesNow(atOnce, true) } : null,
    running: manages ? running : null, waiting: manages ? waiting : null, hourMinutes: manages ? Math.round(workOfHour(work ?? {}, now) / 6_000) / 10 : null,
  }
}

/** `isOfAll`: everybody has a budget together (`cloud.company_map`). */
export async function connectionViews(tx: OrgTx, rows: readonly store.ConnectionRow[], { userId, manages, isPerson }: Viewer, at: Date, isOfAll: boolean): Promise<DataConnection[]> {
  const ids = rows.map(({ id }) => id)
  const loads = isOfAll ? await loadsOf(tx, ids) : null
  const people = manages ? await store.peopleOf(tx, ids) : new Map<string, Array<{ id: string; name: string | null }>>()
  const today = userId === null ? new Map<string, { bytes: number }>() : await store.readToday(tx, ids, userId, at)
  const withOwn = userId === null ? [] : rows.filter(({ rowRules }) => rowRules.by === 'own_account').map(({ id }) => id)
  const accounts = withOwn.length === 0 ? new Map<string, OwnAccount>() : await ownAccounts(tx, withOwn, userId!)
  const relays = await store.relaysOf(tx, rows.flatMap(({ relaySystemId }) => relaySystemId ?? []))
  return rows.map((row) => ({ row, relay: relayView(row, relays) })).map(({ row, relay }) => ({
    id: row.id, name: row.name, about: row.about, system: row.system, state: stateNow(row, relays), account: manages ? row.account : null, settings: manages ? { ...row.settings, sign_in: row.way } : null,
    relay: manages ? relay : null,
    isChecking: row.checkId !== null, secretSetAt: manages ? (row.secretSetAt?.toISOString() ?? null) : null,
    // who asks sees that it was shown, and not what the server said about its address and its account
    proof: row.proof && (manages ? row.proof : { ...row.proof, version: null, warnings: [], steps: row.proof.steps.map((step) => ({ ...step, message: '' })) }),
    seen: row.seen, hidden: row.hidden, trustedViews: manages ? row.trustedViews : [], limits: row.limits, calls: row.calls && { question: row.calls.question, day: row.calls.day, today: manages ? store.callsOn(row, at) : null },
    budget: loads && row.budget, load: loads && loadView(loads.get(row.id), row.budget, manages),
    confirmed: manages && row.confirmed ? { by: row.confirmed.by, at: new Date(row.confirmed.at).toISOString() } : null, price: row.price, audience: row.audience, people: people.get(row.id) ?? [],
    rows: manages ? row.rowRules : { by: row.rowRules.by, tables: [] }, myAccount: myAccountView(accounts.get(row.id)), accountWay: row.rowRules.by === 'own_account' ? row.way : null,
    catalogue: row.catalogueAt && { at: row.catalogueAt.toISOString(), tables: manages ? row.tables : row.tablesSeen, isCut: row.catalogueIsCut, toLookAt: manages ? row.toLookAt : 0, rowsNotSet: manages ? row.rowsNotSet : 0 },
    myDayBytes: ofTheDay(today.get(row.id)?.bytes ?? 0, { ...row, manages }), version: row.version, createdBy: row.createdBy, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), may: { manage: manages && isPerson, ask: isPerson },
  }))
}

export const entryView = ({ schema, name, kind, about, rows, columns, hidden, state }: store.TableEntryRow): DataTableEntry => ({ schema, name, kind, about, rows, columns, hidden, state })

export async function tableView(tx: OrgTx, connectionId: string, row: store.TableRow, manages: boolean): Promise<DataTable> {
  const { schema, name, kind, about, rows, state, lost } = row
  const columns = row.columns.slice(0, DATA_LIMITS.columns).map(({ name: column, type, about: said }) => ({ name: column, type, about: said, shown: row.hidden[column] ?? ('all' as const) }))
  const view = manages && kind === 'view' ? { definition: row.definition, uses: state === 'look_at_view' ? await behind(tx, connectionId, row) : [], mark: markOf(row) } : null
  return { schema, name, kind, about, rows: manages || state !== 'own_rows' ? rows : null, columns, hidden: Object.keys(row.hidden).length, state, lost: manages ? lost : [], view }
}
async function behind(tx: OrgTx, connectionId: string, row: store.TableRow) {
  const all = await store.allTables(tx, connectionId)
  return behindView(row, all, new Map(all.map((table) => [`${table.schema}\0${table.name}`, table]))).slice(0, 200)
}

/** What an answer has to do with the rows of its person is for them and for whoever looks after the connection. Others in the workspace read that it was asked. */
export const questionView = (row: store.QuestionRow, { manages, userId }: store.Asker, isShort = false, before: ReadonlyMap<string, number> = NOBODY_WAITS): DataQuestion => ({
  ...questionParts(row, isShort), ...costOf(row, manages), calls: callsOf(row, manages), before: row.state === 'running' ? (before.get(row.id) ?? null) : null,
  ...(row.ownRows && !manages && (userId === null || row.person.id !== userId) ? { message: null, rows: null, statedBytes: null, readBytes: null, usd: null, calls: null, ms: null } : {}),
})
const NOBODY_WAITS: ReadonlyMap<string, number> = new Map()
/** ACR-9: how many others come before those of them that wait for their turn. */
export const beforeThese = (tx: OrgTx, rows: readonly store.QuestionRow[]): Promise<Map<string, number>> => beforeQuestions(tx, rows.filter(({ state }) => state === 'running').map(({ id }) => id))
const questionParts = (row: store.QuestionRow, isShort: boolean): Omit<DataQuestion, 'before'> => ({
  id: row.id, connection: { id: row.isThere ? row.connectionId : null, name: row.connectionName }, title: row.title, statement: isShort && row.statement.length > DATA_LIMITS.statementInListChars ? `${row.statement.slice(0, DATA_LIMITS.statementInListChars)} …` : row.statement,
  state: row.state, reason: row.reason, message: row.message, person: row.person.id === null ? { id: null, name: null } : row.person, workspace: row.workspace, sessionId: row.sessionId, tables: row.tables.slice(0, 200), rows: row.rows,
  statedBytes: row.statedBytes, readBytes: row.readBytes, usd: row.usd, calls: row.calls, ms: row.ms, at: row.at.toISOString(),
})
