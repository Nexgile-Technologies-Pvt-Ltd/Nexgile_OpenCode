/**
 * What an administrator does with the check of a ready connection (RDY-3, docs/agents/check-a-connection.md): begins it, looks how it goes, stops it, answers
 * what it asks, and lets it take away once more what is left. Whoever works on it is the `Checker`.
 */
import { NO_ACCOUNT, reportText, testText, waitsFor } from '@nexgile/agent-connectors/proof'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import type { Clock, Stops } from '../contracts/index.ts'
import { keyNotHere } from '../keys/not-here.ts'
import { addAreaEvent, type RuntimeKeys } from '../record/index.ts'
import { answerConnectionCheck, type AreaTx, beginConnectionCheck, cleanUpConnectionCheck, type ConnectionCheckRow, getConnectionCheck, holdArea, holdConnectionCheck, stopConnectionCheck, type Store } from '../store/index.ts'
import type { Checker, ToCheck } from './checker.ts'
import { type CheckNow, type KeptOfCheck, type Left, openKept, type Question, sealKept, type WhyEnded } from './kept.ts'

export const REFUSALS = {
  at_work: 'A check of this connection is at work already.',
  is_over: 'This check is not at work any more.',
  not_over: 'This check is still at work.',
  nothing_left: 'Nothing of this check is left over there.',
  no_round: 'Nobody has written yet how this system is checked.',
  area_not_for_tests: 'This area is for real work, so a check may only read here. Let it change something in an area for tests.',
  connection_not_for_tests: 'This connection is for real work, so a check may only read with it. Mark one for tests in its settings, and check that one.',
  own_account_missing: 'With this connection each person works with an account of their own. Connect yours first: the check works with that one.',
  not_its_name: 'That is not the name of this account.',
  given_wrong: 'What the check may work with is not as it should be.',
  is_stopped: 'Everything with this connection is stopped. Nothing goes out before somebody takes the stop back.',
} as const
export class CheckRefused extends Error {
  /** `fields`: which of the things that the check may work with are wrong. */
  constructor(readonly code: keyof typeof REFUSALS | 'sign_in' | 'away', message?: string, readonly fields: readonly string[] = []) {
    super(message ?? REFUSALS[code as keyof typeof REFUSALS])
  }
}

export interface ChecksParts {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  stops: Pick<Stops, 'covering'>
  checker: Pick<Checker, 'ring' | 'hears'>
  toCheck(areaId: string, connection: string): Promise<ToCheck | null>
  /** Asks the system. `personId`: whose own account it is, where each person has one. */
  accountOf(areaId: string, connection: string, personId: string | null, signal?: AbortSignal): Promise<{ ok: true; id: string; name: string } | { ok: false; code: string; message: string }>
  /** Whether this person has connected an account of their own. */
  hasOwn(areaId: string, connection: string, personId: string): Promise<boolean>
  isAreaForTests(areaId: string): boolean
}

/** What a page has to know before somebody begins one. */
export interface CanCheck {
  app: string
  isMadeUp: boolean
  /** Each person has an account of their own there, so the check takes that of whoever begins it. */
  isOfPeople: boolean
  /** Null: the check may change something. */
  whyNoChanges: 'area_not_for_tests' | 'connection_not_for_tests' | null
  asks: Array<{ name: string; title: { en: string; de: string }; example: string }>
  /** The actions whose things nobody can take away again. */
  lasts: string[]
}
export interface CheckView extends Pick<ConnectionCheckRow, 'id' | 'what' | 'lasts' | 'by' | 'at' | 'state' | 'isStopAsked' | 'endedAt'> {
  why: WhyEnded | null
  /** Its name over there. Null: nobody can read it any more. */
  account: string | null
  now: CheckNow | null
  question: Question | null
  left: Left[]
  /** The settings of the connection are others by now. */
  isOld: boolean
}
export interface ToBegin {
  /** Made by whoever asks: the same one twice is one check. */
  id: string
  what: 'reads' | 'changes'
  lasts: boolean
  given: Readonly<Record<string, string>>
  /** The name of the account, typed by whoever says that it is there for tests. */
  account: string | null
}

const LONGEST = 500
const isOpen = (row: ConnectionCheckRow): boolean => row.state === 'open' || row.state === 'leaving'
/** A name can hold what nobody sees, such as a mark for the direction of writing. */
const asTyped = (name: string): string => name.normalize('NFC').replaceAll(/[\p{Cc}\p{Cf}]/gu, '').replaceAll(/\s+/g, ' ').trim()

export class ConnectionChecks {
  constructor(private readonly parts: ChecksParts) {}

  /** Null: the area has no such ready connection. */
  async look(areaId: string, connection: string): Promise<{ can: CanCheck | null; last: CheckView | null; triedAt: Date | null } | null> {
    const to = await this.parts.toCheck(areaId, connection)
    if (!to) return null
    const row = await this.parts.store.inArea(areaId, (tx) => getConnectionCheck(tx, connection), 'connection_checks.look')
    return { can: await this.can(areaId, to), last: row && this.viewOf(areaId, row, to), triedAt: row && row.triedOf === to.of ? row.triedAt : null }
  }

  /** Whose account it is, as the system says it now. */
  async account(areaId: string, connection: string, by: string, signal?: AbortSignal): Promise<{ id: string; name: string; to: ToCheck } | null> {
    const to = await this.parts.toCheck(areaId, connection)
    if (!to) return null
    if (await this.parts.stops.covering({ areaId, connection })) throw new CheckRefused('is_stopped')
    const isOwn = to.way === 'person'
    if (isOwn && !(await this.parts.hasOwn(areaId, connection, by))) throw new CheckRefused('own_account_missing')
    const said = await this.parts.accountOf(areaId, connection, isOwn ? by : null, signal)
    if (!said.ok) throw new CheckRefused(waitsFor(said.code) === null ? 'sign_in' : 'away', said.message)
    return { id: said.id, name: said.name, to }
  }

  /** False: there is no such connection. */
  async begin(areaId: string, connection: string, { id, what, lasts, given, account: typed }: ToBegin, by: string, signal?: AbortSignal): Promise<boolean> {
    const { store, clock, keys, checker } = this.parts
    const before = await store.inArea(areaId, (tx) => getConnectionCheck(tx, connection), 'connection_checks.before')
    if (before?.id === id) return true
    if (before && isOpen(before)) throw new CheckRefused('at_work')
    const to = await this.parts.toCheck(areaId, connection)
    if (!to) return false
    const can = await this.can(areaId, to)
    if (!can) throw new CheckRefused('no_round')
    if (what === 'changes' && can.whyNoChanges !== null) throw new CheckRefused(can.whyNoChanges)
    const asks = (await ROUNDS[to.app.id]!()).asks ?? {}
    const known = new Set(can.asks.map(({ name }) => name))
    const wrong = Object.entries(given).filter(([name, value]) => !known.has(name) || value.length > LONGEST || (asks[name]!.pattern !== undefined && !new RegExp(asks[name]!.pattern!).test(value))).map(([name]) => name)
    if (wrong.length > 0) throw new CheckRefused('given_wrong', undefined, wrong)
    const found = await this.account(areaId, connection, by, signal)
    if (!found) return false
    if (what === 'changes' && (typed === null || asTyped(typed) !== asTyped(found.name))) throw new CheckRefused('not_its_name')

    const at = clock.now()
    const isBegun = await store.inArea(areaId, async (tx) => {
      // before the row names the connection, as the change of the settings that takes the connection away
      await holdArea(tx)
      // what an earlier one has left goes first, so it stays in the row
      const last = await holdConnectionCheck(tx, connection)
      const made = last ? (this.keptOf(areaId, last, { isNeeded: true })?.made ?? []) : []
      const kept: KeptOfCheck = { account: { id: found.id, name: found.name }, way: to.way, isMadeUp: to.isMadeUp, given, made, left: [] }
      if (!(await beginConnectionCheck(tx, { connection, id, app: to.app.id, of: found.to.of, what, lasts: what === 'changes' && lasts, by, at, ...sealKept(keys, areaId, connection, kept) }))) return false
      await addAreaEvent(tx, clock, { type: 'connection.check_started', v: 1, actor: { kind: 'person', id: by }, details: { connection, system: to.app.id, check: id, changes: what === 'changes', lasts: what === 'changes' && lasts } })
      return true
    }, 'connection_checks.begin')
    if (!isBegun) {
      // somebody was faster, or it was asked twice at the same time
      const now = await store.inArea(areaId, (tx) => getConnectionCheck(tx, connection), 'connection_checks.faster')
      if (now?.id !== id) throw new CheckRefused(now ? 'at_work' : 'no_round')
    }
    checker.ring()
    return true
  }

  /** What it has made is taken away. False: the connection has no such check. */
  async stop(areaId: string, connection: string, id: string, by: string): Promise<boolean> {
    return this.does(areaId, connection, id, async (tx, row) => {
      if (row.state === 'open' && row.isStopAsked) return
      if (!(await stopConnectionCheck(tx, connection, id))) throw new CheckRefused('is_over')
      await addAreaEvent(tx, this.parts.clock, { type: 'connection.check_stopped', v: 1, actor: { kind: 'person', id: by }, details: { connection, check: id } })
    }, 'connection_checks.stop')
  }

  async answer(areaId: string, connection: string, id: string, answer: { question: number; does: boolean }): Promise<boolean> {
    return this.does(areaId, connection, id, async (tx) => {
      if (!(await answerConnectionCheck(tx, connection, id, answer))) throw new CheckRefused('is_over')
    }, 'connection_checks.answer')
  }

  /** Tries once more to take away what is left. */
  async cleanUp(areaId: string, connection: string, id: string): Promise<boolean> {
    const isThere = await this.does(areaId, connection, id, async (tx, row) => {
      if (isOpen(row)) throw new CheckRefused('not_over')
      if (!this.keptOf(areaId, row)?.made.some(({ made }) => made.length > 0)) throw new CheckRefused('nothing_left')
      if (!(await cleanUpConnectionCheck(tx, connection, id))) throw new CheckRefused('not_over')
    }, 'connection_checks.clean_up')
    if (isThere) this.parts.checker.ring()
    return isThere
  }

  /** For an issue: what the check has found, and a test that shows the differences. Null: there is no such check, or it is not over. */
  async files(areaId: string, connection: string, id: string): Promise<{ report: { name: string; text: string }; test: { name: string; text: string } | null } | null> {
    const to = await this.parts.toCheck(areaId, connection)
    const row = await this.parts.store.inArea(areaId, (tx) => getConnectionCheck(tx, connection), 'connection_checks.files')
    if (!to || row?.id !== id || row.report === null || row.state === 'open') return null
    const { number, doing: _doing, waits: _waits, ...report } = row.report as unknown as CheckNow
    const kept = this.keptOf(areaId, row)
    const whole = { ...report, left: kept?.left ?? [] }
    const name = `nexgile-check-${row.app}-${report.day}-${number}`
    const test = testText(whole)
    return { report: { name: `${name}.md`, text: reportText(whole, { name: to.app.id === row.app ? to.app.name : row.app }, { way: WAY_WORDS[kept?.way ?? ''] ?? 'with its account', isMadeUp: kept?.isMadeUp }) }, test: test === null ? null : { name: `${name}.test.ts`, text: test } }
  }

  // --------------------------------------------------------------------------------------------------------------------------------------------

  private async does(areaId: string, connection: string, id: string, work: (tx: AreaTx, row: ConnectionCheckRow) => Promise<void>, name: string): Promise<boolean> {
    const isThere = await this.parts.store.inArea(areaId, async (tx) => {
      await holdArea(tx)
      const row = await holdConnectionCheck(tx, connection)
      if (row?.id !== id) return false
      await work(tx, row)
      return true
    }, name)
    if (isThere) this.parts.checker.hears(id)
    return isThere
  }

  private async can(areaId: string, { app, way, isProgram, isMadeUp, forTests, mailbox }: ToCheck): Promise<CanCheck | null> {
    if (!Object.hasOwn(ROUNDS, app.id)) return null
    const { asks = {}, lasts = [] } = await ROUNDS[app.id]!()
    return {
      app: app.id, isMadeUp, isOfPeople: way === 'person', lasts: [...lasts],
      whyNoChanges: !this.parts.isAreaForTests(areaId) ? 'area_not_for_tests' : forTests ? null : 'connection_not_for_tests',
      asks: Object.entries(asks).flatMap(([name, { title, example, isForProgram }]) => ((isForProgram && !isProgram) || (name === 'mailbox' && mailbox !== null) ? [] : [{ name, title: { ...title }, example }])),
    }
  }

  private viewOf(areaId: string, row: ConnectionCheckRow, { of }: ToCheck): CheckView {
    const { id, what, lasts, by, at, state, why, isStopAsked, endedAt, report, question } = row
    const kept = this.keptOf(areaId, row)
    return { id, what, lasts, by, at, state, why: why as WhyEnded | null, isStopAsked, endedAt, account: kept?.account.name ?? null, now: report as unknown as CheckNow | null, question: question as unknown as Question | null, left: kept?.left ?? [], isOld: row.of !== of }
  }
  /** Null: its key is not here, so nobody can read it now. `isNeeded`: rejects when somebody may still have it. */
  private keptOf(areaId: string, row: ConnectionCheckRow, { isNeeded = false } = {}): KeptOfCheck | null {
    try {
      return openKept(this.parts.keys, areaId, row)
    } catch (err) {
      const missing = keyNotHere(err)
      if (missing && (missing.isLost || !isNeeded)) return null
      throw err
    }
  }
}

const WAY_WORDS: Readonly<Record<string, string>> = {
  none: NO_ACCOUNT,
  key: 'with a key', channel: 'as the bot of a channel', program: 'as a program, with its secret', certificate: 'as a program, with a certificate',
  area: 'on a page in the browser', person: 'on a page in the browser, as one person', service_account: 'with a service account',
}
