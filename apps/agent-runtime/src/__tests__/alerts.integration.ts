/**
 * Alerts in the running program (OBS-4, #2050), over HTTP: what an administrator sets up on the page, who is told by email, in a chat and by a webhook,
 * who may see and take what was told, and what nobody gets to see. The rules themselves are tested in packages/agent-runtime/src/alerts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { isSigned } from '@nexgile/agent-runtime/programs/testing'
import type { Program, ProgramOptions } from '../program.ts'
import { type AlertsInstallation, alertsInstallation, endRuns, forgetRuns, mailsOf, releaseForRuns, SECRET } from './alerts-world.ts'
import { ALL_ON, type Off } from './all-parts.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const QUICK: ProgramOptions = { alertTimes: { roundMs: 100, sendMs: 50 } }
let w: AlertsInstallation
let program: Program
let ada: TestCaller
let max: TestCaller
let otto: TestCaller
let mia: TestCaller

beforeAll(async () => {
  w = await alertsInstallation()
  program = await w.t.start(QUICK)
  await releaseForRuns(program)
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] }, { email: 'ada@acme.test' })
  max = await addPerson(program, 'Max', { finance: ['administrator'] }, { email: 'max@acme.test' })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] }, { email: 'otto@acme.test' })
  mia = await addPerson(program, 'Mia', { finance: ['employee'] }, { email: 'mia@acme.test' })
})
afterAll(async () => {
  await w?.t.drop()
  await w?.receiver.stop()
})

const at = (path: string, area = 'finance') => `/api/v1/areas/${area}${path}`
const ask = (method: string, path: string, body?: unknown, who = ada, area?: string) => call(program, who, method, at(path, area), body)
const listed = async (who = ada, area?: string) => (await ask('GET', '/alerts', undefined, who, area)).body
const one = async (alert: string) => (await listed()).alerts.find((entry: { alert: string }) => entry.alert === alert)
const told = async (who = ada, query = '') => (await ask('GET', `/told-alerts${query}`, undefined, who)).body.entries
const FAILED = { kind: 'runs_failed', percent: 5 }
const HOOK = () => ({ by: 'webhook', address: w.receiver.address('on-call') })
const MAIL = { by: 'email', roles: ['operator'] }
/** Saves it on top of what there is. */
async function save(alert: string, rule: object, secrets: Record<string, string> = {}, more: object = {}, who = ada) {
  const { status, body } = await ask('PUT', `/alerts/${alert}`, { rule, secrets, replaces: (await one(alert))?.change ?? null, reason: 'We want to know', ...more }, who)
  return { status, ...body, ...body?.error }
}
/** Takes away what the tests before have left. */
async function nothingLeft(): Promise<void> {
  for (const { alert, change } of (await listed()).alerts) expect((await ask('POST', `/settings/alerts.${alert}/back`, { to: 0, replaces: change, reason: 'The next test' })).status).toBe(200)
  await forgetRuns(w.t)
  // a round that had begun before is over too
  await until('everything is over', async () => ((await w.t.owner`select 1 from alert_times where over_at is null or not end_told`) as unknown[]).length === 0)
  for (const table of ['alert_messages', 'alert_times']) await w.t.owner.unsafe(`delete from ${table}`)
  w.receiver.got.length = 0
  w.receiver.says = 200
}
beforeEach(nothingLeft)

/** What `find` finds, as soon as there is something. */
async function until<T>(what: string, find: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (const last = Date.now() + 20_000; Date.now() < last; await Bun.sleep(20)) {
    const found = await find()
    if (found) return found
  }
  throw new Error(`It did not happen: ${what}: ${JSON.stringify(await told())}`)
}
/** The names of the tables that hold this text somewhere. */
async function tablesWith(text: string): Promise<string[]> {
  const tables = (await w.t.owner`select table_schema as s, table_name as t from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ s: string; t: string }>
  const found: string[] = []
  for (const { s, t } of tables) if ((await w.t.owner.unsafe(`select 1 from "${s}"."${t}" x where x::text like $1 limit 1`, [`%${text}%`])).length > 0) found.push(t)
  return found
}

/** In an area that has the part for it, somebody hears at once that a letter speaks of a danger, and when the day of an answer comes near. */
const LAST = ALL_ON ? ['danger-in-a-letter', 'request-due', 'promise-due', 'mail-came-back'] : ['action-unknown', 'schedule-late', 'model-changes', 'ends-soon']

describe('an administrator', () => {
  test('of a new area turns on eleven useful alerts with one press, and nobody who presses at the same moment makes them twice', async () => {
    const fresh = await listed()
    expect(fresh).toMatchObject({ seesAll: true, sendsMail: true, canChange: true, locked: false, twoPeople: false, alerts: [] })
    expect(fresh.proposals.map(({ alert }: { alert: string }) => alert)).toEqual(['runs-fail', 'model-away', 'budget-nearly-used', 'bad-finding', 'score-falls', 'connection-away', 'approval-waits', ...LAST])
    expect(fresh.kinds).toHaveLength(ALL_ON ? 21 : 14)
    const pressed = await Promise.all([ada, max, ada].map((who) => ask('POST', '/alert-proposals', { reason: 'We want to know' }, who)))
    expect(pressed.map(({ status }) => status)).toEqual([200, 200, 200])
    const all = ['approval-waits', 'bad-finding', 'budget-nearly-used', 'connection-away', 'model-away', 'runs-fail', 'score-falls', ...LAST].toSorted()
    expect([...new Set(pressed.flatMap(({ body }) => body.made))].toSorted()).toEqual(all)
    expect(((await w.t.owner`select name from area_settings where area_id = 'finance' and name like 'alerts.%' order by name`) as Array<{ name: string }>).map(({ name }) => name)).toEqual(all.map((name) => `alerts.${name}`))
    const now = await listed()
    expect(now.proposals).toEqual([])
    expect(now.alerts.map(({ alert, rule, secrets, from }: { alert: string; rule: { when: { kind: string }; tell: unknown; forMinutes: number; on: boolean }; secrets: unknown; from: string }) => [alert, rule.when.kind, rule.forMinutes, rule.on, secrets, from])).toEqual([
      ...(ALL_ON ? [] : [['action-unknown', 'action_unknown', 10, true, [null], 'page']]),
      ['approval-waits', 'approval_waits', 1440, true, [null], 'page'], ['bad-finding', 'finding', 0, true, [null], 'page'], ['budget-nearly-used', 'budget', 0, true, [null], 'page'],
      ['connection-away', 'connection_away', 10, true, [null], 'page'], ...(ALL_ON ? [['danger-in-a-letter', 'danger_reported', 0, true, [null], 'page'], ['mail-came-back', 'came_back', 0, true, [null], 'page']] : [['ends-soon', 'ends_soon', 0, true, [null], 'page']]), ['model-away', 'model_away', 5, true, [null], 'page'], ...(ALL_ON ? [] : [['model-changes', 'model_changed', 0, true, [null], 'page']]), ...(ALL_ON ? [['promise-due', 'promise_due', 0, true, [null], 'page'], ['request-due', 'request_due', 0, true, [null], 'page']] : []), ['runs-fail', 'runs_failed', 0, true, [null], 'page'], ...(ALL_ON ? [] : [['schedule-late', 'schedule_late', 15, true, [null], 'page']]), ['score-falls', 'score', 0, true, [null], 'page'],
    ])
    // one that was taken away is proposed again
    await ask('POST', '/settings/alerts.score-falls/back', { to: 0, replaces: (await one('score-falls')).change, reason: 'Not now' })
    expect((await listed()).proposals.map(({ alert }: { alert: string }) => alert)).toEqual(['score-falls'])
    expect((await ask('POST', '/alert-proposals', { reason: 'And yet' })).body).toEqual({ made: ['score-falls'], waits: [] })
  })

  test('in an area with fewer parts is proposed others, and can ask only what these parts know', async () => {
    const { proposals, kinds } = await listed(ada, 'sales')
    expect(proposals.map(({ alert }: { alert: string }) => alert)).toEqual(['runs-fail', 'model-away', 'approval-waits', 'action-unknown', 'schedule-late', 'model-changes', 'ends-soon', 'queue-long'])
    expect(kinds).toEqual(['runs_failed', 'run_slow', 'rule_found', 'model_away', 'model_changed', 'approval_waits', 'schedule_late', 'queue_long', 'ends_soon', 'action_unknown'])
    for (const [when, part] of [[{ kind: 'budget', percent: 80 }, 'budgets'], [{ kind: 'score', under: 4 }, 'quality'], [{ kind: 'finding', from: 'high' }, 'quality'], [{ kind: 'cost', usd: '5', per: 'day' }, 'usage'], [{ kind: 'connection_away' }, 'connections'], [{ kind: 'request_due', days: 7 }, 'organization_rules'], [{ kind: 'danger_reported' }, 'organization_rules'], [{ kind: 'came_back' }, 'organization_rules']] as const) {
      const { status, body } = await ask('PUT', '/alerts/not-here', { rule: { when, forMinutes: when.kind === 'finding' ? 0 : 10, tell: [MAIL] }, replaces: null, reason: 'We want to know' }, ada, 'sales')
      expect([part, status, body.error.fields]).toEqual([part, 400, [{ field: 'rule.when.kind', message: expect.stringContaining(`features: [${part}]`) }]])
    }
  })

  test('saves an alert with its secrets in one step, everybody whom it names is told, and nobody gets to see a secret', async () => {
    const chat = `${w.receiver.address('workflows/a1')}?sig=the-secret-of-the-chat`
    const slack = w.receiver.address('services/T0/B0/the-secret-of-slack')
    const rule = { when: FAILED, tell: [HOOK(), { by: 'teams', name: 'Finance agents' }, { by: 'slack', name: '#agents' }, { ...MAIL, people: ['Mia@acme.test'] }] }
    expect(await save('runs-fail', rule, { 0: SECRET, 1: chat, 2: slack })).toMatchObject({ status: 200, state: 'changed', proposal: null })
    const kept = { state: 'kept', changedBy: { id: ada.id, name: 'Ada' }, changedAt: expect.any(String) }
    expect((await one('runs-fail')).secrets).toEqual([{ ...kept, oldUntil: null }, { ...kept, oldUntil: null }, { ...kept, oldUntil: null }, null])
    const began = Date.now()
    // the failed ones last: a look between the two would tell of four runs that all failed
    await endRuns(w.t, 'done', 60)
    await endRuns(w.t, 'failed', 4)
    const entry = await until('all of them are told', async () => (await told()).find(({ messages }: { messages: Array<{ state: string }> }) => messages.length === 5 && messages.every(({ state }) => state === 'sent')))
    expect(Date.now() - began).toBeLessThan(120_000)
    expect(entry).toMatchObject({ alert: 'runs-fail', about: {}, asked: { when: { kind: 'runs_failed', percent: 5, atLeast: 3, withinMinutes: 60 } }, found: { failed: 4, ended: 64 }, taken: null, overAt: null })
    expect(entry.messages.map(({ by, to, status }: { by: string; to: string; status: number | null }) => [by, to, status]).toSorted()).toEqual([['email', 'Mia', null], ['email', 'Otto', null], ['slack', '#agents', 200], ['teams', 'Finance agents', 200], ['webhook', w.receiver.address('on-call'), 200]])
    const [hook, teams, ofSlack] = ['/on-call', '/workflows/a1', '/services/T0/B0/the-secret-of-slack'].map((path) => w.receiver.got.filter((got) => got.path === path))
    expect([hook!.length, teams!.length, ofSlack!.length]).toEqual([1, 1, 1])
    expect(isSigned(hook![0]!, SECRET, new Date())).toBe('right')
    expect(teams![0]!.query).toBe('?sig=the-secret-of-the-chat')
    const link = `https://tools.example.com/agents/areas/finance/alerts/${entry.id}`
    const mails = (await mailsOf(w.t)).filter((mail) => mail.includes(link))
    expect(mails.map((mail) => /^To: (.*)$/m.exec(mail)![1]!.trim()).toSorted()).toEqual(['mia@acme.test', 'otto@acme.test'])
    for (const text of [hook![0]!.text, teams![0]!.text, ofSlack![0]!.text, ...mails]) expect([text.includes(link), text.includes('% of the runs failed within'), /made-up-\d/.test(text)]).toEqual([true, true, false])
    // the secrets are nowhere but encrypted, and in no answer and no line of the log
    const answers = JSON.stringify([await listed(), await told(), (await ask('GET', '/settings')).body, (await ask('GET', '/settings/changes')).body, w.t.lines])
    for (const secret of [SECRET, SECRET.slice(6), 'the-secret-of-the-chat', 'the-secret-of-slack']) expect([secret, answers.includes(secret), await tablesWith(secret)]).toEqual([secret, false, []])
    expect(((await w.t.owner`select details from area_events where area_id = 'finance' and type = 'alert.secret_stored' order by number desc limit 3`) as Array<{ details: { by: string } }>).map(({ details }) => details.by).toSorted()).toEqual(['slack', 'teams', 'webhook'])
  })

  test('takes a secret while somebody changes the same alert: neither waits for the other, and two secrets at the same moment are two', async () => {
    const rule = { when: FAILED, tell: [HOOK()] }
    const secret = (n: number): string => `whsec_${Buffer.from(`secret number ${n} of the tests, long`).toString('base64')}`
    expect(await save('runs-fail', rule, { 0: secret(0) })).toMatchObject({ status: 200 })
    // the settings hold the area first, and then end the secrets of the ways that are gone
    const held = Promise.withResolvers<void>()
    const goOn = Promise.withResolvers<void>()
    const change = w.t.owner.begin(async (sql) => {
      await sql`select 1 from areas where id = 'finance' for no key update`
      held.resolve()
      await goOn.promise
      await sql`update alert_secrets set good_until = now() + interval '1 day' where area_id = 'finance' and alert = 'runs-fail'`
    })
    await held.promise
    const all = [1, 2, 3].map((n) => save('runs-fail', rule, { 0: secret(n) }))
    await until('they wait', async () => ((await w.t.owner`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }])[0].n >= 3)
    goOn.resolve()
    await change
    expect((await Promise.all(all)).map(({ status }) => status)).toEqual([200, 200, 200])
    expect(((await w.t.owner`select number from alert_secrets where area_id = 'finance' and good_until is null`) as Array<{ number: number }>).map(({ number }) => number)).toEqual([4])
  })

  test('changes a secret alone: the new one signs at once, and the one before it for a day more', async () => {
    const rule = { when: FAILED, tell: [HOOK()] }
    expect(await save('runs-fail', rule)).toMatchObject({ status: 400, reason: 'wrong_secret', fields: [{ field: 'secrets.0', message: expect.stringContaining('is missing') }] })
    const { number } = await save('runs-fail', rule, { 0: SECRET })
    const second = `whsec_${Buffer.from('another secret of the tests, long').toString('base64')}`
    expect(await save('runs-fail', rule, { 0: second }, {}, max)).toMatchObject({ status: 200, state: 'changed', number })
    const [secret] = (await one('runs-fail')).secrets
    expect(secret.changedBy.name).toBe('Max')
    expect(Math.round((Date.parse(secret.oldUntil) - Date.now()) / 3_600_000)).toBe(24)
    await endRuns(w.t, 'failed', 3)
    const got = await until('it is told', () => w.receiver.got[0])
    expect([SECRET, second].map((each) => isSigned(got, each, new Date()))).toEqual(['right', 'right'])
    // the same without a word about a secret keeps it, and another address is another way
    expect(await save('runs-fail', { ...rule, againMinutes: 60 })).toMatchObject({ status: 200 })
    expect(await save('runs-fail', { ...rule, tell: [{ by: 'webhook', address: w.receiver.address('elsewhere') }] })).toMatchObject({ status: 400, reason: 'wrong_secret' })
    // what is off may lack one
    expect(await save('runs-fail', { ...rule, on: false, tell: [{ by: 'webhook', address: w.receiver.address('elsewhere') }] })).toMatchObject({ status: 200 })
    expect((await one('runs-fail')).secrets).toEqual([{ state: 'missing', changedBy: null, changedAt: null, oldUntil: null }])
    // and what no way needs any more is gone
    await until('the secrets of the old address are gone', async () => ((await w.t.owner`select 1 from alert_secrets where area_id = 'finance'`) as unknown[]).length === 0)
  })

  test('hears what cannot be right with its field, and nothing of it is kept or said again', async () => {
    const wrong: Array<[rule: unknown, field: string, says: RegExp]> = [
      [{ tell: [MAIL] }, 'rule.when', /missing/], [{ when: { kind: 'moon' }, tell: [MAIL] }, 'rule.when.kind', /./], [{ when: { ...FAILED, percent: 100 }, tell: [MAIL] }, 'rule.when.percent', /99/], [{ when: FAILED, tell: [] }, 'rule.tell', /nobody/],
      [{ when: FAILED, tell: [{ by: 'email' }] }, 'rule.tell.0', /nobody/], [{ when: FAILED, tell: [{ by: 'email', people: ['no address'] }] }, 'rule.tell.0.people.0', /address/], [{ when: FAILED, tell: [{ by: 'email', group: true }] }, 'rule.tell.0.group', /approval/],
      [{ when: FAILED, tell: [MAIL], againMinutes: 5 }, 'rule.againMinutes', /15/], [{ when: FAILED, tell: [MAIL, MAIL] }, 'rule.tell.1', /twice/], [{ when: { kind: 'connection_away' }, tell: [MAIL] }, 'rule.forMinutes', /missing/],
      [{ when: FAILED, tell: [MAIL], quiet: { from: '22:00' } }, 'rule.quiet.to', /missing/], [{ when: { kind: 'budget', budget: 'not-there', percent: 80 }, tell: [MAIL] }, 'rule.when.budget', /no budget/], [{ when: { ...FAILED, agent: 'clerk' }, tell: [MAIL] }, 'rule.when.agent', /package/],
      // no call goes to a machine of our own network, and none without encryption
      ...([['https://10.0.0.7/x', /in your own network/], ['https://169.254.169.254/latest', /never calls/], ['http://on-call.example.com/x', /https/], ['on-call', /./]] as const).map(([address, says]): [unknown, string, RegExp] => [{ when: FAILED, tell: [{ by: 'webhook', address }] }, 'rule.tell.0.address', says]),
    ]
    for (const [rule, field, says] of wrong) expect([field, await save('wrong', rule as object, JSON.stringify(rule).includes('webhook') ? { 0: SECRET } : {})]).toMatchObject([field, { status: 400, fields: expect.arrayContaining([{ field, message: expect.stringMatching(says) }]) }])
    const TEAMS = { by: 'teams', name: 'Finance agents' }
    const secrets: Array<[way: object, value: string, says: RegExp]> = [
      [HOOK(), 'whsec_c2hvcnQ=', /too short/], [HOOK(), '', /empty/], [TEAMS, 'http://plain.example.com/x', /https/], [TEAMS, 'https://acme.webhook.office.com/webhookb2/a-secret-word', /switched off/], [TEAMS, 'https://192.168.1.7/a-secret-word', /in your own network/], [MAIL, 'a-secret-word', /needs one/],
    ]
    for (const [way, value, says] of secrets) {
      const answer = await save('wrong', { when: FAILED, tell: [way] }, { 0: value })
      expect([value, answer]).toMatchObject([value, { status: 400, reason: 'wrong_secret', fields: [{ field: 'secrets.0', message: expect.stringMatching(says) }] }])
      if (value !== '') expect(JSON.stringify(answer)).not.toContain(value)
    }
    for (const body of [{}, [], { rule: { when: FAILED, tell: [MAIL] }, reason: 'x' }, { rule: { when: FAILED, tell: [MAIL] }, replaces: null, reason: '' }, { rule: 'x', replaces: null, reason: 'Why not' }]) expect((await ask('PUT', '/alerts/wrong', body)).status).toBe(400)
    for (const name of ['Not-a-name', 'a'.repeat(65), '-x']) expect((await ask('PUT', `/alerts/${name}`, { rule: { when: FAILED, tell: [MAIL] }, replaces: null, reason: 'Why not' })).status).toBe(400)
    expect((await listed()).alerts).toEqual([])
    expect(((await w.t.owner`select 1 from alert_secrets`) as unknown[]).length).toBe(0)
  })

  test('and another one at the same moment: one of them wins, and the same request twice is one change', async () => {
    const body = (percent: number, replaces: number | null) => ({ rule: { when: { ...FAILED, percent }, tell: [HOOK()] }, secrets: { 0: SECRET }, replaces, reason: 'We want to know' })
    const twice = await Promise.all([ask('PUT', '/alerts/runs-fail', body(5, null)), ask('PUT', '/alerts/runs-fail', body(5, null))])
    expect(twice.map(({ status }) => status)).toEqual([200, 200])
    expect(new Set(twice.map(({ body: answer }) => answer.number)).size).toBe(1)
    const { change } = await one('runs-fail')
    const both = await Promise.all([ask('PUT', '/alerts/runs-fail', body(6, change)), ask('PUT', '/alerts/runs-fail', body(7, change), max)])
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.reason).toBe('behind')
  })

  test('sends a test of what is not saved yet: the email goes to nobody else, and what does not work says why', async () => {
    const [gone, before] = [w.receiver.address('gone'), (await mailsOf(w.t)).length]
    w.receiver.says = ({ path }) => (path === '/gone' ? 410 : 200)
    const tell = [MAIL, HOOK(), { by: 'teams', name: 'Finance agents' }, { by: 'webhook', address: gone }]
    const { status, body } = await ask('POST', '/alerts/not-saved/test', { tell, secrets: { 1: SECRET, 2: w.receiver.address('workflows/a1'), 3: SECRET } })
    expect([status, body.ways]).toEqual([200, [{ by: 'email', ok: true, status: null, code: null, problem: null }, { by: 'webhook', ok: true, status: 200, code: null, problem: null }, { by: 'teams', ok: true, status: 200, code: null, problem: null }, { by: 'webhook', ok: false, status: 410, code: 'answer', problem: expect.any(String) }]])
    expect((await mailsOf(w.t)).slice(before).map((mail) => /^To: (.*)$/m.exec(mail)![1]!.trim())).toEqual(['ada@acme.test'])
    expect(w.receiver.got.map(({ text }) => text.includes('This is a test, and nothing is wrong'))).toEqual([true, true, true])
    // without what it needs, it says so and calls nobody
    w.receiver.got.length = 0
    expect((await ask('POST', '/alerts/not-saved/test', { tell: [HOOK()] })).body.ways).toEqual([{ by: 'webhook', ok: false, status: null, code: 'no_secret', problem: expect.stringMatching(/secret/) }])
    expect(w.receiver.got).toEqual([])
    for (const wrong of [{ tell: [] }, { tell: [{ by: 'pigeon' }] }, {}, { tell: [MAIL], more: 1 }]) expect((await ask('POST', '/alerts/not-saved/test', wrong)).status).toBe(400)
    expect((await ask('POST', '/alerts/not-saved/test', { tell: [{ by: 'webhook', address: 'https://10.0.0.7/x' }], secrets: { 0: SECRET } })).body.ways).toEqual([{ by: 'webhook', ok: false, status: null, code: 'host_inside', problem: expect.stringMatching(/network/) }])
    // what is never kept is not called for a test either
    const unsafe = await ask('POST', '/alerts/not-saved/test', { tell: [HOOK(), { by: 'webhook', address: HOOK().address.replace('https:', 'http:') }, { by: 'webhook', address: 'x' }], secrets: { 0: SECRET, 1: SECRET, 2: SECRET } })
    expect([unsafe.status, unsafe.body.error.fields]).toEqual([400, [{ field: 'tell.1.address', message: expect.stringMatching(/https/) }, { field: 'tell.2.address', message: expect.stringMatching(/address/) }]])
    expect(w.receiver.got).toEqual([])
    expect(await told()).toEqual([])
  })

  test('takes one away while it lasts: whoever was told hears it, and its secret is gone', async () => {
    await save('runs-fail', { when: FAILED, tell: [HOOK()] }, { 0: SECRET })
    await endRuns(w.t, 'failed', 3)
    await until('it is told', () => w.receiver.got[0])
    expect((await one('runs-fail')).now).toEqual([expect.objectContaining({ overAt: null, about: {}, isTaken: false })])
    await ask('POST', '/settings/alerts.runs-fail/back', { to: 0, replaces: (await one('runs-fail')).change, reason: 'Nobody needs it' })
    const over = await until('it is over', async () => (await told()).find(({ overAt }: { overAt: string | null }) => overAt !== null))
    expect([over.overWhy, over.found.failed]).toEqual(['removed', 3])
    expect(((await w.t.owner`select 1 from alert_secrets`) as unknown[]).length).toBe(0)
  })

  test('sees that a budget, which an alert names, is gone', async () => {
    const made = await ask('PUT', '/settings/budgets.of-the-area', { value: { for: 'area', per: 'month', runs: 10, atEnd: 'warn' }, replaces: null, reason: 'For a test' })
    expect(await save('budget', { when: { kind: 'budget', budget: 'of-the-area', percent: 80 }, tell: [MAIL] })).toMatchObject({ status: 200 })
    expect((await one('budget')).isGone).toBe(false)
    expect((await ask('POST', '/settings/budgets.of-the-area/back', { to: 0, replaces: made.body.number, reason: 'For a test' })).status).toBe(200)
    expect((await one('budget')).isGone).toBe(true)
  })
})

describe('whoever was told', () => {
  const mayTake = async (id: string, who: TestCaller) => (await ask('GET', `/told-alerts/${id}`, undefined, who)).body.mayTake

  test('without a role that sees runs sees this alert and no other, takes it, and nobody else has to', async () => {
    await save('runs-fail', { when: FAILED, tell: [{ by: 'email', people: ['mia@acme.test'] }] })
    await save('other', { when: { ...FAILED, percent: 6 }, tell: [MAIL] })
    const pages = async (who: TestCaller) => (await call(program, who, 'GET', '/api/v1/me')).body.areas.map(({ sees }: { sees: { alerts?: boolean } }) => sees.alerts)
    expect([await pages(otto), await pages(mia)]).toEqual([[true], [false]])
    await endRuns(w.t, 'failed', 3)
    await until('both are told', async () => (await told()).filter(({ messages }: { messages: Array<{ state: string }> }) => messages[0]?.state === 'sent').length === 2)
    expect(await listed(mia)).toMatchObject({ seesAll: false, canChange: false, alerts: [], proposals: [] })
    const [hers, ...more] = await told(mia)
    expect([hers.alert, more]).toEqual(['runs-fail', []])
    // the page is in her navigation from now on
    expect(await pages(mia)).toEqual([true])
    const other = (await told()).find(({ alert }: { alert: string }) => alert === 'other').id
    for (const [method, path] of [['GET', ''], ['PUT', '/taker'], ['DELETE', '/taker']] as const) expect((await ask(method, `/told-alerts/${other}${path}`, undefined, mia)).status).toBe(404)
    expect([await mayTake(hers.id, mia), await mayTake(hers.id, otto), await mayTake(other, otto)]).toEqual([true, true, true])
    // somebody who only looks at everything takes nothing
    const una = await addPerson(program, 'Una', { finance: ['auditor'] })
    expect([await mayTake(other, una), (await ask('PUT', `/told-alerts/${other}/taker`, undefined, una)).status, (await ask('DELETE', `/told-alerts/${other}/taker`, undefined, una)).status]).toEqual([false, 403, 403])
    // two at the same moment: one of them has it, and both hear who
    const both = await Promise.all([mia, otto].map((who) => ask('PUT', `/told-alerts/${hers.id}/taker`, undefined, who)))
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect(new Set(both.map(({ body }) => body.by.name)).size).toBe(1)
    expect(both.map(({ body }) => body.isYou).toSorted()).toEqual([false, true])
    expect((await told()).find(({ id }: { id: string }) => id === hers.id)).toMatchObject({ taken: { by: both[0]!.body.by }, againAt: null })
    expect((await one('runs-fail')).now[0].isTaken).toBe(true)
    // the other one gives it back
    expect([await ask('DELETE', `/told-alerts/${hers.id}/taker`, undefined, otto), await ask('DELETE', `/told-alerts/${hers.id}/taker`, undefined, otto)].map(({ status, body }) => [status, body?.error?.reason])).toEqual([[204, undefined], [409, 'not_taken']])
    expect((await told(mia))[0]).toMatchObject({ taken: null, againAt: expect.any(String) })
    const events = (await w.t.owner`select type, actor_id as by from area_events where area_id = 'finance' and type in ('alert.taken', 'alert.given_back') order by number desc limit 2`) as Array<{ type: string; by: string }>
    expect(events).toEqual([{ type: 'alert.given_back', by: otto.id }, { type: 'alert.taken', by: both[0]!.body.by.id }])
  })

  test('looks for it by its name, and sees what is over', async () => {
    await save('runs-fail', { when: FAILED, tell: [HOOK()] }, { 0: SECRET })
    await save('of-a-package', { when: { ...FAILED, package: 'refunds' }, tell: [MAIL] })
    await endRuns(w.t, 'failed', 3)
    await until('both are told', async () => (await told()).length === 2)
    const names = async (query: string) => (await told(ada, query)).map(({ alert }: { alert: string }) => alert).toSorted()
    expect([await names('?search=PACK'), await names('?alert=runs-fail'), await names('?state=over'), await names('?state=now'), await names('?search=no%25such')]).toEqual([['of-a-package'], ['runs-fail'], [], ['of-a-package', 'runs-fail'], []])
    const first = (await ask('GET', '/told-alerts?limit=1')).body
    const second = (await ask('GET', `/told-alerts?limit=1&after=${encodeURIComponent(first.next)}`)).body
    expect([first.entries[0].alert, second.entries[0].alert].toSorted()).toEqual(['of-a-package', 'runs-fail'])
    expect(second.next).toBeNull()
    // what is not over stands there however long ago it was told
    await w.t.owner`update alert_times set opened_at = opened_at - interval '8 days', since = since - interval '8 days' where area_id = 'finance'`
    expect(await names('?days=7')).toEqual(['of-a-package', 'runs-fail'])
    for (const query of ['?after=x', '?limit=0', '?state=soon', '?alert=A', '?days=91']) expect((await ask('GET', `/told-alerts${query}`)).status).toBe(400)
    await save('runs-fail', { when: FAILED, tell: [HOOK()], on: false })
    const over = await until('it is over', async () => (await told(ada, '?state=over'))[0])
    expect([over.alert, over.overWhy]).toEqual(['runs-fail', 'off'])
    expect([await names('?days=7'), await names('?days=9')]).toEqual([['of-a-package'], ['of-a-package', 'runs-fail']])
    expect((await ask('PUT', `/told-alerts/${over.id}/taker`, undefined, otto)).body.error.reason).toBe('over')
    expect(await mayTake(over.id, otto)).toBe(false)
  })
})

test('who may do what: whoever looks after the area reads, only an administrator changes, and another area is not there', async () => {
  await save('runs-fail', { when: FAILED, tell: [MAIL] })
  const rule = { when: FAILED, tell: [MAIL] }
  const tries = [['GET', '/alerts'], ['PUT', '/alerts/mine', { rule, replaces: null, reason: 'I want it' }], ['POST', '/alerts/mine/test', { tell: [MAIL] }], ['POST', '/alert-proposals', { reason: 'I want it' }], ['GET', '/told-alerts']] as const
  const statuses = async (who: TestCaller) => Promise.all(tries.map(async ([method, path, body]) => (await ask(method, path, body, who)).status))
  const [builder, auditor, other] = await Promise.all([addPerson(program, 'Bea', { finance: ['builder'] }), addPerson(program, 'Udo', { finance: ['auditor'] }), addPerson(program, 'Sam', { sales: ['administrator'] })])
  for (const who of [otto, builder, auditor, mia]) expect(await statuses(who)).toEqual([200, 403, 403, 403, 200])
  expect(await statuses(await addKey(program, 'finance', 'administrator'))).toEqual([200, 403, 403, 403, 200])
  expect(await statuses(other)).toEqual([404, 404, 404, 404, 404])
  for (const who of [otto, builder, auditor]) expect(await listed(who)).toMatchObject({ seesAll: true, canChange: false, alerts: [{ alert: 'runs-fail', titles: {} }], roles: expect.arrayContaining([{ role: 'operator', people: 1 }]) })
  expect((await listed(mia)).roles).toEqual([])
  await save('runs-fail', { when: { ...FAILED, package: 'refunds', agent: 'clerk' }, tell: [MAIL] })
  expect(await one('runs-fail')).toMatchObject({ titles: {} })
})

describe('the settings file', () => {
  /** The same database, with other settings. The first program goes on. */
  const withText = async (change: (text: string) => string, options: ProgramOptions = {}, off?: Off) => w.t.start({ parts: ({ areaSettingsPart, alerts }) => [areaSettingsPart, alerts], ...QUICK, ...options }, w.t.settings(change, off))

  test('sets up alerts that nobody changes on a page when they are locked, and that two people change when it says so', async () => {
    const ofFile = (more: string) => (text: string) => text.replace('    name: Finance\n', `    name: Finance\n    alerts: { of-the-file: { when: { kind: queue_long, runs: 7 }, tell: [{ by: email, roles: [operator] }] } }\n${more}`)
    const rule = { when: { kind: 'queue_long', runs: 8 }, tell: [MAIL] }
    const body = { rule, replaces: null, reason: 'We want to know' }
    const locked = await withText(ofFile('    locked: [alerts]\n'))
    expect((await call(locked, ada, 'GET', at('/alerts'))).body).toMatchObject({ canChange: false, locked: true, alerts: [{ alert: 'of-the-file', from: 'file', locked: true, change: null, rule: { when: { runs: 7 } } }] })
    for (const path of ['/alerts/of-the-file', '/alerts/new']) expect((await call(locked, ada, 'PUT', at(path), body)).body.error.reason).toBe('locked')
    expect((await call(locked, ada, 'POST', at('/alert-proposals'), { reason: 'We want to know' })).body.error.reason).toBe('locked')
    await locked.stop()

    const two = await withText(ofFile('    twoPeople: [alerts]\n'))
    expect((await call(two, ada, 'GET', at('/alerts'))).body.twoPeople).toBe(true)
    const waits = (await call(two, ada, 'PUT', at('/alerts/of-the-file'), body)).body
    expect(waits).toEqual({ state: 'waits', number: null, proposal: expect.any(String) })
    expect((await call(two, ada, 'GET', at('/alerts'))).body.alerts[0].rule.when.runs).toBe(7)
    const { proposals } = (await call(two, max, 'GET', at('/settings/proposals'))).body
    expect((await call(two, max, 'POST', at(`/settings/proposals/${waits.proposal}/approve`), { digest: proposals[0].digest })).status).toBe(200)
    expect((await call(two, ada, 'GET', at('/alerts'))).body.alerts[0]).toMatchObject({ from: 'page', rule: { when: { runs: 8 } } })
    await two.stop()
  })

  test('without the part "settings" is the only place, and without the part "alerts" nothing of it is there', async () => {
    const only = await withText((text) => text.replace('quality, settings]', 'quality]'), {}, { finance: ['settings'] })
    expect((await call(only, ada, 'GET', at('/alerts'))).body).toMatchObject({ canChange: false, locked: true })
    expect((await call(only, ada, 'PUT', at('/alerts/new'), { rule: { when: FAILED, tell: [MAIL] }, replaces: null, reason: 'We want to know' })).body.error.reason).toBe('only_in_file')
    await only.stop()
    await save('runs-fail', { when: FAILED, tell: [HOOK()] }, { 0: SECRET })
    await program.stop()
    program = await w.t.start(QUICK, w.t.settings((text) => text.replaceAll('[alerts, ', '['), ['alerts']))
    await endRuns(w.t, 'failed', 3)
    for (const [method, path] of [['GET', '/alerts'], ['GET', '/told-alerts'], ['POST', '/alert-proposals'], ['PUT', '/alerts/new']] as const) expect((await ask(method, path, method === 'GET' ? undefined : {})).status).toBe(404)
    await Bun.sleep(1_000)
    expect([w.receiver.got, ((await w.t.owner`select 1 from alert_times`) as unknown[]).length]).toEqual([[], 0])
    await program.stop()
    program = await w.t.start(QUICK)
    // with the part on again it goes on where it was
    await until('it is told', () => w.receiver.got[0])
  })

  test('says what is wrong with its line, before anything starts', async () => {
    const told = async (line: string) => { try { w.t.settings((text) => text.replace('    name: Sales\n', `    name: Sales\n    alerts: { a: ${line} }\n`)); return 'fine' } catch (err) { return (err as Error).message } }
    expect(await told('{ when: { kind: queue_long, runs: 7 }, tell: [{ by: email, roles: [operator] }] }')).toBe('fine')
    expect(await told('{ when: { kind: budget, percent: 80 }, tell: [{ by: email, roles: [operator] }] }')).toMatch(/areas\.sales\.alerts\.a\.when\.kind.*features: \[budgets\]/s)
    expect(await told('{ when: { kind: queue_long, runs: 7 }, tell: [] }')).toMatch(/areas\.sales\.alerts\.a\.tell.*nobody/s)
    expect(await told('{ when: { kind: queue_long, runs: 7 }, tell: [{ by: webhook, address: "http://on-call.example.com" }] }')).toMatch(/areas\.sales\.alerts\.a\.tell\.0\.address.*https/s)
  })
})

test('an installation without a mail server asks where the proposed alerts go, and says so', async () => {
  const bare = await createInstallation((text) => text.replace('mail:\n  folder: ./mail\n', '').replaceAll(/( {4}name: \w+\n)/g, '$1    features: [alerts, settings]\n') + 'network: { insideHosts: [localhost] }\n')
  try {
    const own = await bare.start({ ...QUICK, parts: ({ areaSettingsPart, alerts }) => [areaSettingsPart, alerts] })
    const eve = await addPerson(own, 'Eve', { finance: ['administrator'] })
    const press = (body: object) => call(own, eve, 'POST', at('/alert-proposals'), { reason: 'We want to know', ...body })
    expect((await call(own, eve, 'GET', at('/alerts'))).body).toMatchObject({ sendsMail: false, canChange: true })
    expect((await press({})).body.error.fields).toEqual([{ field: 'instead', message: expect.stringContaining('no emails') }])
    expect((await press({ instead: { way: HOOK(), secret: 'whsec_c2hvcnQ=' } })).body.error).toMatchObject({ reason: 'wrong_secret', fields: [{ field: 'secrets.0' }] })
    expect((await call(own, eve, 'GET', at('/alerts'))).body.alerts).toEqual([])
    expect((await press({ instead: { way: HOOK(), secret: SECRET } })).body.made).toHaveLength(ALL_ON ? 10 : 8)
    expect((await call(own, eve, 'GET', at('/alerts'))).body.alerts.every(({ rule, secrets }: { rule: { tell: unknown[] }; secrets: Array<{ state: string }> }) => rule.tell.length === 1 && secrets[0]!.state === 'kept')).toBe(true)
  } finally {
    await bare.drop()
  }
})
