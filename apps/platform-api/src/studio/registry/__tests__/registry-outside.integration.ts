/**
 * LIB-1 (#2076) on PostgreSQL through platform-api: agents of other platforms. By hand and by their card of the A2A protocol, two people at once, a key
 * in a field, an address inside a private network, and the job that asks for the cards each hour.
 * Run by `bun run test:platform studio/registry` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_REGISTRY_LIMITS as L, StudioCardRead, StudioOutsidePage } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import { setCardRulesForTests } from '../env.ts'
import { askOutside } from '../jobs.ts'
import { agent, names, OUTSIDE, registryWorld, type RegistryWorld } from './registry-world.ts'

setDefaultTimeout(120_000)

/** Version 1.0 of the protocol: https://a2a-protocol.org/latest/specification/ (AgentCard: name, description, version, supportedInterfaces, capabilities, skills). */
const CARD = {
  name: 'Travel desk', description: 'Books trains and hotels.', version: '3.1.0', provider: { organization: 'Example Travel', url: 'https://example.test' },
  supportedInterfaces: [{ url: 'https://agents.example.test/a2a/v1', protocolBinding: 'JSONRPC', protocolVersion: '1.0' }], capabilities: { streaming: true },
  defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'], skills: [{ id: 'book', name: 'Book a train', description: 'Finds and books.', tags: ['travel'] }],
}
/** Version 0.3: one `url`, and `protocolVersion` at the top. */
const OLD_CARD = { protocolVersion: '0.3.0', name: 'Old desk', description: 'Older.', url: 'https://old.example.test/a2a', version: '1.0', skills: [] }

let r: RegistryWorld
/** What the made-up network answers, by its address. */
let network: Record<string, (signal?: AbortSignal | null) => Response | Promise<Response>> = {}
/** Takes the line and says nothing. */
const silence = (signal?: AbortSignal | null) => new Promise<Response>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
let asked: string[] = []
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeAll(async () => {
  r = await registryWorld('registry-outside')
  setCardRulesForTests({
    resolve: async (host) => (host.startsWith('inside.') ? ['10.0.0.7'] : ['93.184.216.34']), timeoutMs: 400,
    fetch: async (input, { signal }) => {
      asked.push(input)
      const answer = network[input]
      return answer ? answer(signal) : new Response('nothing', { status: 404 })
    },
  })
}, 120_000)
beforeEach(async () => {
  await r.empty()
  network = {}
  asked = []
})
afterAll(async () => {
  setCardRulesForTests(null)
  await r?.w.close()
}, 60_000)

async function add(more: object = {}): Promise<StudioOutsidePage> {
  const answer = await r.call(r.editor, 'POST', '/outside', { ...OUTSIDE, ...more })
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([201, expect.any(String)])
  return StudioOutsidePage.parse(answer.body)
}
const page = async (id: string) => StudioOutsidePage.parse((await r.call(r.viewer, 'GET', `/outside/${id}`)).body)
const run = () => askOutside(r.w.t.db, { enabled: () => true, now: () => r.w.clock.now })

describe('by hand', () => {
  test('added, changed and taken out, with who did it', async () => {
    const folder = await r.folder('Travel')
    const made = await add({ owner: { kind: 'person', id: r.admin.userId }, folder, tags: ['Trips', 'trips'] })
    expect(made).toMatchObject({ item: { outside: OUTSIDE, owner: { id: r.admin.userId }, folder: { name: 'Travel' }, tags: ['Trips'], state: 'not_asked', revision: 1 }, card: null, addedBy: { id: r.editor.userId } })
    const { id } = made.item.outside
    const change = (body: object) => r.call(r.admin, 'PATCH', `/outside/${id}`, { ...OUTSIDE, purpose: 'Books trains and hotels.', contractUntil: null, ...body })
    expect(StudioOutsidePage.parse((await change({ revision: 1 })).body)).toMatchObject({ item: { outside: { purpose: 'Books trains and hotels.', contractUntil: null }, owner: { id: r.admin.userId }, revision: 2 }, changedBy: { id: r.admin.userId } })
    // the same once more, and something else over it
    expect((await change({ revision: 1 })).status).toBe(200)
    const late = await change({ revision: 1, name: 'Mine' })
    expect([late.status, late.body.error.details]).toEqual([409, { reason: 'changed', total: 1, agents: [{ name: 'Travel desk', by: { id: r.admin.userId, name: expect.any(String) } }] }])
    expect((await r.call(r.editor, 'DELETE', `/outside/${id}`)).status).toBe(204)
    for (const method of ['GET', 'DELETE']) expect((await r.call(r.editor, method, `/outside/${id}`)).status).toBe(404)
    expect((await r.audits('studio.registry.outside_changed')).map(({ details }) => details.change)).toEqual(['added', 'changed', 'deleted'])
  })

  test('a missing or a wrong field is named', async () => {
    const wrong: Array<[object, string]> = [
      [{ name: '' }, 'name'], [{ platform: ' ' }, 'platform'], [{ purpose: '' }, 'purpose'], [{ sees: undefined }, 'sees'], [{ does: 'everything' }, 'does'], [{ contractUntil: '2027-02-30' }, 'contractUntil'],
      [{ cardAddress: 'http://agents.example.test' }, 'cardAddress'], [{ purpose: 'x'.repeat(L.text + 1) }, 'purpose'], [{ sees: 'a\u0000b' }, 'sees'], [{ price: 1 }, 'price'],
    ]
    for (const [more, field] of wrong) {
      const answer = await r.call(r.editor, 'POST', '/outside', { ...OUTSIDE, ...more })
      expect([field, answer.status, answer.text.includes(field)]).toEqual([field, 400, true])
    }
    expect((await r.list()).total).toBe(0)
  })

  test('a key in a field is refused, and stands in no answer, no row and no log line', async () => {
    const key = `sk-ant-api03-${'aB3dE6gH9k'.repeat(9)}-AA`
    const answer = await r.call(r.editor, 'POST', '/outside', { ...OUTSIDE, sees: `Everything, with ${key}` })
    expect([answer.status, answer.body.error.details]).toEqual([400, { field: 'sees', reason: 'secret' }])
    expect(answer.text + JSON.stringify(r.w.logs())).not.toContain(key)
    expect((await r.list()).total).toBe(0)
  })

  test('the list has room for 1,000 of them', async () => {
    await r.w.t.admin`
      insert into studio_registry_outside (id, org_id, name, platform, purpose, does, sees, created_at, changed_at)
      select gen_random_uuid(), ${r.A}, 'Agent ' || n, 'p', 'x', 'answers', 'nothing', now(), now() from generate_series(1, ${L.outside}) n`
    const answer = await r.call(r.editor, 'POST', '/outside', OUTSIDE)
    expect([answer.status, answer.body.error.details]).toEqual([422, { limit: 'studio_registry_outside', max: L.outside }])
  })
})

describe('by its card', () => {
  const read = (body: object) => r.call(r.editor, 'POST', '/card', body)

  test('the text of a card, of the newest protocol and of the one before', async () => {
    expect(StudioCardRead.parse((await read({ card: JSON.stringify(CARD) })).body)).toEqual({
      cardAddress: null, card: { name: 'Travel desk', description: 'Books trains and hotels.', provider: 'Example Travel', address: 'https://agents.example.test/a2a/v1', version: '3.1.0', protocol: '1.0', skills: [{ name: 'Book a train', description: 'Finds and books.' }] },
    })
    expect((await read({ card: JSON.stringify(OLD_CARD) })).body.card).toMatchObject({ name: 'Old desk', address: 'https://old.example.test/a2a', protocol: '0.3.0', provider: null })
    for (const card of ['{"name":', '[]', 'null', '{"name":"x"}', '{"url":"https://x.test"}', '{"name":7,"url":"https://x.test"}']) {
      const answer = await read({ card })
      expect([card, answer.status, answer.body.error?.details]).toEqual([card, 400, { field: 'card', reason: 'no_card' }])
    }
  })

  test('the address of the agent, of its host, or of the card itself', async () => {
    const at = 'https://agents.example.test/.well-known/agent-card.json'
    network[at] = json(CARD)
    for (const address of [at, 'https://agents.example.test', 'https://agents.example.test/', 'https://agents.example.test/a2a/v1#top']) {
      expect((await read({ address })).body).toMatchObject({ cardAddress: at, card: { name: 'Travel desk' } })
    }
    network = { 'https://old.example.test/.well-known/agent.json': json(OLD_CARD) }
    expect((await read({ address: 'https://old.example.test/' })).body).toMatchObject({ cardAddress: 'https://old.example.test/.well-known/agent.json' })
    network = { 'https://many.example.test/travel/.well-known/agent-card.json': json(CARD) }
    expect((await read({ address: 'https://many.example.test/travel' })).body).toMatchObject({ cardAddress: 'https://many.example.test/travel/.well-known/agent-card.json' })
  })

  test('why there is none, in words; a private network is never asked', async () => {
    network = {
      'https://signin.example.test/card.json': json({}, 401), 'https://page.example.test/card.json': () => new Response('<html>'), 'https://down.example.test/card.json': json({}, 503),
      'https://large.example.test/card.json': () => new Response('x'.repeat(L.card + 1)), 'https://slow.example.test/card.json': silence,
      'https://moved.example.test/card.json': () => new Response(null, { status: 302, headers: { location: 'https://inside.example.test/card.json' } }),
    }
    const why = async (address: string) => {
      const answer = await read({ address })
      return [answer.status, answer.body.error.details.reason]
    }
    expect(await why('https://signin.example.test/card.json')).toEqual([400, 'sign_in'])
    expect(await why('https://page.example.test/card.json')).toEqual([400, 'no_card'])
    expect(await why('https://down.example.test/card.json')).toEqual([400, 'not_reached'])
    expect(await why('https://slow.example.test/card.json')).toEqual([400, 'not_reached'])
    expect(await why('https://large.example.test/card.json')).toEqual([400, 'too_large'])
    expect(await why('https://nothing.example.test')).toEqual([400, 'not_found'])
    asked = []
    for (const address of ['https://inside.example.test/card.json', 'https://127.0.0.1/card.json', 'https://169.254.169.254/latest', 'https://[::1]/card.json', 'https://me:pw@agents.example.test/card.json']) expect(await why(address)).toEqual([400, 'not_allowed'])
    expect(asked).toEqual([])
    expect(await why('https://moved.example.test/card.json')).toEqual([400, 'not_allowed'])
    expect(asked).toEqual(['https://moved.example.test/card.json'])
  })

  test('a card with too much in it is cut, and never breaks the page', async () => {
    const skills = Array.from({ length: 500 }, (_, n) => ({ id: `s${n}`, name: '<img src=x onerror=alert(1)>', description: '😀'.repeat(3_000) }))
    network['https://agents.example.test/card.json'] = json({ ...CARD, name: `a\u0000b\ud800${'n'.repeat(500)}`, description: 'd'.repeat(9_000), skills: skills.map((skill) => ({ ...skill, description: skill.description.slice(0, 200) })) })
    const { card } = StudioCardRead.parse((await read({ address: 'https://agents.example.test/card.json' })).body)
    expect([card.name.length, card.description.length, card.skills.length]).toEqual([L.name, L.text, L.skills])
    const { item } = await add({ cardAddress: 'https://agents.example.test/card.json' })
    expect(await run()).toEqual({ asked: 1, silent: 0 })
    expect((await page(item.outside.id)).card).toEqual(card)
  })
})

describe('the job that asks each hour', () => {
  const at = 'https://agents.example.test/.well-known/agent-card.json'

  test('an answer, none, and an answer again: with since when, and with the last card', async () => {
    const { item: { outside: { id } } } = await add({ cardAddress: at })
    await add({ name: 'Without a card' })
    network[at] = json(CARD)
    const first = r.w.clock.now
    expect(await run()).toEqual({ asked: 1, silent: 0 })
    expect(await page(id)).toMatchObject({ item: { state: 'answers', sign: { answers: true, askedAt: new Date(first).toISOString(), since: new Date(first).toISOString(), problem: null }, revision: 1 }, card: { version: '3.1.0' } })
    // not again within the hour
    r.w.clock.now += 50 * 60_000
    expect(await run()).toEqual({ asked: 0, silent: 0 })
    r.w.clock.now += 11 * 60_000
    expect(await run()).toEqual({ asked: 1, silent: 0 })
    expect((await page(id)).item.sign).toMatchObject({ answers: true, since: new Date(first).toISOString(), askedAt: new Date(r.w.clock.now).toISOString() })
    network = {}
    const gone = (r.w.clock.now += 61 * 60_000)
    expect(await run()).toEqual({ asked: 1, silent: 1 })
    expect(await page(id)).toMatchObject({ item: { state: 'no_answer', sign: { answers: false, problem: 'not_found', since: new Date(gone).toISOString() } }, card: { version: '3.1.0' } })
    expect(names(await r.list({ state: 'no_answer' }))).toEqual(['Travel desk'])
  })

  test('another address begins anew, and an answer about the old one is not kept', async () => {
    const { item: { outside: { id } } } = await add({ cardAddress: at })
    network[at] = json(CARD)
    await run()
    expect((await r.call(r.editor, 'PATCH', `/outside/${id}`, { ...OUTSIDE, cardAddress: 'https://new.example.test/card.json', revision: 1 })).status).toBe(200)
    expect(await page(id)).toMatchObject({ item: { state: 'not_asked', sign: null }, card: null })
    // while the old address is asked, somebody writes a new one
    await r.w.t.admin`update studio_registry_outside set card_address = ${at}, asked_at = null, answers = null, since = null, took_ms = null where id = ${id}`
    network[at] = async () => {
      await r.w.t.admin`update studio_registry_outside set card_address = 'https://newer.example.test/card.json' where id = ${id}`
      return new Response(JSON.stringify(CARD))
    }
    await run()
    expect(await page(id)).toMatchObject({ item: { state: 'not_asked' }, card: null })
  })

  test('nothing for an organisation without the switch, and it is in nobody else\'s way', async () => {
    await add({ cardAddress: at })
    await r.w.t.admin`
      insert into studio_registry_outside (id, org_id, name, platform, purpose, does, sees, card_address, created_at, changed_at) values (${Bun.randomUUIDv7()}, ${r.c.orgB.id}, 'Of B', 'p', 'x', 'answers', 'nothing', ${at}, now(), now())`
    network[at] = json(CARD)
    await whileShut(r.w.t.admin, r.c.orgB.id, async () => expect(await askOutside(r.w.t.db, { enabled: (id) => id === r.c.orgB.id, now: () => r.w.clock.now })).toEqual({ asked: 0, silent: 0 }))
    expect(await askOutside(r.w.t.db, { enabled: (id) => id === r.c.orgB.id, now: () => r.w.clock.now })).toEqual({ asked: 1, silent: 0 })
    expect((await r.outside('Travel desk')).state).toBe('not_asked')
  })

  test('100 of them, of which every tenth takes too long', async () => {
    await r.project('Refunds', [agent('a', 'One')])
    await r.w.t.admin`
      insert into studio_registry_outside (id, org_id, name, platform, purpose, does, sees, card_address, created_at, changed_at)
      select gen_random_uuid(), ${r.A}, 'Agent ' || n, 'p', 'x', 'answers', 'nothing', 'https://agents.example.test/' || n || '.json', now(), now() from generate_series(1, 100) n`
    for (let n = 1; n <= 100; n++) network[`https://agents.example.test/${n}.json`] = n % 10 === 0 ? silence : json(CARD)
    expect(await run()).toEqual({ asked: 100, silent: 10 })
    expect((await r.list()).choices.states).toMatchObject({ answers: 90, no_answer: 10, draft: 1 })
  })
})
