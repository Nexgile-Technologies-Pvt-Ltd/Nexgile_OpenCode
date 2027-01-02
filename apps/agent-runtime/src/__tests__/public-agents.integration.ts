/**
 * An administrator opens an agent for people without an account, changes it, sees how it goes and closes it (#2177), over HTTP in the whole program.
 * What a visitor can do is tested in `visitors.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { listTroubles } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { LampWorld, lampFiles, lampsIn, openLamps, SHOP_SITE, soon, TERMS, Visitor, type VisitorMore } from './visitors-world.ts'

setDefaultTimeout(60_000)

const world = new LampWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller

const PATH = '/api/v1/areas/finance/public-agents'
const ask = (who: TestCaller, method: string, path = '', body?: unknown) => call(program, who, method, `${PATH}${path}`, body)
const list = async () => (await ask(ada, 'GET')).body
const come = (more: VisitorMore = {}): Visitor => new Visitor(() => program, more)
const GIVEN = { package: 'lamp-help', agent: 'help', ...TERMS, reason: 'The shop asks for it' }
const events = (type: string) => t.owner`select details, actor_kind as "actorKind", actor_id as "actorId" from area_events where area_id = 'finance' and type = ${type} order by number` as unknown as Promise<Array<{ details: any; actorKind: string; actorId: string }>>

beforeAll(async () => {
  t = await createInstallation(world.settings, undefined, { off: { sales: 'as-written', finance: ['a2a'] } })
  program = await t.start({ fetch: world.fetch })
  await lampsIn(program)
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.model.script = () => 'Good morning.'
})

test('nothing is open by itself: the page offers what a release has made for it', async () => {
  const { agents, choices, address, usual, hasA2a } = await list()
  expect([agents, hasA2a]).toEqual([[], false])
  expect(choices).toEqual([{
    package: 'lamp-help', packageTitle: 'Help for the shop', version: expect.any(String), agent: 'help', title: 'Help for the shop', name: 'Help for the shop', languages: ['en', 'de'], maxTurns: 40, keepDays: 30, handOver: { workflow: 'service', title: 'Service' },
    tools: [{ use: 'read:search-help', title: 'Look into the help pages', proof: null }, { use: 'read:get-order', title: 'Look at an order', proof: 'email' }, { use: 'read:get-parcel', title: 'Look for a parcel', proof: 'number' }, { use: 'rule:sending-costs', title: 'What sending costs', proof: null }],
  }])
  expect([address, usual]).toEqual(['https://tools.example.com/agents', { perVisitor: 30, perNetwork: 200, dayUsd: '10', keepDays: 30 }])
  expect((await come().ask('GET')).status).toBe(404)
})

test('what is said has to be right, and each mistake is named with its field', async () => {
  const wrong = async (change: object) => {
    const { status, body } = await ask(ada, 'POST', '', { ...GIVEN, ...change })
    return [status, body.error.reason ?? null, ...(body.error.fields ?? []).map(({ field, code }: { field: string; code?: string }) => `${field} ${code ?? ''}`.trim())]
  }
  expect(await wrong({ name: 'Help me!' })).toEqual([400, 'terms_wrong', 'name wrong'])
  expect(await wrong({ name: '' })).toEqual([400, 'terms_wrong', 'name missing'])
  expect(await wrong({ byLink: false, byWindow: false })).toEqual([400, 'terms_wrong', 'doors missing'])
  expect(await wrong({ sites: [] })).toEqual([400, 'terms_wrong', 'sites missing'])
  expect(await wrong({ sites: ['shop', 'https://shop.example/page', 'https://*'] })).toEqual([400, 'terms_wrong', 'sites wrong', 'sites wrong'])
  expect((await wrong({ dayUsd: '0' }))[0]).toBe(400)
  expect((await wrong({ dayUsd: '-3' }))[0]).toBe(400)
  expect((await wrong({ perVisitor: 0 }))[0]).toBe(400)
  expect((await wrong({ keepDays: 100_000 }))[0]).toBe(400)
  expect((await wrong({ reason: ' ' }))[0]).toBe(400)
  expect(await wrong({ agent: 'other' })).toEqual([409, 'no_such_agent'])
  expect(await wrong({ package: 'other' })).toEqual([409, 'no_such_agent'])
  expect((await list()).agents).toEqual([])
})

describe('one that is open', () => {
  let id: string
  beforeAll(async () => {
    id = await openLamps(program, ada, { sites: [SHOP_SITE, 'https://*.shop.example'] })
  })
  const now = async () => (await list()).agents[0]

  test('stands in the list with what a release says, and who opened it and why stands in the record', async () => {
    const { agents, choices } = await list()
    expect(choices).toEqual([])
    expect(agents).toMatchObject([{
      id, name: 'help', state: 'open', version: 1, openedBy: { id: ada.id, name: 'Ada' }, reason: 'For a test', dayUsd: '10', kept: 30, atOnce: expect.any(Number), release: { agent: 'help', name: 'Help for the shop' }, today: { talks: 0, unanswered: 0, usd: '0', counts: {} }, refusedSites: [],
    }])
    // nobody looks for harm in this test, and the check says it
    expect(agents[0].troubles.filter((one: string) => one !== 'no_harm_check')).toEqual([])
    expect((await events('public_agent.opened')).at(-1)).toMatchObject({ actorKind: 'person', actorId: ada.id, details: { public_agent: id, package: 'lamp-help', agent: 'help', reason: 'For a test' } })
    expect(await ask(ada, 'POST', '', GIVEN)).toMatchObject({ status: 409, body: { error: { reason: 'there_already' } } })
  })

  test('only an administrator changes something, by hand and never a program; an operator and an auditor see it, and nobody else', async () => {
    const people = Object.fromEntries(await Promise.all((['operator', 'auditor', 'approver', 'builder', 'service', 'employee'] as const).map(async (role) => [role, await addPerson(program, role, { finance: [role] })] as const)))
    const { version } = await now()
    for (const [role, who] of Object.entries(people)) {
      const sees = ['operator', 'auditor'].includes(role)
      expect([role, (await ask(who, 'GET')).status, (await ask(who, 'GET', `/${id}/unanswered`)).status]).toEqual([role, sees ? 200 : 403, sees ? 200 : 403])
      expect([role, (await ask(who, 'POST', '', GIVEN)).status, (await ask(who, 'PUT', `/${id}`, { ...TERMS, version, reason: 'Mine' })).status, (await ask(who, 'POST', `/${id}/close`, {})).status]).toEqual([role, 403, 403, 403])
    }
    const key = await addKey(program, 'finance', 'administrator')
    expect((await ask(key, 'POST', `/${id}/close`, {})).status).toBe(403)
    const other = await addPerson(program, 'Other', { sales: ['administrator'] })
    expect([(await ask(other, 'GET')).status, (await ask(other, 'POST', `/${id}/close`, {})).status]).toEqual([404, 404])
    expect(await now()).toMatchObject({ state: 'open', version })
  })

  test('two change it at the same moment: the second one is told, and nothing is overwritten', async () => {
    const { version } = await now()
    const both = await Promise.all(['11.00', '12.00'].map((dayUsd) => ask(ada, 'PUT', `/${id}`, { ...TERMS, dayUsd, version, reason: 'More people come' })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.reason).toBe('changed')
    expect(await now()).toMatchObject({ version: version + 1, dayUsd: both[0]!.status === 200 ? '11' : '12' })
    expect((await events('public_agent.changed')).at(-1)!.details).toMatchObject({ reason: 'More people come', before: { day_usd: '10' } })
  })

  test('a door for programs says so while the part A2A is off, and nobody gets in', async () => {
    const { version } = await now()
    expect((await ask(ada, 'PUT', `/${id}`, { ...TERMS, byA2a: true, version, reason: 'Programs come too' })).status).toBe(200)
    expect((await now()).troubles).toContain('no_a2a')
    for (const path of ['/.well-known/agent-card.json', '/keys', '/tasks?contextId=x']) expect({ path, status: (await call(program, NOBODY, 'GET', `/talk/finance/help/a2a${path}`)).status }).toEqual({ path, status: 404 })
    expect((await ask(ada, 'PUT', `/${id}`, { ...TERMS, version: version + 1, reason: 'And not any more' })).status).toBe(200)
    expect((await now()).troubles).not.toContain('no_a2a')
  })

  test('how the day goes: talks, questions without an answer, what it has cost, and whom it had to refuse', async () => {
    const before = (await now()).today
    world.model.script = ({ asked, answers }) => (/bulb/.test(asked.at(-1)!) && answers.length === 0 ? { tool: 'search-help', input: { question: 'Quarks in the universe' } } : 'I do not know.')
    const [a, b] = [come(), come()]
    const { talk } = await a.talk('How do I change a bulb?')
    world.model.script = () => ({ status: 400 })
    const said = await b.say('Hello')
    await b.answered(said.talk)
    world.model.script = () => 'Good morning.'
    await a.talk('That does not help me. I want to talk with a person.', talk)
    const { today } = await now()
    expect([today.talks - before.talks, today.counts.messages.count - (before.counts.messages?.count ?? 0)]).toEqual([2, 3])
    expect(today.unanswered).toBe(before.unanswered + 2)
    expect(Number(today.usd)).toBeGreaterThan(Number(before.usd))
    const { questions, next } = (await ask(ada, 'GET', `/${id}/unanswered?limit=1`)).body
    // by the time at which the program knew of it: the visitor said it with their next message
    expect(questions).toEqual([{ conversation: talk, turn: 1, why: 'wants_person', at: expect.any(String) }])
    const rest = (await ask(ada, 'GET', `/${id}/unanswered?after=${encodeURIComponent(next)}`)).body
    expect(rest).toEqual({ questions: [{ conversation: said.talk, turn: 1, why: 'failed', at: expect.any(String) }], next: null })
    expect((await ask(ada, 'GET', `/${id}/unanswered?after=nonsense`)).status).toBe(400)
  })

  test('a visitor stands in no list of people, has no page and no other way in', async () => {
    const [{ person_id: person }] = (await t.owner`select person_id from public_agents`) as [{ person_id: string }]
    expect(JSON.stringify((await call(program, ada, 'GET', '/api/v1/areas/finance/people')).body)).not.toContain(person)
    expect((await t.owner`select count(*)::int as n from sign_ins where person_id = ${person}`)[0]).toEqual({ n: 0 })
    // nobody has to get their role, so the page of the people says who has it, and does not miss anybody (#2211)
    const { roles } = (await call(program, ada, 'GET', '/api/v1/areas/finance/roles')).body as { roles: Array<{ role: string; people: number; isOfVisitors?: true }> }
    expect(roles.filter(({ isOfVisitors }) => isOfVisitors)).toMatchObject([{ role: 'visitor', people: 0 }])
  })

  test('it is closed at once, with every answer on its way, and opened again', async () => {
    const [here, there] = [come(), come()]
    expect((await there.talk('Hello')).answer).toBe('Good morning.')
    world.model.script = () => ({ pieces: ['One. ', () => Bun.sleep(8_000), 'Two.'] })
    const { talk } = await there.say('Count')
    const stream = await fetch(`${program.url}${there.here}/talks/${talk}/events`, { headers: there.headers })
    const began = performance.now()
    expect((await ask(ada, 'POST', `/${id}/close`, { reason: 'It says wrong things' })).status).toBe(200)
    await stream.text()
    expect(performance.now() - began).toBeLessThan(5_000)
    for (const one of [here, there]) expect([(await one.ask('GET')).status, (await one.send('Hello')).status]).toEqual([404, 404])
    expect((await events('public_agent.closed')).at(-1)).toMatchObject({ actorId: ada.id, details: { public_agent: id, reason: 'It says wrong things' } })
    // twice is once
    expect((await ask(ada, 'POST', `/${id}/close`, {})).status).toBe(200)
    expect(await events('public_agent.closed')).toHaveLength(1)
    // a change alone does not open it
    const { version } = await now()
    expect((await ask(ada, 'PUT', `/${id}`, { ...TERMS, version, reason: 'Other limits' })).status).toBe(200)
    expect((await there.ask('GET')).status).toBe(404)
    expect((await ask(ada, 'PUT', `/${id}`, { ...TERMS, version: version + 1, open: true, reason: 'It is repaired' })).status).toBe(200)
    expect((await there.ask('GET')).body.talk).toBe(talk)
    expect(await now()).toMatchObject({ state: 'open', reason: 'It is repaired' })
  })

  test('messages that come in while somebody closes it: each one is refused, or its answer ends with the others', async () => {
    world.model.script = () => ({ pieces: ['One. ', () => Bun.sleep(20_000), 'Two.'] })
    const visitors = Array.from({ length: 12 }, () => come())
    const said = visitors.map(async (one, n) => {
      await Bun.sleep(n * 8)
      return one.send('Hello')
    })
    await Bun.sleep(50)
    expect((await ask(ada, 'POST', `/${id}/close`, {})).status).toBe(200)
    const answers = await Promise.all(said)
    expect(answers.every(({ status }) => status === 200 || status === 404)).toBe(true)
    await soon('nothing is at work', async () => {
      const [{ n }] = (await t.owner`select count(*)::int as n from conversation_turns t join public_talks k on k.conversation_id = t.conversation_id join runs r on r.id = t.run_id where r.ended_at is null and t.stopped_at is null`) as [{ n: number }]
      return n === 0 ? true : null
    })
    world.model.script = () => 'Good morning.'
    expect((await ask(ada, 'PUT', `/${id}`, { ...TERMS, version: (await now()).version, open: true, reason: 'Again' })).status).toBe(200)
  })

  test('it is closed between the first look at it and the message: the message waits for the end of that, and is refused', async () => {
    const nora = come()
    const { talk } = await nora.talk('Good morning')
    const kept = async () => (await t.owner`select count(*)::int as n from conversation_turns`)[0].n as number
    const before = await kept()
    let sent: ReturnType<Visitor['send']>[] = []
    await t.owner.begin(async (tx) => {
      await tx`update public_agents set state = 'closed' where id = ${id}`
      // for them it is still open, until this is written
      sent = [nora.send('And now?', { talk }), come().send('Hello'), nora.ask('POST', '/person', { contact: 'nora@visitor.test', message: 'Please call', key: crypto.randomUUID(), talk })]
      expect(await Promise.race([...sent, Bun.sleep(500).then(() => 'they wait')])).toBe('they wait')
    })
    for (const answer of await Promise.all(sent)) expect([answer.status, answer.body.error.code]).toEqual([404, 'not_found'])
    expect(await kept()).toBe(before)
    await t.owner`update public_agents set state = 'open' where id = ${id}`
    expect((await nora.talk('And now?', talk)).answer).toBe('Good morning.')
  })

  test('a release without it for visitors closes the way in, and the page says why', async () => {
    const closed = await lampsIn(program, { files: withoutPublic() })
    expect(closed).toBeString()
    expect((await come().ask('GET')).status).toBe(404)
    expect((await now()).troubles).toContain('not_public')
    expect((await now()).release).toBeNull()
    await lampsIn(program)
    expect((await come().ask('GET')).status).toBe(200)
  })

  test('a thousand of them, each with visitors of today, are there in less than a second', async () => {
    await t.owner`insert into people (id, issuer, subject, name, created_at)
      select p.id || '-' || n, p.issuer, p.subject || '-' || n, p.name, p.created_at from people p join public_agents a on a.person_id = p.id, generate_series(1, 999) n where a.id = ${id}`
    await t.owner`insert into public_agents select (jsonb_populate_record(a, jsonb_build_object('id', a.id || '-' || n, 'name', 'help-' || n, 'agent', 'help-' || n, 'person_id', a.person_id || '-' || n))).* from public_agents a, generate_series(1, 999) n where a.id = ${id}`
    await t.owner`insert into public_counts select a.area_id, a.id, c.day, c.what, c.who, c.count from public_agents a, public_counts c where c.public_id = ${id} and a.id <> ${id}`
    // PostgreSQL counts a table again by itself some time after it has grown. When it had just counted the one agent, it took this one for the whole table and read all visitors for each of the thousand
    await t.owner`analyze people, public_agents, public_counts`
    const took: number[] = []
    for (let n = 0; n < 20; n++) {
      const from = performance.now()
      const { status, body } = await ask(ada, 'GET', '')
      took.push(performance.now() - from)
      expect([status, body.agents.length]).toEqual([200, 1_000])
    }
    took.sort((a, b) => a - b)
    console.log(`[tlk-2] a list of 1,000 opened agents: ${took[10]!.toFixed(0)} ms in the middle, ${took[18]!.toFixed(0)} ms for 95 of 100`)
    expect(took[18]!).toBeLessThan(1_000)
    await t.owner`delete from public_agents where id like ${`${id}-%`}`
  })

  test('a release that shuts its page says so before, and the operators read it as a problem until it is right again or somebody closes it', async () => {
    const still = async (release: string, by: string) => (await call(program, ada, 'GET', `/api/v1/areas/finance/releases/${release}/stands-still?by=${by}`)).body.things
    const shut = async () => (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).filter(({ code }) => code === 'public.agent_gone').map(({ about }) => about)
    const active = (await call(program, ada, 'GET', '/api/v1/areas/finance/releases?only=active')).body.releases.find((one: { package: string }) => one.package === 'lamp-help').id as string
    const { version } = await now()
    if ((await now()).state !== 'open') expect((await ask(ada, 'PUT', `/${id}`, { ...TERMS, version, open: true, reason: 'For a test' })).status).toBe(200)
    const gone = [{ kind: 'public_agent', id: 'help', title: 'Help for the shop', package: 'lamp-help', agent: 'help' }]
    const forUs = await installedRelease(program, { files: withoutPublic(), models: { main: 'made-up' } }, 'finance')
    expect(await still(forUs, 'activate')).toEqual(gone)
    expect(await still(active, 'retire')).toMatchObject(gone)
    expect(await shut()).toEqual([])
    const by = { areaId: 'finance', actor: { kind: 'person', id: 'test' }, reason: 'For a test' } as const
    expect((await program.runtime.releases.activate({ ...by, releaseId: forUs })).kind).toBe('active')
    await soon('the problem is there', async () => (await shut()).length === 1 || null)
    expect(await shut()).toEqual([{ name: 'help', package: 'lamp-help', agent: 'help' }])
    expect((await program.runtime.releases.activate({ ...by, releaseId: active })).kind).toBe('active')
    await soon('the problem is gone', async () => (await shut()).length === 0 || null)
    expect((await program.runtime.releases.retire({ ...by, releaseId: active, isConfirmed: true })).kind).toBe('retired')
    await soon('the problem is there again', async () => (await shut()).length === 1 || null)
    expect((await ask(ada, 'POST', `/${id}/close`, {})).status).toBe(200)
    await soon('nobody waits for it any more', async () => (await shut()).length === 0 || null)
    expect((await program.runtime.releases.activate({ ...by, releaseId: active })).kind).toBe('active')
    expect((await ask(ada, 'PUT', `/${id}`, { ...TERMS, version: (await now()).version, open: true, reason: 'For a test' })).status).toBe(200)
  })

  test('the name of another one is taken, and one that is not there is not found', async () => {
    expect((await ask(ada, 'PUT', '/nothing', { ...TERMS, version: 1, reason: 'Mine' })).status).toBe(404)
    expect((await ask(ada, 'POST', '/nothing/close', {})).status).toBe(404)
    expect((await ask(ada, 'GET', '/nothing/unanswered')).status).toBe(404)
  })
})

/** The same agent for employees: they talk with it, and nobody else does. */
function withoutPublic(): Map<string, Uint8Array> {
  const files = lampFiles()
  const text = new TextDecoder().decode(files.get('agents/help.yaml'))
  const from = text.indexOf('  public:\n')
  files.set('agents/help.yaml', new TextEncoder().encode(text.slice(0, from).replace('role:visitor', 'role:employee') + text.slice(text.indexOf('budget: { money', from))))
  const test = 'tests/how-to-change-a-bulb.yaml'
  files.set(test, new TextEncoder().encode(new TextDecoder().decode(files.get(test)).replace('role:visitor', 'role:employee')))
  return files
}
