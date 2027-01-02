/** An area with alerts whose facts a test writes, and whose clock it moves (OBS-4). */
import type { RequestKind } from '@nexgile/agent-spec/content-rules'
import type { Severity } from '@nexgile/agent-spec/schema'
import { SQL } from 'bun'
import type { BudgetToSee } from '../../budgets/index.ts'
import type { InsideRules } from '../../http/inside.ts'
import type { Mail, Mailer } from '../../people/mail/mailer.ts'
import { Receiver } from '../../programs/testing/index.ts'
import { sealSecret } from '../../secrets/stored.ts'
import { addDangerReport, addLetterOut, addPersonAsk, addPersonRequest, addPromise, addWanted, addRuleFinds, answeredAs, type AlertTimeRow, type AreaTx, changePersonRequest, decideLetter, giveRole, letterCameBack, listAlertTimesNow, type PersonInArea, putAlertSecret, putConnection, putConnectionTest, putPerson } from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { AlertDesk, type AlertDeskOptions, type AlertRule, alertSchema, wayKey } from '../index.ts'

export const SECOND = 1_000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const KEYS = { current: 'k1', keys: new Map([['k1', new Uint8Array(32).fill(7)]]) }
export const SECRET = `whsec_${Buffer.from('a secret of the tests, long enough').toString('base64')}`

const PEOPLE: Record<string, { email: string | null; roles: string[] }> = {
  ann: { email: 'ann@acme.test', roles: ['administrator'] },
  otto: { email: 'otto@acme.test', roles: ['operator'] },
  fia: { email: 'fia@acme.test', roles: ['finance-lead'] },
  finn: { email: null, roles: ['finance-lead'] },
  sam: { email: 'sam@acme.test', roles: ['builder'] },
}

const LATER = new Date('2030-01-01T00:00:00Z')

export interface Told {
  alert: string
  opened: Date
  over: Date | null
  about: AlertTimeRow['about']
}

export class AlertsWorld {
  readonly mails: Mail[] = []
  /** What the mail server says instead of yes. */
  mailFails: ((mail: Mail) => Error | null) | null = null
  rules: Record<string, AlertRule> = {}
  budgets: BudgetToSee[] = []
  isStopped = false
  /** What a test of a connection finds, by its name: `away`, or that it answers. */
  readonly connections = new Map<string, 'away' | 'refused' | 'yes' | 'silent'>()
  readonly tested: string[] = []
  readonly log: Array<{ event: string; details: Record<string, unknown> }> = []
  readonly inside: InsideRules = { insideHosts: ['127.0.0.1'], isOverProxy: () => false }
  private runs = 0

  private constructor(readonly t: TestStore, readonly sql: SQL, readonly clock: { at: Date; now(): Date }, readonly receiver: Receiver) {}

  static async open(start = '2026-12-01T08:00:00.000Z'): Promise<AlertsWorld> {
    const t = await createTestStore()
    const world = new AlertsWorld(t, new SQL(t.ownerUrl, { max: 2 }), { at: new Date(start), now() { return this.at } }, new Receiver())
    await t.store.asAdministrator(async (tx) => {
      for (const [id, { email }] of Object.entries(PEOPLE)) await putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email, name: id, at: world.clock.now() })
    })
    await world.inFinance(async (tx) => {
      for (const [personId, { roles }] of Object.entries(PEOPLE)) for (const role of roles) await giveRole(tx, { personId, role, by: 'ann', at: world.clock.now() })
    })
    await addTestRelease(t.store, 'finance')
    return world
  }

  async close(): Promise<void> {
    await this.receiver.stop()
    await this.sql.close()
    await this.t.drop()
  }

  /** Nothing of the last test is left. */
  async clean(start?: string): Promise<void> {
    if (start) this.clock.at = new Date(start)
    for (const table of ['alert_messages', 'alert_times', 'alert_secrets', 'alert_rounds', 'alert_looks', 'troubles', 'connection_tests', 'connections', 'model_states', 'model_versions', 'promises', 'person_asks', 'person_requests', 'approvals', 'run_facts', 'run_series', 'schedule_calls', 'starts', 'schedule_starts', 'triggers', 'action_attempts', 'quality_days', 'usage_days', 'usage_lines', 'identities', 'runs', 'cases']) await this.sql.unsafe(`delete from ${table}`)
    this.mails.length = 0
    this.mailFails = null
    this.rules = {}
    this.budgets = []
    this.isStopped = false
    this.connections.clear()
    this.tested.length = 0
    this.log.length = 0
    this.receiver.got.length = 0
    this.receiver.says = 200
  }

  inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => this.t.store.inArea('finance', work)

  readonly mailer: Mailer = {
    send: async (mail) => {
      const error = this.mailFails?.(mail)
      if (error) throw error
      this.mails.push(mail)
    },
    check: async () => {},
    close: async () => {},
  }

  /** One copy of the program. */
  desk(more: Partial<AlertDeskOptions> = {}): AlertDesk {
    const log = (event: string, details: Record<string, unknown>): void => void this.log.push({ event, details })
    return new AlertDesk({
      store: this.t.store, clock: this.clock, keys: KEYS, rulesOf: () => this.rules, budgetsOf: async () => this.budgets, isStopped: async () => this.isStopped,
      testConnection: async (_area, connection) => await this.test(connection), mailer: this.mailer, sending: { fetch, inside: this.inside, withinMs: 1_000 }, address: 'https://agents.acme.test/console/', log: { info: log, warn: log }, ...more,
    })
  }

  rule(name: string, value: unknown): AlertRule {
    return (this.rules[name] = alertSchema.parse(value))
  }

  /** The secret of a way of an alert, as the page keeps it. */
  async secret(alert: string, place = 0, value = SECRET): Promise<void> {
    const way = wayKey(this.rules[alert]!.tell[place]!)
    await this.inFinance((tx) => putAlertSecret(tx, { alert, way, number: 1, sealed: sealSecret(KEYS, ['alert', 'finance', alert, way, '1'], value), by: 'ann', at: this.clock.now(), oldUntil: null }))
  }

  person = (id: string): PersonInArea => ({ id, name: id, email: PEOPLE[id]!.email, active: true, roles: PEOPLE[id]!.roles })

  later(ms: number): void {
    this.clock.at = new Date(this.clock.at.getTime() + ms)
  }

  /** What one copy does within a short time: it asks, and sends what is due. */
  async step(desk: AlertDesk): Promise<void> {
    await desk.lookAtConnections('finance', new AbortController().signal)
    await desk.round('finance')
    while ((await desk.send('finance')) > 0);
  }

  /** Steps of a minute, or of `every`, until so much time is over. */
  async goOn(desk: AlertDesk, ms: number, every = MINUTE): Promise<void> {
    for (const end = this.clock.now().getTime() + ms; this.clock.now().getTime() < end;) {
      this.later(every)
      await this.step(desk)
    }
  }

  times = (): Promise<AlertTimeRow[]> => this.inFinance(listAlertTimesNow)

  /** Everything that was told, in its order. */
  async told(): Promise<Told[]> {
    const rows = (await this.sql`select alert, about, opened_at as opened, over_at as over from alert_times where opened_at is not null order by opened_at, about::text`) as Told[]
    return rows
  }

  // --- Facts --------------------------------------------------------------------------------------------------------------------------------

  /** Runs that ended at this moment. */
  async ended(at: Date, { done = 0, failed = 0, workflow = 'refund', isTest = false, canceled = 0 }: { done?: number; failed?: number; canceled?: number; workflow?: string; isTest?: boolean }): Promise<void> {
    const states = [...Array<string>(done).fill('done'), ...Array<string>(failed).fill('failed'), ...Array<string>(canceled).fill('canceled')]
    const rows = states.map((state) => ({ id: `run-${++this.runs}`, state }))
    await this.sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select 'finance', r->>'id', 'refunds', ${workflow}, r->>'id', r->>'id', ${LATER}, ${at} from jsonb_array_elements(${JSON.stringify(rows)}::text::jsonb) r`
    await this.sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, is_test, created_at, ended_at)
      select 'finance', r->>'id', r->>'id', 'finance-refunds-1.0.0', 'refunds', ${workflow}, r->>'state', 'api', 'key', ${isTest}, ${new Date(at.getTime() - MINUTE)}, ${at} from jsonb_array_elements(${JSON.stringify(rows)}::text::jsonb) r`
  }

  /** A run that began at this moment, and is not over. */
  async begun(at: Date, state = 'running', workflow = 'refund'): Promise<string> {
    const id = `run-${++this.runs}`
    await this.sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) values ('finance', ${id}, 'refunds', ${workflow}, ${id}, ${id}, ${LATER}, ${at})`
    await this.sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, created_at) values ('finance', ${id}, ${id}, 'finance-refunds-1.0.0', 'refunds', ${workflow}, ${state}, 'api', 'key', ${at})`
    await this.sql`update run_facts set working_since = case when state = 'running' then ${at}::timestamptz end where run_id = ${id}`
    return id
  }

  /** It is over now, after it has worked for so long. */
  async over(id: string, at: Date, workedMs: number, state = 'done'): Promise<void> {
    await this.sql`update runs set state = ${state}, ended_at = ${at} where id = ${id}`
    await this.sql`update run_facts set worked_ms = ${workedMs}, working_since = null where run_id = ${id}`
  }

  async connection(name: string, says: 'away' | 'refused' | 'yes' | 'silent' = 'yes', settings: Record<string, string | Record<string, string>> = { url: 'https://orders.example.com' }): Promise<void> {
    this.connections.set(name, says)
    await this.inFinance((tx) => putConnection(tx, { name, kind: 'http', settings, by: 'ann', at: this.clock.now() }))
  }

  async approval(id: string, at: Date, role = 'finance-lead'): Promise<void> {
    const run = await this.begun(at, 'waiting')
    await this.sql`insert into approvals (area_id, id, run_id, request_key, digest, request_digest, request_size, role, created_at, ends_at, next_at) values ('finance', ${id}, ${run}, ${id}, ${'a'.repeat(64)}, ${'a'.repeat(64)}, 1, ${role}, ${at}, ${LATER}, ${LATER})`
  }

  async decide(id: string, at: Date): Promise<void> {
    await this.sql`update approvals set state = 'given', ended_at = ${at}, next_at = null where id = ${id}`
  }

  /** A schedule whose next run is due then. */
  async schedule(id: string, next: Date, pausedAt: Date | null = null): Promise<void> {
    await this.sql`insert into triggers (area_id, id, package, workflow, kind, next_at, paused_at, created_at) values ('finance', ${id}, 'refunds', 'refund', 'schedule', ${next}, ${pausedAt}, ${this.clock.at})
      on conflict (area_id, id) do update set next_at = excluded.next_at, paused_at = excluded.paused_at`
  }

  /** A call that a schedule makes by itself, of the schedule with this id. `status`: what came back. Null: no answer. */
  async callOf(id: string, at: Date, { status = 204, good = status !== null && status < 300, tookMs = 80, tell = {} }: { status?: number | null; good?: boolean; tookMs?: number; tell?: object } = {}): Promise<void> {
    const run = crypto.randomUUID()
    const says = { title: `Export ${id.slice(-1)}`, call: { connection: 'stock', method: 'POST', path: '/x', tell } }
    await this.sql`insert into triggers (area_id, id, package, workflow, kind, next_at, by_area, created_at) values ('finance', ${id}, 'call._', 'call:address', 'schedule', ${LATER}, ${says}, ${at})
      on conflict (area_id, id) do update set by_area = excluded.by_area`
    await this.sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) values ('finance', ${run}, 'call._', 'call:address', ${run}, ${run}, ${LATER}, ${at})`
    await this.sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, created_at, started_at, ended_at, error)
      values ('finance', ${run}, ${run}, 'finance-refunds-1.0.0', 'call._', 'call:address', ${good ? 'done' : 'failed'}, 'schedule', ${id}, ${at}, ${at}, ${at}, ${good ? null : { code: 'system_away', message: '' }})`
    await this.sql`insert into starts (area_id, run_id, trigger_id, asked_at, begun_at, given_at) values ('finance', ${run}, ${id}, ${at}, ${at}, ${at})`
    await this.sql`insert into schedule_calls (area_id, id, trigger_id, run_id, at, took_ms, status, problem, begins, is_cut) values ('finance', ${crypto.randomUUID()}, ${id}, ${run}, ${at}, ${tookMs}, ${status}, ${good ? null : 'system_away'}, null, false)`
  }

  /**
   * A run of the schedule `nightly` that failed for the last time now, each half an hour after the one before. `asks`: a person has to go on with it.
   * `waits`: the next try comes. `tellsEach`: the operators want to hear of each. Gives the first run.
   */
  /** The model `large` has answered as this version, for the first time now or once more. */
  async answeredAs(version: string, at: Date, model = 'large'): Promise<void> {
    await this.inFinance((tx) => answeredAs(tx, { connection: 'main', model, version }, at))
  }

  /** In the middle of a letter stands that somebody wants to know something about their own data. */
  async mayHaveAsked(id: string, cameOn: string, at: Date): Promise<void> {
    const run = await this.begun(at)
    await this.over(run, at, 1)
    await this.inFinance((tx) => addPersonAsk(tx, { id, what: 'delete', cameAt: at, cameOn, cameBy: 'email', caseId: run, runId: run, said: new Uint8Array(1), marks: [id], words: [id], hasSender: true, foundAt: at }))
  }

  /** An answer of an agent has promised something by this day. */
  async promised(id: string, dueOn: string, at: Date): Promise<void> {
    const run = await this.begun(at)
    await this.over(run, at, 1)
    await this.inFinance((tx) => addPromise(tx, { id, what: 'answer', madeAt: at, dueOn, saysDay: true, caseId: run, runId: run, attemptId: null, plannedBy: null, prints: [], said: new Uint8Array(1) }))
  }

  /** A mail of a run came back. Gives nothing: `seenTo` names it by its run's number here. */
  async cameBack(id: string, at: Date): Promise<void> {
    const run = await this.begun(at)
    await this.over(run, at, 1)
    await this.sql`insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, key_fields, input, input_canonical, input_digest, state, claimed_at)
      values ('finance', ${id}, ${run}, ${run}, 'x', 'mail', 'write', ${id}, '[]', '{}', '{}', ${'a'.repeat(64)}, 'claimed', ${at})`
    await this.inFinance(async (tx) => {
      await addLetterOut(tx, { attemptId: id, runId: run, connection: 'mail', place: 'x', at, prints: [], lookAt: at })
      await letterCameBack(tx, id, { isLate: false, why: 'no_address', at, prints: [], said: new Uint8Array(1), lookAt: null })
    })
  }
  seenTo = (id: string, at: Date): Promise<void> => this.inFinance((tx) => decideLetter(tx, id, 'done', 'otto', at))

  /** A letter wants something by this day. */
  async setDay(id: string, dueOn: string, at: Date): Promise<void> {
    const run = await this.begun(at)
    await this.over(run, at, 1)
    await this.inFinance((tx) => addWanted(tx, { id, what: 'answer', madeAt: at, dueOn, isLast: true, caseId: run, runId: run, prints: [], said: new Uint8Array(1) }))
  }

  async keptPromise(id: string, at: Date): Promise<void> {
    await this.sql`update promises set state = 'kept', decided_by = 'otto', decided_at = ${at} where id = ${id}::uuid`
  }

  /** Somebody has looked at it, and nobody asked for anything. */
  async askedNothing(id: string, at: Date): Promise<void> {
    await this.sql`update person_asks set state = 'none', decided_by = 'otto', decided_at = ${at} where id = ${id}::uuid`
  }

  /** A letter says that somebody was hurt. */
  async mayBeHurt(id: string, at: Date): Promise<void> {
    const run = await this.begun(at)
    await this.over(run, at, 1)
    await this.inFinance((tx) => addDangerReport(tx, { id, kinds: ['hurt'], cameAt: at, cameBy: 'email', foundAt: at, said: new Uint8Array(1), senders: [id], words: [id], place: { caseId: run, runId: run } }))
  }
  async looksAfter(id: string, at: Date): Promise<void> {
    await this.sql`update danger_reports set state = 'looked_after', decided_by = 'otto', decided_at = ${at} where id = ${id}::uuid`
  }

  /** A person of the company has noted that somebody asks this, and the law gives until this day for it. */
  async requested(dueOn: string, at: Date, what: RequestKind = 'copy'): Promise<number> {
    return (await this.inFinance((tx) => addPersonRequest(tx, { key: crypto.randomUUID(), what, laws: ['gdpr'], cameOn: '2026-11-30', cameBy: 'email', dueOn, places: {}, notedBy: 'otto', who: () => ({ ciphertext: new Uint8Array(1), keyId: 'k1' }), at }))).number
  }

  async answered(request: number, at: Date): Promise<void> {
    await this.inFinance((tx) => changePersonRequest(tx, request, { state: 'answered', answer: 'done', answeredOn: at.toISOString().slice(0, 10) }, at))
  }

  async triesOf(id: string, at: Date, { state = 'over', tries = 1, tellsEach = false }: { state?: 'over' | 'asks' | 'waits' | 'done'; tries?: number; tellsEach?: boolean } = {}): Promise<string> {
    await this.schedule('refunds.refund.nightly', LATER)
    const times = Array.from({ length: tries }, (_, n) => new Date(at.getTime() - (tries - 1 - n) * 30 * MINUTE))
    const run = (n: number): string => (n === 0 ? id : `${id}-${n + 1}`)
    for (const [n, time] of times.entries()) {
      await this.sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) values ('finance', ${run(n)}, 'refunds', 'refund', ${run(n)}, ${run(n)}, ${LATER}, ${time})`
      await this.sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, created_at, started_at, ended_at)
        values ('finance', ${run(n)}, ${run(n)}, 'finance-refunds-1.0.0', 'refunds', 'refund', 'failed', 'schedule', 'refunds.refund.nightly', ${time}, ${time}, ${time})`
    }
    const setting = { times: 3, pauseMs: 30 * MINUTE, longer: false, errors: ['system_away'], begins: 'unchanged', tellsEach, notAfter: null }
    const why = { over: 'last', asks: 'changed', waits: null, done: null }[state]
    await this.sql`insert into run_series (area_id, id, trigger_id, planned_at, setting, state, why, number, run_id, next_at, changed_at)
      values ('finance', ${id}, 'refunds.refund.nightly', ${times[0]!}, ${setting}, ${state}, ${why}, ${tries}, ${run(tries - 1)}, ${state === 'waits' ? new Date(at.getTime() + 30 * MINUTE) : null}, ${at})`
    for (const [n, time] of times.entries()) {
      await this.sql`insert into run_tries (area_id, series_id, number, run_id, planned_at, began_at, how, failed_as, code, step, system, ended_at)
        values ('finance', ${id}, ${n + 1}, ${run(n)}, ${time}, ${time}, 'clock', 'away', 'system_away', 'book', 'bank', ${time})`
    }
    return id
  }

  /** An action of which nobody knows whether it happened, or that somebody has cleared up. */
  async action(id: string, at: Date): Promise<void> {
    const run = await this.begun(at, 'waiting')
    await this.sql`insert into action_attempts (area_id, id, run_id, request_key, action, key, input_digest, effect, state, claimed_at) values ('finance', ${id}, ${run}, ${id}, 'billing.refund', ${id}, ${'a'.repeat(64)}, 'final', 'claimed', ${at})`
    await this.sql`update action_attempts set state = 'sent', sent_at = ${at} where id = ${id}`
    await this.sql`update action_attempts set state = 'unknown' where id = ${id}`
  }

  async cleared(id: string, at: Date): Promise<void> {
    await this.sql`update action_attempts set state = 'done', ended_at = ${at}, settled_by = 'person' where id = ${id}`
  }

  /** What the models of an agent cost on a day. */
  async cost(day: string, usd: string, agent = 'clerk'): Promise<void> {
    const [{ id }] = (await this.sql`insert into usage_lines (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre)
      values ('finance', 'nobody', ${`p${++this.runs}`}, 'refunds', 'refund', 'finance-refunds-1.0.0', ${agent}, 'models', 'm', '') returning id::int as id`) as [{ id: number }]
    await this.sql`insert into usage_days (area_id, day, line, part, usd) values ('finance', ${day}::text::date, ${id}, 0, ${usd}::text::numeric)`
  }

  /** So many runs of an agent were judged on a day, with this score each. */
  async scored(day: string, judged: number, score: number, agent = 'clerk'): Promise<void> {
    await this.sql`insert into quality_days (area_id, day, package, agent, version, runs, chosen, judged, score_sum, score_squares) values ('finance', ${day}::text::date, 'refunds', ${agent}, '1.0.0', ${judged}, ${judged}, ${judged}, ${judged * score}, ${judged * score * score})`
  }

  /** What a judge found at this moment in so many runs. Without `severity` nobody has said how bad it is. */
  async found(at: Date, severity: Severity | null, { count = 1, agent = 'clerk', judge = 'ready:leaks-nothing@1', title = 'Leaks nothing' }: { count?: number; agent?: string; judge?: string; title?: string } = {}): Promise<void> {
    // tests, so that no alert about runs counts them
    await this.ended(at, { done: count, isTest: true })
    for (let index = 0; index < count; index++) {
      const run = `run-${this.runs - index}`
      await this.sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, severity, chosen_at, ended_at) values ('finance', ${run}, ${agent}, 'refunds', ${at}::timestamptz::date, '1.0.0', 'sample', ${run}, 'judged', 1, true, ${severity}, ${at}, ${at})`
      await this.sql`insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, severity, at) values ('finance', ${run}, ${agent}, ${judge}, ${title}, 0, 0, 1, 1, ${severity}, ${at})`
    }
  }

  /** A rule found something: in runs that are tests for nobody's count of runs, or in texts that were not let in. */
  async ruled(at: Date, severity: Severity, { rule = 'promises-return', runs = 1, texts = 0, agent = 'clerk' }: { rule?: string; runs?: number; texts?: number; agent?: string } = {}): Promise<void> {
    const find = { what: 'rule' as const, rule, severity, follows: 'warn' as const, count: 1 }
    for (let index = 0; index < runs; index++) {
      const run = await this.begun(at, 'running', 'refund')
      await this.over(run, at, 1000)
      await this.t.store.inArea('finance', (tx) => addRuleFinds(tx, { run }, [find], at))
    }
    for (let index = 0; index < texts; index++) await this.t.store.inArea('finance', (tx) => addRuleFinds(tx, { agent, package: 'refunds' }, [find], at))
  }

  /** The last day of an agent. */
  async lastDay(day: string, id = 'clerk'): Promise<void> {
    await this.sql`insert into identities (area_id, kind, package, id, sponsor, until, changed_by, changed_at) values ('finance', 'agent', 'refunds', ${id}, 'sam', ${day}::text::date, 'ann', ${this.clock.at})
      on conflict (area_id, kind, package, id) do update set until = excluded.until`
  }

  /** As `ConnectionRepairs` keeps what a test finds. */
  async test(connection: string): Promise<void> {
    this.tested.push(connection)
    const says = this.connections.get(connection) ?? 'yes'
    if (says === 'silent') return
    const isAway = says === 'away'
    const steps = [{ question: 'reached' as const, state: isAway ? ('no' as const) : ('yes' as const), text: '' }, { question: 'sign_in' as const, state: says === 'refused' ? ('no' as const) : isAway ? ('not_tested' as const) : ('yes' as const), text: '' }]
    const at = this.clock.now()
    await this.inFinance((tx) => putConnectionTest(tx, {
      connection, of: 'x', by: null, at, isRefused: isAway ? null : says === 'refused', looks: 0, lookAt: at,
      test: { ok: says === 'yes', version: null, steps: steps as never, warnings: [], ...(says !== 'yes' && { code: isAway ? 'unreachable' : 'bad_secret' }) },
    }))
  }
}
