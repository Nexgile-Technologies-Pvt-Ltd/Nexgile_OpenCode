/**
 * The page "New parts" of an area (RDY-1, #2127), over HTTP with the whole program: who may turn what, two copies that hear of it, what is fixed, what
 * is missing, what stands still, and that a part that goes off and on again has lost nothing. The words of each part have their own test in
 * packages/agent-spec/src/parts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { AREA_FEATURES } from '../features.ts'
import { LOOK_EVERY_MS } from '../area-settings-part.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

const PAGE = '/api/v1/areas/finance/new-parts'
const WHY = 'We want to try it.'

interface World {
  t: TestInstallation
  program: Program
  ada: TestCaller
  max: TestCaller
}
const desk = new HelpdeskWorld()
const installed: TestInstallation[] = []
/** A copy that answers and hears of changes. Only one in a process has an engine. */
const COPY: ProgramOptions = { fetch: desk.fetch, parts: ({ areaSettingsPart }) => [areaSettingsPart] }
/** The settings file names `files` alone, unless `more` says otherwise. */
async function worldOf(more: string[] = [], features = 'files'): Promise<World> {
  const t = await createInstallation((text) => desk.settings(text).replaceAll('features: [chat]', `features: [${features}]`).replace(/^( {4})timeZone: /m, `${more.map((line) => `$1${line}\n`).join('')}$1timeZone: `), undefined, { off: 'as-written' })
  for (const before of installed.splice(0)) await before.drop()
  installed.push(t)
  const program = await t.start({ fetch: desk.fetch })
  return { t, program, ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), max: await addPerson(program, 'Max', { finance: ['administrator'] }) }
}
afterAll(async () => {
  for (const t of installed) await t.drop()
  await desk.stop()
})

const list = async (program: Program, who: TestCaller): Promise<any> => (await call(program, who, 'GET', PAGE)).body
const partOf = async (program: Program, who: TestCaller, name: string): Promise<any> => (await list(program, who)).parts.find((one: { name: string }) => one.name === name)
/** Turns parts as somebody who has seen the newest change of each. */
async function turn(program: Program, who: TestCaller, parts: Record<string, boolean>, more: { knows?: string[]; reason?: string } = {}) {
  const now = (await list(program, who)).parts as Array<{ name: string; change: { number: number } | null }>
  return call(program, who, 'POST', PAGE, { parts: Object.entries(parts).map(([part, on]) => ({ part, on, replaces: now.find(({ name }) => name === part)!.change?.number ?? null })), reason: WHY, ...more })
}
const refusal = ({ status, body: { error } }: { status: number; body: any }) => ({ status, reason: error?.reason, fields: error?.fields })
const isOn = async (program: Program, who: TestCaller, name: string): Promise<boolean> => (await partOf(program, who, name)).state === 'on'

describe('what the page shows', () => {
  let w: World
  beforeAll(async () => {
    w = await worldOf()
  })

  test('each part once, what the settings file names, what is missing, and nobody who has turned one yet', async () => {
    const { program, ada } = w
    const { timeZone, parts, waiting } = await list(program, ada)
    expect([timeZone, waiting, parts.map(({ name }: { name: string }) => name)]).toEqual(['Europe/Berlin', [], AREA_FEATURES as never])
    const byName = Object.fromEntries(parts.map((one: { name: string }) => [one.name, one]))
    expect(byName.files).toEqual({ name: 'files', state: 'on', from: 'file', fixed: 'in_file', lacks: [], needs: expect.any(Array), change: null })
    expect(byName.chat).toEqual({ name: 'chat', state: 'off', from: 'nobody', fixed: null, lacks: [], needs: [], change: null })
    expect(byName.channels.lacks).toEqual(['chat'])
    // this installation has no service of the sealed boxes, and an administrator can connect an account outside; no Studio on its pages, and a model for "main"
    expect(byName.sealed_box.needs).toEqual([{ kind: 'box', must: false, roles: [], isThere: false, why: null }])
    expect(byName.knowledge_facts.needs).toEqual([expect.objectContaining({ kind: 'model', must: true, isThere: true, why: null })])
  })

  test('only an administrator who is a person turns parts. The auditor reads, and nobody else and no key gets in', async () => {
    const { program } = w
    const body = { parts: [{ part: 'chat', on: true, replaces: null }], reason: WHY }
    for (const role of ['administrator', 'auditor', 'operator', 'builder', 'approver', 'employee', 'finance-lead']) {
      const person = await addPerson(program, role, { finance: [role] })
      expect([role, (await call(program, person, 'GET', PAGE)).status]).toEqual([role, role === 'administrator' || role === 'auditor' ? 200 : 403])
      if (role !== 'administrator') expect([role, (await call(program, person, 'POST', PAGE, body)).status]).toEqual([role, 403])
    }
    expect((await call(program, await addKey(program, 'finance', 'administrator'), 'POST', PAGE, body)).status).toBe(403)
    const elsewhere = await addPerson(program, 'Sam', { sales: ['administrator'] })
    const [there, nowhere] = [await call(program, elsewhere, 'GET', PAGE), await call(program, elsewhere, 'GET', '/api/v1/areas/nowhere/new-parts')]
    expect([there.status, nowhere.status]).toEqual([404, 404])
    expect(there.body.error.message).toBe(nowhere.body.error.message)
    expect((await list(program, w.ada)).parts.filter(({ change }: any) => change !== null)).toEqual([])
  })

  test('a request that is not right names its field, and turns nothing', async () => {
    const { program, ada } = w
    const good = { part: 'chat', on: true, replaces: null }
    for (const [body, field] of [
      [{}, 'parts'], [{ parts: [], reason: WHY }, 'parts'], [{ parts: [good] }, 'reason'], [{ parts: [good], reason: '  ' }, 'reason'], [{ parts: [{ ...good, part: 'chatt' }], reason: WHY }, 'parts.0.part'],
      [{ parts: [{ ...good, on: 'yes' }], reason: WHY }, 'parts.0.on'], [{ parts: [{ part: 'chat', on: true }], reason: WHY }, 'parts.0.replaces'], [{ parts: [good, good], reason: WHY }, 'parts'],
      [{ parts: [{ ...good, colour: 1 }], reason: WHY }, 'parts.0'], [{ parts: [good], reason: 'x'.repeat(100_000) }, 'reason'],
    ] as const) {
      const { status, body: { error } } = await call(program, ada, 'POST', PAGE, body)
      expect([field, status, error.fields?.some(({ field: one }: { field: string }) => one.startsWith(field))]).toEqual([field, 400, true])
    }
    expect((await call(program, ada, 'GET', `${PAGE}/chatt/stops`)).status).toBe(400)
    expect(await isOn(program, ada, 'chat')).toBe(false)
  })
})

describe('turning a part on and off', () => {
  let w: World
  /** Another copy of the Runtime on the same database, that nobody tells anything. */
  let second: Program
  let emma: Talker
  beforeAll(async () => {
    w = await worldOf()
    second = await w.t.start(COPY)
    emma = new Talker(() => second, await addPerson(w.program, 'Emma', { finance: ['employee'] }))
  })

  test('chat goes on at one copy, and the other one answers within five seconds and an employee has an answer within ten', async () => {
    const { program, ada, t } = w
    expect((await emma.ask('GET', '/chat-agents')).status).toBe(404)
    await helpdeskIn(program)
    desk.script = (): Says => 'Yes, it is paid.'
    const began = performance.now()
    const answer = await turn(program, ada, { chat: true })
    expect([answer.status, answer.body]).toEqual([200, { parts: [{ part: 'chat', state: 'changed', number: 1, proposal: null }] }])
    await until('the other copy answers', async () => (await emma.ask('GET', '/chat-agents')).status === 200, 5_000)
    const first = performance.now() - began
    expect(first).toBeLessThan(5_000)
    expect(wordsOf(await emma.answer(await emma.begin('Is INV-1 paid?')))).toBe('Yes, it is paid.')
    expect(performance.now() - began).toBeLessThan(10_000)
    console.log(`[new-parts] the second copy answered after ${Math.round(first)} ms, and the agent after ${Math.round(performance.now() - began)} ms`)
    // the copy did not hear it only because somebody asked: its background work for the part goes on by itself
    expect(LOOK_EVERY_MS).toBeLessThan(5_000)
    expect(t.lines.filter(({ event }) => event === 'part_turned').map(({ part, on, by }) => ({ part, on, by }))).toEqual([{ part: 'chat', on: true, by: ada.id }])
  })

  test('what stands still is said before, whoever turns it off has read it, and both copies have no address for it any more', async () => {
    const { program, ada } = w
    const { stops } = (await call(program, ada, 'GET', `${PAGE}/chat/stops`)).body
    expect(stops).toEqual([{ what: 'conversations', count: 1, names: [], code: 'stops_conversations' }])
    const asked = await turn(program, ada, { chat: false })
    expect(refusal(asked)).toEqual({ status: 409, reason: 'to_confirm', fields: [{ field: 'knows.stops_conversations', message: '1 conversation is open.' }] })
    expect(await isOn(second, ada, 'chat')).toBe(true)
    expect((await turn(program, ada, { chat: false }, { knows: ['stops_conversations'], reason: 'Not this month.' })).status).toBe(200)
    expect((await new Talker(() => program, emma.who).ask('GET', '/chat-agents')).status).toBe(404)
    await until('the other copy has it off too', async () => (await emma.ask('GET', '/conversations')).status === 404, 5_000)
    expect((await call(program, emma.who, 'GET', '/api/v1/me')).body.areas[0].features).toEqual(['files'])
  })

  test('on again: the same conversation is there and goes on', async () => {
    const { program, ada } = w
    expect((await turn(program, ada, { chat: true })).status).toBe(200)
    await until('the other copy has it', async () => (await emma.ask('GET', '/conversations')).status === 200, 5_000)
    const { conversations } = (await emma.ask('GET', '/conversations')).body
    expect(conversations).toHaveLength(1)
    const { messages } = (await emma.ask('GET', `/conversations/${conversations[0].id}/messages`)).body
    expect(messages.map(wordsOf)).toEqual(['Is INV-1 paid?', 'Yes, it is paid.'])
    desk.script = (): Says => 'Yes, I am still here.'
    expect(wordsOf(await emma.answer(await emma.send({ conversation: conversations[0].id }, 'Are you there?')))).toBe('Yes, I am still here.')
  })

  test('the record says who turned which part when and why, and so does the page', async () => {
    const { program, ada, t } = w
    const { changes, next } = (await call(program, ada, 'GET', `${PAGE}/changes`)).body
    expect(changes.map(({ part, on, by, reason }: any) => [part, on, by.name, reason])).toEqual([['chat', true, 'Ada', WHY], ['chat', false, 'Ada', 'Not this month.'], ['chat', true, 'Ada', WHY]])
    expect(next).toBeNull()
    expect((await call(program, ada, 'GET', `${PAGE}/changes?part=chat&limit=1`)).body).toMatchObject({ changes: [{ number: 3 }], next: 3 })
    expect((await call(program, ada, 'GET', `${PAGE}/changes?part=quality`)).body).toEqual({ changes: [], next: null })
    const events = (await t.owner`select actor_id as by, details from area_events where area_id = 'finance' and type = 'setting.changed' order by number`) as Array<{ by: string; details: Record<string, unknown> }>
    expect(events.map(({ by, details: { name, on, reason, knew } }) => ({ by, name, on, reason, knew }))).toEqual([
      { by: ada.id, name: 'parts.chat', on: true, reason: WHY, knew: undefined },
      { by: ada.id, name: 'parts.chat', on: false, reason: 'Not this month.', knew: ['stops_conversations'] },
      { by: ada.id, name: 'parts.chat', on: true, reason: WHY, knew: undefined },
    ])
  })
})

test('a release that needs a part says which button to press, and when that part goes off, so does the list of the problems until it is on again', async () => {
  const { program, ada } = await worldOf()
  const pressIt = 'An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside "Several models for each role".'
  const change = { change: { 'agents/refunds.yaml': ['max_model_calls: 12', 'max_model_calls: 12\ntemperature: "0.2"'] as [string, string] } }
  await expect(helpdeskIn(program, change)).rejects.toThrow(pressIt)
  expect((await turn(program, ada, { models: true })).status).toBe(200)
  await helpdeskIn(program, { ...change, version: '1.0.1' })
  const olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  const lacking = async () => ((await call(program, olga, 'GET', '/api/v1/areas/finance/troubles')).body.troubles as Array<{ code: string; message: string }>).filter(({ code }) => code === 'release.lacks').map(({ message }) => message.includes(pressIt))
  expect(await lacking()).toEqual([])
  const { stops } = (await call(program, ada, 'GET', `${PAGE}/models/stops`)).body
  expect(stops).toContainEqual({ what: 'releases', count: 1, names: ['helpdesk'], code: 'stops_releases' })
  expect((await turn(program, ada, { models: false }, { knows: stops.map(({ code }: { code: string }) => code) })).status).toBe(200)
  await until('the problem is there', async () => (await lacking())[0] === true)
  expect((await turn(program, ada, { models: true })).status).toBe(200)
  await until('the problem is over', async () => (await lacking()).length === 0)
})

describe('what holds a part back', () => {
  test('the settings file: what it names no page turns off, and what it locks no page turns on', async () => {
    const { program, ada, t } = await worldOf(['locked: [parts.web]'])
    expect(await partOf(program, ada, 'web')).toMatchObject({ state: 'off', fixed: 'locked' })
    for (const [part, on] of [['files', false], ['files', true], ['web', true]] as const) {
      expect([part, on, refusal(await call(program, ada, 'POST', PAGE, { parts: [{ part, on, replaces: null }], reason: WHY }))]).toMatchObject([part, on, { status: 403, reason: 'locked', fields: [{ field: `parts.${part}` }] }])
    }
    // whoever writes the same part into the file later has the last word, and the change of the page holds again when the line is gone
    expect((await turn(program, ada, { runs: true })).status).toBe(200)
    expect((await turn(program, ada, { runs: false })).status).toBe(200)
    const both = await t.start(COPY, t.settings((text) => text.replace('features: [files]', 'features: [files, runs]')))
    expect(await partOf(both, ada, 'runs')).toMatchObject({ state: 'on', from: 'file', fixed: 'in_file' })
    expect(await partOf(program, ada, 'runs')).toMatchObject({ state: 'off', from: 'page', fixed: null })
  })

  test('what is missing: a model, a box, and the parts under it, which go on together or not at all', async () => {
    // the service of the sealed boxes is not in the settings, and they say that code runs nowhere else
    const { program, ada } = await worldOf(['outside: { places: [] }'])
    const box = await turn(program, ada, { sealed_box: true })
    expect(refusal(box)).toMatchObject({ status: 400, reason: 'not_usable', fields: [{ field: 'parts.sealed_box', message: expect.stringContaining('the service of the sealed boxes') }] })
    const alone = await turn(program, ada, { knowledge_facts: true })
    expect(refusal(alone)).toMatchObject({ status: 400, reason: 'not_usable', fields: [{ field: 'parts.knowledge_facts', message: expect.stringContaining('needs the part "knowledge" (Knowledge bases)') }] })
    // the first of the two would be fine, and does not go on alone
    expect((await turn(program, ada, { chat: true, sealed_box: true })).status).toBe(400)
    expect(await isOn(program, ada, 'chat')).toBe(false)
    expect((await call(program, ada, 'GET', `${PAGE}/changes`)).body.changes).toEqual([])
    // in any order
    const both = await turn(program, ada, { knowledge_facts: true, knowledge: true })
    expect([both.status, both.body.parts.map(({ part, state }: any) => [part, state])]).toEqual([200, [['knowledge', 'changed'], ['knowledge_facts', 'changed']]])
    // the one below goes off: the one above waits for it, and goes on by itself
    const { stops } = (await call(program, ada, 'GET', `${PAGE}/knowledge/stops`)).body
    expect(stops).toEqual([{ what: 'parts', count: 1, names: ['knowledge_facts'], code: 'stops_parts' }])
    expect((await turn(program, ada, { knowledge: false }, { knows: ['stops_parts'] })).status).toBe(200)
    expect(await partOf(program, ada, 'knowledge_facts')).toMatchObject({ state: 'waits', from: 'page', lacks: ['knowledge'] })
    expect((await turn(program, ada, { knowledge: true })).status).toBe(200)
    expect(await isOn(program, ada, 'knowledge_facts')).toBe(true)
  })

  test('two administrators: the second one is told that somebody was faster, and the same request twice is one change', async () => {
    const { program, ada, max } = await worldOf()
    const request = (who: TestCaller, on: boolean, replaces: number | null) => call(program, who, 'POST', PAGE, { parts: [{ part: 'tours', on, replaces }], reason: WHY })
    const [one, other] = await Promise.all([request(ada, true, null), request(ada, true, null)])
    expect([one.status, other.status, one.body.parts[0].number, other.body.parts[0].number]).toEqual([200, 200, 1, 1])
    const answers = await Promise.all([request(ada, false, 1), request(max, false, 1)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(refusal(answers.find(({ status }) => status === 409)!)).toMatchObject({ reason: 'behind', fields: [{ field: 'parts.tours' }] })
    expect((await call(program, ada, 'GET', `${PAGE}/changes`)).body.changes).toHaveLength(2)
  })

  test('where the settings file asks for two, a part waits for the second one, also in an area whose part "settings" is off', async () => {
    const { program, ada, max } = await worldOf(['twoPeople: [parts]'])
    expect((await turn(program, ada, { tours: true })).body).toMatchObject({ parts: [{ part: 'tours', state: 'waits', number: null }] })
    expect(await isOn(program, ada, 'tours')).toBe(false)
    const [waits] = (await list(program, max)).waiting
    expect(waits).toMatchObject({ part: 'tours', on: true, by: { name: 'Ada' }, reason: WHY })
    const agree = (who: TestCaller, digest = waits.digest) => call(program, who, 'POST', `${PAGE}/waiting/${waits.id}/approve`, { digest })
    expect(refusal(await agree(ada))).toMatchObject({ status: 403, reason: 'own' })
    expect(refusal(await agree(max, '0'.repeat(64)))).toMatchObject({ status: 409, reason: 'other_value' })
    expect((await agree(max)).body).toMatchObject({ part: 'tours', state: 'changed', number: 1 })
    expect(await partOf(program, ada, 'tours')).toMatchObject({ state: 'on', change: { by: { name: 'Ada' }, approvedBy: { name: 'Max' } } })
    // and one is refused
    await turn(program, max, { runs: true })
    const [next] = (await list(program, ada)).waiting
    expect((await call(program, ada, 'POST', `${PAGE}/waiting/${next.id}/refuse`, { reason: 'Later.' })).body).toEqual({ state: 'refused' })
    expect([await isOn(program, ada, 'runs'), (await list(program, ada)).waiting]).toEqual([false, []])
    // a setting that waits is no part, and does not end here
    expect((await call(program, ada, 'POST', `${PAGE}/waiting/${crypto.randomUUID()}/refuse`, { reason: 'x' })).status).toBe(404)
  })
})

describe('turning a part off is no way around a rule', () => {
  const settingAt = (name: string) => `/api/v1/areas/finance/settings/${name}`
  const put = (w: World, name: string, value: unknown) => call(w.program, w.ada, 'PUT', settingAt(name), { value, replaces: null, reason: WHY })
  const holds = (w: World, name: 'content' | 'budgets'): any => w.program.runtime.areaSettings.of('finance', name)
  /** Off, by somebody who has read what stands still. */
  async function turnOff(w: World, part: string) {
    const { stops } = (await call(w.program, w.ada, 'GET', `${PAGE}/${part}/stops`)).body as { stops: Array<{ what: string; code: string; names: string[] }> }
    return { stops, answer: await turn(w.program, w.ada, { [part]: false }, { knows: stops.map(({ code }) => code) }) }
  }

  test('rules that are stricter in the Console than in the file: a second administrator agrees before the part "settings" goes off, and they hold again with it', async () => {
    const w = await worldOf()
    expect((await turn(w.program, w.ada, { settings: true })).status).toBe(200)
    const before = holds(w, 'content')
    expect((await put(w, 'content', { places: { to_model: { email: 'refuse' } } })).body).toMatchObject({ state: 'changed' })
    expect(holds(w, 'content').places.to_model.email).toBe('refuse')

    const { stops, answer } = await turnOff(w, 'settings')
    expect(stops).toMatchObject([{ what: 'looserRules', count: 1, names: ['content'] }, { what: 'settings', count: 1, names: ['content'] }])
    expect(answer.body).toMatchObject({ parts: [{ part: 'settings', state: 'waits', number: null }] })
    expect([await isOn(w.program, w.ada, 'settings'), holds(w, 'content').places.to_model.email]).toEqual([true, 'refuse'])

    const [waits] = (await list(w.program, w.max)).waiting
    const agree = (knows?: string[]) => call(w.program, w.max, 'POST', `${PAGE}/waiting/${waits.id}/approve`, { digest: waits.digest, ...(knows && { knows }) })
    // whoever agrees has read it too
    expect(refusal(await agree())).toMatchObject({ status: 409, reason: 'to_confirm' })
    expect((await agree(stops.map(({ code }) => code))).body).toMatchObject({ state: 'changed' })
    expect([await isOn(w.program, w.ada, 'settings'), holds(w, 'content').places.to_model.email]).toEqual([false, before.places.to_model.email])

    expect((await turn(w.program, w.ada, { settings: true })).body).toMatchObject({ parts: [{ state: 'changed' }] })
    expect(holds(w, 'content').places.to_model.email).toBe('refuse')
  })

  test('the rule that each sentence needs a source goes off with its part only when two want it, and a part without a rule needs one person', async () => {
    const w = await worldOf()
    expect((await turn(w.program, w.ada, { settings: true, answer_sources: true })).status).toBe(200)
    expect((await turnOff(w, 'answer_sources')).answer.body).toMatchObject({ parts: [{ state: 'changed' }] })
    await turn(w.program, w.ada, { answer_sources: true })
    expect((await put(w, 'content', { sources: { least: '0.9' } })).body).toMatchObject({ state: 'changed' })
    const { stops, answer } = await turnOff(w, 'answer_sources')
    expect(stops).toMatchObject([{ what: 'looserRules', names: ['content'] }])
    expect(answer.body).toMatchObject({ parts: [{ state: 'waits' }] })
    expect(await isOn(w.program, w.ada, 'answer_sources')).toBe(true)
  })

  test('the rule about texts without sense goes off with its part only when two want it, and cannot be written without the part', async () => {
    const w = await worldOf()
    expect((await turn(w.program, w.ada, { settings: true })).status).toBe(200)
    const without = await put(w, 'content', { sense: {} })
    expect([without.status, without.body.error.fields[0].field, without.body.error.fields[0].message]).toEqual([400, 'value.sense', expect.stringContaining('"organization_rules"')])
    await turn(w.program, w.ada, { organization_rules: true })
    expect((await put(w, 'content', { sense: {} })).body).toMatchObject({ state: 'changed' })
    const { stops, answer } = await turnOff(w, 'organization_rules')
    expect(stops).toMatchObject([{ what: 'looserRules', names: ['content'] }])
    expect(answer.body).toMatchObject({ parts: [{ state: 'waits' }] })
    expect([await isOn(w.program, w.ada, 'organization_rules'), holds(w, 'content').sense]).toMatchObject([true, { then: 'ask_again' }])
  })

  test('a limit that tells somebody goes on holding when the alerts are turned off, and a new one cannot tell anybody then', async () => {
    const w = await worldOf()
    expect((await turn(w.program, w.ada, { settings: true, budgets: true, alerts: true })).status).toBe(200)
    const limit = { for: 'area', per: 'day', money: '20.00', atEnd: 'refuse', tell: { roles: ['operator'] } }
    expect((await put(w, 'budgets.day', limit)).body).toMatchObject({ state: 'changed' })
    expect((await turnOff(w, 'alerts')).answer.body).toMatchObject({ parts: [{ state: 'changed' }] })
    expect(Object.keys(holds(w, 'budgets'))).toEqual(['day'])
    const other = await put(w, 'budgets.week', { ...limit, per: 'week' })
    expect([other.status, other.body.error.fields[0].field, other.body.error.fields[0].message]).toEqual([400, 'value.tell', expect.stringContaining('presses "Turn on" beside "Alerts"')])
  })
})

test('the database goes away in the middle: nothing is half on and the page says so, and both copies have what was turned when it is back', async () => {
  const { program, ada, t } = await worldOf()
  const real = new URL(t.env.DB_URL!)
  const line = { host: real.hostname, port: Number(real.port) }
  const proxy = startTcpProxy(line)
  const url = Object.assign(new URL(real), { host: `127.0.0.1:${proxy.port}` }).toString()
  const cut = await t.start(COPY, { ...t.settings(), database: { url, ownerUrl: null, connections: 5 } })
  const [, names] = [await isOn(cut, ada, 'tours'), { tours: true, runs: true }]
  const body = { parts: Object.entries(names).map(([part, on]) => ({ part, on, replaces: null })), reason: WHY }
  proxy.stop()
  const answer = await call(cut, ada, 'POST', PAGE, body)
  expect([answer.status, answer.body.error.code]).toEqual([503, 'unavailable'])
  expect((await list(program, ada)).parts.filter(({ change }: any) => change !== null)).toEqual([])
  expect((await call(program, ada, 'POST', PAGE, body)).status).toBe(200)
  const again = startTcpProxy(line, proxy.port)
  try {
    const on = () => cut.runtime.settings.areas.find(({ id }) => id === 'finance')!.features
    await until('the copy that was cut off reads both', () => on().includes('tours') && on().includes('runs'), 60_000)
    await cut.stop()
  } finally {
    again.stop()
  }
})
