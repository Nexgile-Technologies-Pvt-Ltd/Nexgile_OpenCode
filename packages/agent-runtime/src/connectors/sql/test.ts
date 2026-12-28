/**
 * The test of a connection to a database, before it is kept and whenever somebody asks. Each question has a line of its own, so that whoever
 * repairs it knows where to look: the network, the certificate, the account, or its rights.
 */
import { randomBytes } from 'node:crypto'
import { connect } from 'node:net'
import { ConnectionLost, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { WAKE_WITHIN_MS } from '../../contracts/index.ts'
import { networkFailure } from '../failure.ts'
import type { Around, Session } from './driver.ts'
import { SqlFailure } from './failure.ts'
import type { DatabaseSecret } from './secret.ts'
import type { SqlSettings } from './settings.ts'
import { howToRead, refusalOf, systemOf, type DatabaseSystem } from './systems.ts'

/** `reached`: the server answers. `no_write`: it refused to make a table, and the account has no right to change anything. */
export const TEST_QUESTIONS = ['reached', 'certificate', 'sign_in', 'can_read', 'no_write'] as const
export type TestQuestion = (typeof TEST_QUESTIONS)[number]

export interface TestStep {
  question: TestQuestion
  /** `not_tested`: a step before it failed, or it does not apply. */
  state: 'yes' | 'no' | 'not_tested'
  /** The code of the failure, as a read would have it. */
  code?: string
  message: string
}

export interface ConnectionTest {
  /** Every question that was asked has the right answer. Only then a page keeps the connection. */
  ok: boolean
  /** For example `Oracle 19.24`, or null when nobody got so far. */
  version: string | null
  steps: TestStep[]
  warnings: string[]
  /** Nothing was asked, because the settings or the secret are not right: why. */
  code?: string
  message?: string
}

const TEST_MS = 15_000
const REACH_MS = 5_000

const NOT_TESTED: Record<TestQuestion, string> = {
  reached: 'Does the server answer? Not tested yet.',
  certificate: 'Is the certificate right? Not tested yet.',
  sign_in: 'Does the server take the account? Not tested yet.',
  can_read: 'Can it read? Not tested yet.',
  no_write: 'Can it only read? Not tested yet.',
}

/** Which question a failure while connecting answers with no. */
const FAILED_AT: Record<string, TestQuestion> = { not_trusted: 'certificate', not_encrypted: 'certificate', no_login: 'sign_in' }

export async function testConnection(settings: SqlSettings, secret: DatabaseSecret, around: Around): Promise<ConnectionTest> {
  const system = systemOf(settings)
  const steps = new Map<TestQuestion, TestStep>()
  const set = (question: TestQuestion, state: TestStep['state'], message: string, code?: string) => steps.set(question, { question, state, message, ...(code !== undefined && { code }) })
  let version: string | null = null
  let warnings: string[] = []
  const result = (): ConnectionTest => ({ ok: TEST_QUESTIONS.every((question) => steps.get(question)?.state === 'yes' || (question === 'certificate' && settings.tls === 'off')), version, warnings, steps: TEST_QUESTIONS.map((question) => steps.get(question) ?? { question, state: 'not_tested', message: NOT_TESTED[question] }) })

  const testMs = TEST_MS + (system.inCloud ? WAKE_WITHIN_MS : 0)
  const signal = AbortSignal.timeout(testMs)
  const reached = await (system.inCloud ? reachOverHttp(system.inCloud.addressOf(settings), around.fetch) : reach(settings.host, system.portOf(settings)))
  if (typeof reached === 'string') {
    set('reached', 'no', `The server does not answer (${reached}).`, 'not_reachable')
    return result()
  }
  set('reached', 'yes', `The server answers in ${reached} ms.`)
  let session: Session
  try {
    session = await system.open(settings, secret, signal, around)
  } catch (error) {
    const failure = failureIn(error, testMs)
    const at = FAILED_AT[failure.code] ?? (settings.tls === 'off' ? 'sign_in' : 'certificate')
    if (at === 'sign_in') certificateIsRight()
    set(at, 'no', failure.message, failure.code)
    return result()
  }
  function certificateIsRight(): void {
    if (settings.tls === 'off') set('certificate', 'not_tested', 'The connection is not encrypted ("tls: off"). This is only for a database on the same machine.')
    else set('certificate', 'yes', 'The certificate is right.')
  }
  certificateIsRight()
  set('sign_in', 'yes', 'The server takes the account.')
  try {
    const report = await session.inspect(signal)
    version = report.version
    warnings = report.warnings
    if (report.refusal !== null) {
      set('no_write', 'no', report.refusal, 'too_many_rights')
      return result()
    }
    set('can_read', 'yes', await canRead(session, system, signal))
    // the name says whose table it is, should the connection break before it is taken away again
    const table = `nexgile_write_test_${randomBytes(4).toString('hex')}`
    const canWrite = await session.tryToWrite(table, signal)
    const change = canWrite ? `it could make the table ${table}, which was taken away again` : report.canChange
    if (change === null) set('no_write', 'yes', 'It can only read. The server refused to make a table.')
    else set('no_write', 'no', refusalOf(settings, { ...report, canChange: change }) ?? `The account can change something (${change}). ${howToRead(settings)}`, 'too_many_rights')
  } catch (error) {
    const failure = failureIn(error, testMs)
    set(steps.has('can_read') ? 'no_write' : 'can_read', 'no', failure.message, failure.code)
  } finally {
    session.destroy()
  }
  return result()
}

async function canRead(session: Session, system: DatabaseSystem, signal: AbortSignal): Promise<string> {
  const tables = await system.reader({ query: (text, values) => session.catalog(text, values, signal) }, 'test').list()
  const count = tables.filter(({ readable }) => readable).length
  if (count === 0) throw new SqlFailure('refused', 'no_access', 'The account can read no table yet. Give it the right to read those that agents may see ("grant select").')
  return `It can read ${count === 1 ? 'one table' : `${count.toLocaleString('en-US')} tables and views`}.`
}

function failureIn(error: unknown, testMs: number): { code: string; message: string } {
  if (error instanceof SqlFailure) return error
  if (error instanceof ConnectionLost) return { code: 'connection_lost', message: error.message }
  if (error instanceof SqlFailed) return { code: 'failed', message: `The database could not say what is in it (code ${error.code}).` }
  if (error instanceof Error && error.name === 'TimeoutError') return { code: 'timeout', message: `The database did not answer within ${testMs / 1000} seconds.` }
  throw error
}

/** Milliseconds until something answers there, whatever it says to somebody who is not signed in. A certificate that is not right has a line of its own. */
async function reachOverHttp(address: string, fetch: Around['fetch']): Promise<number | string> {
  const begin = performance.now()
  try {
    const answer = await fetch(address, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(REACH_MS) })
    await answer.body?.cancel()
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') return `no answer in ${REACH_MS / 1000} seconds`
    const { code, message } = networkFailure(error, 'The server')
    if (code !== 'not_trusted') return message
  }
  return Math.max(1, Math.round(performance.now() - begin))
}

/** Milliseconds until the server takes a connection, or why it does not. */
function reach(host: string, port: number): Promise<number | string> {
  return new Promise((resolve) => {
    const begin = performance.now()
    const socket = connect({ host, port })
    const end = (answer: number | string) => {
      socket.destroy()
      resolve(answer)
    }
    socket.setTimeout(REACH_MS, () => end(`no answer in ${REACH_MS / 1000} seconds`))
    socket.once('connect', () => end(Math.max(1, Math.round(performance.now() - begin))))
    socket.once('error', (error: NodeJS.ErrnoException) => end(error.code === 'ENOTFOUND' ? 'the name of the machine is not known' : (error.code ?? 'no connection')))
  })
}
