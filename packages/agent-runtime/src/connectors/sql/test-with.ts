/**
 * The test of a connection to a database, before it is kept and whenever somebody asks. Each question has a line of its own, so that whoever
 * repairs it knows where to look: the network, the certificate, the account, or its rights.
 */
import { randomBytes } from 'node:crypto'
import { connect } from 'node:net'
import { ConnectionLost, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { type ConnectionTest, type OldOne, type Said, saidNo, type TestQuestion, TestSheet, WAKE_WITHIN_MS, withOldOne } from '../../contracts/index.ts'
import { networkFailure } from '../failure.ts'
import type { Around, Session } from './driver.ts'
import { askingWith } from './asking.ts'
import { NoProof, SqlFailure } from './failure.ts'
import type { DatabaseSecret } from './secret.ts'
import { isApp, isOfDocuments, type SqlSettings } from './settings.ts'
import { type DatabaseSystem, howToReadWith, refusalWith } from './system.ts'

const TEST_MS = 15_000
const REACH_MS = 5_000

/** Which question a failure while connecting answers with no. */
const FAILED_AT: Record<string, TestQuestion> = { not_trusted: 'certificate', not_encrypted: 'certificate', no_login: 'sign_in' }

/** `old`: how the secret does that goes on beside this one. It is asked only when the database refuses this one. `mayWrite`: it tries to make a table. */
export async function testWith(system: DatabaseSystem, settings: SqlSettings, secret: DatabaseSecret, around: Around, { old = null, mayWrite = true }: { old?: (() => Promise<OldOne>) | null; mayWrite?: boolean } = {}): Promise<ConnectionTest> {
  const sheet = new TestSheet()
  const set = (question: TestQuestion, state: Said['state'], message: string, code?: string, facts: Pick<Said, 'ms' | 'count'> = {}) => sheet.set(question, { state, message, ...(code !== undefined && { code }), ...facts })
  let version: string | null = null
  let warnings: string[] = []
  const result = (): ConnectionTest => sheet.result({ version, warnings })

  const testMs = TEST_MS + (system.inCloud ? WAKE_WITHIN_MS : 0)
  const signal = AbortSignal.timeout(testMs)
  const reached = await (system.addressOf ? reachOverHttp(system.addressOf(settings), around.fetch) : reach(system.machineOf?.(settings) ?? { host: settings.host!, port: system.portOf(settings) }, around))
  if (reached instanceof SqlFailure) {
    set('reached', 'no', reached.message, reached.code)
    return result()
  }
  if (typeof reached === 'string') {
    set('reached', 'no', `The server does not answer (${reached}).`, 'not_reachable')
    return result()
  }
  set('reached', 'yes', `The server answers in ${reached} ms.`, undefined, { ms: reached })
  let session: Session
  try {
    session = await system.open(settings, secret, signal, around)
  } catch (error) {
    const failure = failureIn(error, testMs)
    // the database was not asked, so nobody has seen its certificate
    const isBefore = error instanceof NoProof
    const at = isBefore ? 'sign_in' : (FAILED_AT[failure.code] ?? (settings.tls === 'off' ? 'sign_in' : 'certificate'))
    if (at === 'sign_in' && !isBefore) certificateIsRight()
    const said = saidNo(failure)
    const before = at === 'sign_in' && old ? await old() : null
    sheet.set(at, before ? withOldOne(said, before) : said)
    return { ...result(), ...(before && { old: before }) }
  }
  function certificateIsRight(): void {
    if (settings.tls === 'off') set('certificate', 'not_tested', 'The connection is not encrypted ("tls: off"). This is only for a database on the same machine.')
    else set('certificate', 'yes', 'The certificate is right.')
  }
  certificateIsRight()
  set('sign_in', 'yes', 'The server takes the account.')
  try {
    const report = await session.inspect(signal, true)
    version = report.version
    warnings = report.warnings
    if (report.refusal !== null) {
      set('no_write', 'no', report.refusal, 'too_many_rights')
      return result()
    }
    const count = await tablesIn(session, system, settings, signal)
    set('can_read', 'yes', `It can read ${count === 1 ? 'one table' : `${count.toLocaleString('en-US')} tables and views`}.`, undefined, { count })
    if (!mayWrite) return result()
    // the name says whose table it is, should the connection break before it is taken away again
    const table = `nexgile_write_test_${randomBytes(4).toString('hex')}`
    // a database of documents names every right itself, and an account that can make a table there cannot always take it away again
    const canWrite = isOfDocuments(settings) && report.canChange !== null ? false : await session.tryToWrite(table, signal)
    const change = canWrite ? `it could make the table ${table}, which was taken away again` : report.canChange
    // nothing is ever tried there: the system itself says what the account may do
    if (change === null && report.isUnproven) set('no_write', 'not_tested', `${system.title} does not say whether the account may change something. Nothing of this connection can send a change.`)
    else if (change === null) set('no_write', 'yes', isApp(settings.system) ? `${system.title} says that the account has no right to change anything.` : 'It can only read. The server refused to make a table.')
    else if (canWrite && report.canChange === null && system.whenNothingIsChecked) set('no_write', 'no', `The account has only rights to read, and still ${change}. ${system.whenNothingIsChecked}`, 'too_many_rights')
    else set('no_write', 'no', refusalWith(system, settings, { ...report, canChange: change }) ?? `The account can change something (${change}). ${howToReadWith(system, settings)}`, 'too_many_rights')
  } catch (error) {
    const failure = failureIn(error, testMs)
    set(sheet.of('can_read') ? 'no_write' : 'can_read', 'no', failure.message, failure.code)
  } finally {
    session.destroy()
  }
  return result()
}

/** How many the account can read. None at all is a mistake in its rights. */
async function tablesIn(session: Session, system: DatabaseSystem, settings: SqlSettings, signal: AbortSignal): Promise<number> {
  const tables = await system.reader(askingWith(session, system.title, signal), 'test').list()
  const count = tables.filter(({ readable }) => readable).length
  if (count === 0) throw new SqlFailure('refused', 'no_access', system.inCloud || isOfDocuments(settings) ? `The account finds no table that it can read. ${howToReadWith(system, settings)}` : 'The account can read no table yet. Give it the right to read those that agents may see ("grant select").')
  return count
}

/** Whether the database takes a secret at all: for the one that goes on beside a new one. */
export async function takesSecretWith(system: DatabaseSystem, settings: SqlSettings, secret: DatabaseSecret, around: Around): Promise<boolean> {
  try {
    const session = await system.open(settings, secret, AbortSignal.timeout(TEST_MS + (system.inCloud ? WAKE_WITHIN_MS : 0)), around)
    session.destroy()
    return true
  } catch (error) {
    if (error instanceof SqlFailure) return error.code !== 'no_login'
    if (error instanceof Error && (error.name === 'TimeoutError' || error instanceof ConnectionLost)) return true
    throw error
  }
}

function failureIn(error: unknown, testMs: number): { code: string; message: string } {
  if (error instanceof SqlFailure) return error
  if (error instanceof ConnectionLost) return { code: 'connection_lost', message: error.message }
  if (error instanceof SqlFailed) return { code: 'failed', message: `The database could not say what is in it (code ${error.code}).` }
  if (error instanceof Error && error.name === 'TimeoutError') return { code: 'timeout', message: `The database did not answer within ${testMs / 1000} seconds.` }
  throw error
}

/** Milliseconds until something answers there, whatever it says to somebody who is not signed in. A certificate that is not right has a line of its own. */
async function reachOverHttp(address: string, fetch: Around['fetch']): Promise<number | string | SqlFailure> {
  const begin = performance.now()
  try {
    const answer = await fetch(address, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(REACH_MS) })
    await answer.body?.cancel()
  } catch (error) {
    // the way there was refused on this side
    if (error instanceof SqlFailure) return error
    if (error instanceof Error && error.name === 'TimeoutError') return `no answer in ${REACH_MS / 1000} seconds`
    const { code, message } = networkFailure(error, 'The server')
    if (code !== 'not_trusted') return message
  }
  return Math.max(1, Math.round(performance.now() - begin))
}

/** Milliseconds until the server takes a connection, or why it does not. */
async function reach(machine: { host: string; port: number } | Promise<{ host: string; port: number }>, { connect: line }: Around): Promise<number | string | SqlFailure> {
  const place = await Promise.resolve(machine).catch(codeOf)
  if (typeof place === 'string') return place
  if (line) {
    const begin = performance.now()
    const signal = AbortSignal.timeout(REACH_MS)
    return line(place, signal).then((socket) => (socket.destroy(), Math.max(1, Math.round(performance.now() - begin))), (error: NodeJS.ErrnoException) => {
      if (error instanceof SqlFailure) return error
      return signal.aborted ? `no answer in ${REACH_MS / 1000} seconds` : codeOf(error)
    })
  }
  return new Promise((resolve) => {
    const begin = performance.now()
    const socket = connect(place)
    const end = (answer: number | string) => {
      socket.destroy()
      resolve(answer)
    }
    socket.setTimeout(REACH_MS, () => end(`no answer in ${REACH_MS / 1000} seconds`))
    socket.once('connect', () => end(Math.max(1, Math.round(performance.now() - begin))))
    socket.once('error', (error: NodeJS.ErrnoException) => end(codeOf(error)))
  })
}
const codeOf = ({ code }: NodeJS.ErrnoException): string => (code === 'ENOTFOUND' || code === 'ENODATA' ? 'the name of the machine is not known' : (code ?? 'no connection'))
