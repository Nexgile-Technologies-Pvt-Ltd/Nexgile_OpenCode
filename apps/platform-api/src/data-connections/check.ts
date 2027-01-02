/**
 * WIS-4 (#2366): the check of a connection. It goes there as a question does, looks whether the account can only read by trying to make a table, and reads what
 * is in the database. Only after a check that has shown it, somebody can ask. It is done when a connection is made or gets another place, when somebody presses
 * **Check**, and once a day.
 */
import type { OrgTx } from '@nexgile/db'
import { type DataProof, isDataApp } from '@nexgile/platform-client'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { ConnectionLost, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { keepContents, readContents } from './catalogue.ts'
import { type DataEnv, isThere, openPlace } from './env.ts'
import { saidWithCheck, whatIsHidden } from './hides.ts'
import { isOnTheWay } from './reasons.ts'
import { isAskedState, keyOf, whatIsSeen } from './seen.ts'
import { allTables, type ConnectionRow, checkEnds, checkGoesOn, connectionById, lockConnection, orderCheck } from './store.ts'
import type { Turned } from './sessions.ts'
import { type HowItWas, NoTurn, type Turn } from './turns.ts'

export const CHECK_JOB = 'data.check'
/** A check that nobody works on for so long is ordered again (jobs.ts). A warehouse can take a minute to wake, and one with many tables some more to say them. */
export const CHECK_WITHIN_MS = 5 * 60_000
const AGAIN_MS = 24 * 3600_000
/**
 * PRV-4: after one that was not right it is looked again by itself, after 1, 4 and 16 minutes and then every hour. Somebody who repaired it there has nothing to press here, and an account that is
 * refused is not locked by us: where wrong passwords are counted, five to ten of them within half an hour are mostly too many.
 */
const SOON = { first: 60_000, times: 4, most: 3600_000 }
/** ACR-9: so long it waits for its turn among those who ask the source, also while that is away. After that it is ordered again. */
const TURN_MS = 2 * 60_000
/** One question for the list of what is in it takes no longer. */
const LIST_MS = 65_000

/** In the transaction that made the connection, or changed its place. Another check that runs counts no more. `isProgram`: nobody waits for it, as for the one of every day. */
export async function beginCheck(env: Pick<DataEnv, 'queue' | 'now'>, tx: OrgTx, connectionId: string, isProgram = false): Promise<void> {
  const checkId = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await orderCheck(tx, connectionId, checkId, new Date(at.getTime() + CHECK_WITHIN_MS))
  await env.queue.enqueue({ kind: CHECK_JOB, orgId: tx.orgId, payload: { connectionId, checkId, ...(isProgram && { isProgram }) }, runAt: at, dedupeKey: `data-check:${checkId}`, maxAttempts: 3 }, tx)
}

/** What the account was asked, in the words of the check. */
const proofOf = (found: Awaited<ReturnType<DataEnv['sessions']['test']>>, at: Date): DataProof => ({
  at: at.toISOString(), onlyReads: found.steps.some(({ question, state }) => question === 'no_write' && state === 'yes'), version: found.version?.slice(0, 200) ?? null,
  steps: found.steps.map(({ question, state, code, message }) => ({ name: question, state, code: code?.slice(0, 60) ?? null, message: message.slice(0, 2_000) })), warnings: found.warnings.slice(0, 20).map((line) => line.slice(0, 1_000)),
})
/** The tables could not be read, although the account may: said at the step that says how many there are. */
const withoutTables = (proof: DataProof, message: string): DataProof => ({ ...proof, steps: proof.steps.map((step) => (step.name === 'can_read' ? { ...step, state: 'no', code: 'no_list', message: message.slice(0, 2_000) } : step)) })

/** ACR-8: everything works, and the system does not tell whether its account may change something. Somebody has to look there and say it. */
export const isUnsaid = ({ system }: Pick<ConnectionRow, 'system'>, { steps }: Pick<DataProof, 'steps'>): boolean => isDataApp(system) && steps.every(({ state }) => state !== 'no') && steps.some(({ name, state }) => name === 'no_write' && state === 'not_tested')

/** Whether the account can only read, by the check, or by the word of somebody where the system does not tell it. Null: nobody can say it, because it got no answer. */
function isProven(row: Pick<ConnectionRow, 'system' | 'confirmed'>, proof: DataProof): boolean | null {
  const { steps, onlyReads } = proof
  if (onlyReads) return true
  if (isUnsaid(row, proof)) return row.confirmed !== null
  const stopped = steps.find(({ state }) => state === 'no')
  // the database refuses the account, or lets it do too much. The rest is the way there, which can be better in a minute
  return stopped?.name === 'no_write' || stopped?.code === 'no_access' || isRefused(proof) ? false : null
}
/** The account itself was refused. A line that is cut while it signs in, as by a load balancer before a database that starts again, is the way there, although it is said at the same step. */
export const isRefused = ({ steps }: Pick<DataProof, 'steps'>): boolean => steps.some(({ name, state, code }) => name === 'sign_in' && state === 'no' && !isOnTheWay(code))
export const isGood = ({ steps }: Pick<DataProof, 'steps'>): boolean => steps.every(({ state }) => state !== 'no')

/**
 * When it is looked again. `before`: the connection as the check found it. `isLess`: a table that people could ask is not there any more. Then the check is right, and the table can be back in a
 * moment, when somebody gives the account its right back or a load of the night is through: so it is looked again as after one that was not right, and ever more seldom until it is once a day.
 */
function pauseAfter(proof: DataProof, before: Pick<ConnectionRow, 'proof' | 'nextCheckAt'>, isLess: boolean): number {
  const was = before.proof && before.nextCheckAt && isGood(before.proof) === isGood(proof) ? before.nextCheckAt.getTime() - Date.parse(before.proof.at) : null
  const longer = (was ?? 0) * SOON.times
  if (isGood(proof)) return was !== null && was < AGAIN_MS ? Math.min(AGAIN_MS, Math.max(SOON.first, longer)) : isLess ? SOON.first : AGAIN_MS
  // each of these makes a table there and takes it away again
  if (proof.steps.some(({ name, state }) => name === 'no_write' && state === 'no')) return SOON.most
  return Math.min(SOON.most, Math.max(SOON.first, longer))
}

/** Does the check that was ordered. True: it has ended, whatever it found. False: another one took its place, or its turn at the source did not come, and it is ordered again. */
export async function check(env: DataEnv, orgId: string, connectionId: string, checkId: string, signal: AbortSignal, isProgram = false): Promise<boolean> {
  const row = await env.db.withOrg(orgId, (tx) => checkGoesOn(tx, connectionId, checkId, new Date(env.now() + CHECK_WITHIN_MS)), { name: 'data.check' })
  if (!row || !isThere(env, orgId, row)) return false
  let turn: Turn
  try {
    turn = await env.turns.take({ orgId, connectionId, id: Bun.randomUUIDv7(), userId: null, isProgram, limitMs: LIST_MS, waitMs: TURN_MS, waitsWhileAway: true }, signal)
  } catch (error) {
    if (error instanceof NoTurn) return false
    throw error
  }
  const open = { ...openPlace(env, orgId, row), turn }
  // a session of before could go on with rights that the account has no more
  env.sessions.forget(orgId, connectionId)
  let how: HowItWas = null
  let contents: Awaited<ReturnType<typeof readContents>> | null = null
  let proof: DataProof
  try {
    proof = await tested(env, open)
    // a database that refuses the account did answer: whoever gives the account its right back there, and looks again, does not wait for the next try
    how = !isRefused(proof) && proof.steps.some(({ name, state }) => state === 'no' && (name === 'reached' || name === 'certificate' || name === 'sign_in')) ? 'away' : 'there'
    if (isProven(row, proof)) {
      try {
        contents = await readContents(env.sessions, open, AbortSignal.any([signal, AbortSignal.timeout(CHECK_WITHIN_MS - TURN_MS - 60_000)]))
        const standings = whatIsSeen(contents.tables, row)
        const stateOf = (table: { schema: string; name: string }) => standings.get(keyOf(table))!.state
        const isAsked = Object.groupBy(contents.tables, (table) => (isAskedState(stateOf(table)) ? 'yes' : 'no'))
        const sorted = [...(isAsked.yes ?? []), ...(isAsked.no ?? [])]
        const hides = await whatIsHidden(env, open, sorted, signal)
        contents = { ...contents, tables: contents.tables.map((table) => ({ ...table, hides: hides.get(table) ?? null })) }
        // while nobody has chosen what may be asked, it can be any of them
        const rows = saidWithCheck((isAsked.yes ?? sorted).map((table) => ({ ...table, hides: hides.get(table), isMeant: row.rowRules.by !== 'everyone' && stateOf(table) === 'own_rows' })))
        proof = { ...proof, warnings: [...proof.warnings, ...rows.map((line) => line.slice(0, 1_000))].slice(0, 20) }
      } catch (error) {
        signal.throwIfAborted()
        proof = withoutTables(proof, messageOf(error))
      }
    }
  } finally {
    turn.give(how)
  }
  const at = new Date(env.now())
  const isRight = isGood(proof)
  return env.db.withOrg(orgId, async (tx) => {
    await lockConnection(tx, connectionId)
    const now = await connectionById(tx, connectionId)
    if (!now) return false
    const isLess = contents !== null && !contents.isCut && (await hasLess(tx, connectionId, contents))
    if (!(await checkEnds(tx, connectionId, checkId, { proof, isProven: isProven(now, proof), at, next: new Date(at.getTime() + pauseAfter(proof, now, isLess)) }))) return false
    // what somebody chose meanwhile counts
    if (contents) await keepContents(tx, connectionId, contents, now, at)
    if (said(now) !== said({ proof })) await env.audit.record({ action: 'data.connection_checked', orgId, actor: { type: 'system', id: null }, target: { type: 'data_connection', id: connectionId }, outcome: isRight ? 'success' : 'failure', details: { connection: now.name, only_reads: proof.onlyReads, problem: proof.steps.find(({ state }) => state === 'no')?.code ?? null } }, tx)
    return true
  }, { name: 'data.checked' })
}
async function hasLess(tx: OrgTx, connectionId: string, { tables }: Awaited<ReturnType<typeof readContents>>): Promise<boolean> {
  const there = new Set(tables.map(({ schema, name }) => JSON.stringify([schema, name])))
  return (await allTables(tx, connectionId)).some(({ schema, name, state }) => state !== 'not_chosen' && !there.has(JSON.stringify([schema, name])))
}
/** What of a check is news: not the time, and not how many milliseconds the server took. */
const said = ({ proof }: Pick<ConnectionRow, 'proof'>): string => (proof ? JSON.stringify([proof.onlyReads, proof.steps.map(({ state, code }) => [state, code])]) : '')

async function tested(env: DataEnv, open: Turned): Promise<DataProof> {
  const at = new Date(env.now())
  try {
    return proofOf(await env.sessions.test(open), at)
  } catch (error) {
    // the secret cannot be used as it is
    if (!(error instanceof SqlFailure)) throw error
    return { at: at.toISOString(), onlyReads: false, version: null, warnings: [], steps: [{ name: 'sign_in', state: 'no', code: error.code, message: error.message.slice(0, 2_000) }] }
  }
}

const messageOf = (error: unknown): string => {
  if (error instanceof SqlFailure || error instanceof ConnectionLost) return error.message
  if (error instanceof SqlFailed) return `The database could not say what is in it (code ${error.code}).`
  if (error instanceof Error && error.name === 'TimeoutError') return 'The database did not say in time what is in it.'
  throw error
}
