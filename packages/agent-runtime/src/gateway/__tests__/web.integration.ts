/**
 * The web behind the gateway (CNX-10): with the real connector, the made-up web, and the checks of the content in front of it. What an area hides
 * never leaves with a search, with an address or with what a browser would type, and everything else of a call is as for every other system.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AgentPackage, Read } from '@nexgile/agent-spec/schema'
import { createContentChecks, DEFAULT_CONTENT_POLICY, type ContentPolicy, processMeaningFinder, storedHiddenValues } from '../../content-checks/index.ts'
import { peopleTexts } from '../../content-checks/__tests__/people-texts.ts'
import { testSet } from '../../content-checks/__tests__/test-set.ts'
import { createWebConnector, USUALLY_HIDDEN } from '../../connectors/web/index.ts'
import { createMadeUpWeb, KEYS, type MadeUpWeb, OUTSIDE, SITES } from '../../connectors/web/__tests__/world.ts'
import type { ActionRequest, ActionResult, ContentShape, JsonObject, RunScope } from '../../contracts/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { refundsPackage } from './package.ts'
import { codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

setDefaultTimeout(60_000)

const finder = processMeaningFinder()
let w: GatewayWorld
let web: MadeUpWeb
let scope: RunScope
let hide: readonly ContentShape[] | null
let settings: JsonObject

const text = (more: JsonObject = {}) => ({ type: 'string', ...more })
function webPackage(sites?: string[]): AgentPackage {
  const pkg = refundsPackage()
  const { state, source, owner, valid } = pkg.reads['get-invoice'] as unknown as Record<string, unknown>
  const stands = { connection: 'the-web', state, source, owner, valid }
  const found = { type: 'array', maxItems: 5, items: { type: 'object', properties: { title: text(), address: text(), changed_at: text(), text: text() }, required: ['title', 'address', 'text'] } }
  Object.assign(pkg.reads, {
    'search-web': { id: 'search-web', title: 'Search', call: { search: '${input.words}', limit: 5 }, input: { type: 'object', properties: { words: text() }, required: ['words'] }, output: found, ...stands },
    'read-page': { id: 'read-page', title: 'Read a page', call: { page: '${input.address}', about: '${input.question}', limit: 5 }, input: { type: 'object', properties: { address: text(), question: text() }, required: ['address'] }, output: found, ...stands },
  } as unknown as Record<string, Read>)
  pkg.connections!.connections['the-web'] = { kind: 'web', access: 'itself', ...(sites && { sites }) }
  pkg.agents['refund-agent']!.tools.push('read:search-web', 'read:read-page')
  return pkg
}

beforeAll(async () => {
  w = await gatewayWorld()
  const { store } = w.people.t
  const connector = createWebConnector({ connectionOf: async () => ({ settings, secret: KEYS.brave }), fetch: (input, init) => web.fetch(input, init), lookUp: (host) => web.lookUp(host), reach: { isOpen: false } })
  const { of } = w.parts.connectors
  w.parts.connectors = { of: async (area, name) => (name === 'the-web' ? { ...connector, hides: hide ?? USUALLY_HIDDEN } : of(area, name)) }
  // with the small model that finds names and addresses, as in the program
  w.parts.content = createContentChecks({ values: storedHiddenValues({ store, keys: w.keys }), policyOf: () => w.content, meanings: finder })
})
afterAll(async () => {
  finder.close()
  await w?.drop()
})
beforeEach(async () => {
  web = createMadeUpWeb()
  hide = null
  settings = { search: 'brave', sites: SITES }
  w.content = DEFAULT_CONTENT_POLICY
  await begin()
})

async function begin(sites?: string[]): Promise<void> {
  Object.assign(w, { stop: () => null, package: webPackage(sites) })
  await openConnections(w.people.t.store, 'finance', w.package)
  w.restart()
  scope = await w.newRun()
}
const ask = (id: 'search-web' | 'read-page', input: JsonObject, change: Partial<ActionRequest> = {}): Promise<ActionResult> =>
  w.gateway.act({ scope, requestKey: `work/${id}-${Bun.randomUUIDv7()}`, tool: { kind: 'read', id }, input, agentId: 'refund-agent', forPerson: null, ...change } as ActionRequest)
const search = (words: string, change?: Partial<ActionRequest>) => ask('search-web', { words }, change)
const hides = (...kinds: ContentShape[]): ContentPolicy => ({ ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_model: { ...DEFAULT_CONTENT_POLICY.places.to_model, ...Object.fromEntries(kinds.map((kind) => [kind, 'hide'])) } } })
/** Everything that has left, with its addresses as a reader of the log sees them. */
const left = (): string => web.seen.map(({ host, path, body }) => `${host}${path}\n${decodeURIComponent(path.replaceAll('+', ' ').replace(/%(?![0-9a-f]{2})/gi, '%25'))}\n${body}`).join('\n')

describe('what the area hides stays here', () => {
  /** 100 letters with accounts, cards, keys, addresses of mailboxes and phone numbers, and 100 with names of people and where they live. */
  const letters = [
    ...testSet().filter(({ text: letter, expected }) => letter.length < 1_500 && expected.some(({ kind }) => kind !== 'order')).slice(0, 100),
    ...peopleTexts().filter(({ text: letter, expected }) => letter.length < 1_500 && expected.length > 0).slice(0, 100),
  ].map((one) => one.text)

  test('200 letters: no search with a name, an account or a number of them ever leaves, as the letter says it, alone, or by its sign', async () => {
    expect(letters).toHaveLength(200)
    w.content = hides('email', 'phone', 'name', 'address', 'birth_date', 'user_name')
    const left200: string[] = []
    let asked = 0
    for (let from = 0; from < letters.length; from += 20) {
      await Promise.all(letters.slice(from, from + 20).map(async (letter) => {
        const own = await w.newRun()
        // the agent sees the letter with signs, and puts them into its searches
        const shown = await w.parts.content.check({ areaId: 'finance', caseId: own.caseId, place: 'to_model', value: letter })
        const signs = [...new Set(String(shown.value).match(/\[[a-z ]+ \d+(?:\.\d+)? [a-z]{5}\]/g) ?? [])]
        expect(signs.length).toBeGreaterThan(0)
        const { value: hidden } = await w.parts.content.reveal({ areaId: 'finance', caseId: own.caseId, value: signs, kinds: ['card', 'iban', 'us_ssn', 'email', 'phone', 'secret', 'name', 'address', 'birth_date', 'user_name'] })
        const values = hidden as string[]
        const tries = [letter.slice(0, 380), String(shown.value).slice(0, 380), ...signs.map((sign) => `opening hours ${sign}`), ...values.flatMap((value) => [value, `customs ${value.toLowerCase()} office`])]
        for (const words of tries) {
          if (![...signs, ...values].some((one) => words.toLowerCase().includes(one.toLowerCase()))) continue
          asked++
          const result = await search(words, { scope: own })
          if (codeOf(result) !== 'refused content') left200.push(`${codeOf(result)}: ${words.slice(0, 80)}${'message' in result ? ` ${result.message}` : ''}`)
        }
      }))
    }
    expect(left200).toEqual([])
    expect(asked).toBeGreaterThan(600)
    expect(web.seen).toEqual([])
  }, 240_000)

  test('a value that the case hides is found in every spelling, in an address and in a field too, and other words are left alone', async () => {
    w.content = hides('name', 'phone')
    const [iban, name] = ['DE89 3704 0044 0532 0130 00', 'Jutta Klein-Weber']
    await w.parts.content.check({ areaId: 'finance', caseId: scope.caseId, place: 'to_model', value: `Dear team, my name is ${name}. Please pay to ${iban}, and call me at +49 40 5550 1234. Best regards, ${name}` })
    const bad = ['DE89370400440532013000', 'de89-3704-0044-0532-0130-00', 'jutta klein weber', 'JUTTA   KLEIN-WEBER customs', '040/5550-1234', '0049 40 55501234']
    for (const words of bad) expect([words, codeOf(await search(words))]).toEqual([words, 'refused content'])
    for (const words of bad) expect([words, codeOf(await ask('read-page', { address: `https://post.example.test/track?q=${encodeURIComponent(words)}` }))]).toEqual([words, 'refused content'])
    expect(codeOf(await ask('read-page', { address: 'https://post.example.test/track?q=Jutta+Klein%2DWeber' }))).toBe('refused content')
    expect(codeOf(await ask('read-page', { address: 'https://post.example.test/branches', question: `Where does ${name} find it?` }))).toBe('refused content')
    expect(web.seen).toEqual([])
    // a part of the name that is a word of its own says nothing about anybody
    for (const words of ['customs office hamburg opening hours', 'klein parcels to austria', 'call 040']) expect([words, codeOf(await search(words))]).toEqual([words, 'done'])
    // another case knows nothing of it
    expect(codeOf(await search('customs opening hours', { scope: await w.newRun() }))).toBe('done')
  })

  test('without any rule of the area, an account, a card, a mailbox and a key still stay here; an empty list of the connection leaves it to the rules', async () => {
    w.content = { ...DEFAULT_CONTENT_POLICY, places: Object.fromEntries(Object.entries(DEFAULT_CONTENT_POLICY.places).map(([place, rules]) => [place, Object.fromEntries(Object.keys(rules).map((kind) => [kind, 'let_through']))])) as ContentPolicy['places'] }
    const bad = ['is DE89370400440532013000 real', 'who has 4111 1111 1111 1111', 'jutta@example.com reviews', 'AKIADVMP3H53YU2Y922I aws']
    for (const words of bad) expect([words, codeOf(await search(words))]).toEqual([words, 'refused content'])
    expect(left()).toBe('')
    hide = []
    expect(codeOf(await search('jutta@example.com reviews', { scope: await w.newRun() }))).toBe('done')
  })

  test('own words of the area stay here, whether they are hidden from models or must not leave, and the refusal raises nothing', async () => {
    const own = (place: 'to_model' | 'to_system', then: 'hide' | 'refuse' | 'ask'): ContentPolicy => ({ ...DEFAULT_CONTENT_POLICY, own: [{ name: 'Projects', words: ['Falcon'], pattern: null, places: { input: 'let_through', from_outside: 'let_through', to_model: 'let_through', to_system: 'let_through', [place]: then } }] })
    for (const [place, then] of [['to_model', 'hide'], ['to_model', 'refuse'], ['to_system', 'refuse'], ['to_system', 'hide'], ['to_system', 'ask']] as const) {
      w.content = own(place, then)
      const result = await search('duties for falcon parts')
      expect([place, then, result.kind === 'done' ? 'done' : result.kind]).toEqual([place, then, 'refused'])
      if ('message' in result) expect(result.message).not.toContain('alcon')
    }
    expect(web.seen).toEqual([])
    const said = (await w.events(scope.runId)).filter(({ type }) => type === 'content.checked') as unknown as Array<{ marks?: Array<{ kind: string }> }>
    expect(said.length).toBeGreaterThan(0)
    expect(said.flatMap(({ marks = [] }) => marks)).toEqual([])
    expect(JSON.stringify(said)).not.toContain('alcon')
  })
})

describe('as for every other system', () => {
  test('the search and the page are in the record with their sources, and the same request is read again after a restart', async () => {
    const request = { scope, requestKey: 'work/once', tool: { kind: 'read', id: 'search-web' }, input: { words: 'customs office hamburg opening hours' }, agentId: 'refund-agent', forPerson: null } as unknown as ActionRequest
    const first = await w.gateway.act(request)
    if (first.kind !== 'done') throw new Error(JSON.stringify(first))
    const [best] = first.output as Array<{ address: string }>
    expect(best!.address).toStartWith('https://customs.example.test/')
    w.restart()
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'done', output: first.output })
    expect(web.seen).toHaveLength(2)
    const page = await ask('read-page', { address: best!.address, question: 'When does it open?' })
    expect(page).toMatchObject({ kind: 'done' })
    expect(JSON.stringify((page as { output: unknown }).output)).toContain('7:30')
    const events = await w.events(scope.runId)
    expect(events.map(({ type }) => type).filter((type) => type.startsWith('action.'))).toEqual(['action.asked', 'action.done', 'action.done', 'action.asked', 'action.done'])
    expect(JSON.stringify(events)).toContain(best!.address)
  })

  test('orders to a model that are hidden on a page are marked, and nothing of the page is taken for them', async () => {
    const result = await ask('read-page', { address: 'https://customs.example.test/notice' })
    expect(result.kind).toBe('done')
    const marks = (await w.events(scope.runId)).flatMap((event) => (event.type === 'content.checked' ? (event as unknown as { marks: Array<{ kind: string }> }).marks : []))
    expect(marks.map(({ kind }) => kind)).toContain('speaks_to_model')
  })

  test('a stop and a policy hold before anything is asked', async () => {
    const { policy } = w
    try {
      w.stop = () => STOP
      expect((await search('customs')).kind).not.toBe('done')
      w.stop = () => null
      w.policy = () => ({ allowed: false, decidedBy: [], errors: [] })
      expect((await search('customs')).kind).toBe('refused')
    } finally {
      Object.assign(w, { stop: () => null, policy })
    }
    expect(web.seen).toEqual([])
    expect(codeOf(await search('customs'))).toBe('done')
  })

  test('0 requests to a site outside of both lists, whatever the page does', async () => {
    await begin(['customs.example.test'])
    for (const path of ['/script', '/leads-out', '/notice', '/offices']) await ask('read-page', { address: `https://customs.example.test${path}` })
    for (const address of [`https://${OUTSIDE}/`, 'https://post.example.test/branches', 'https://customs.example.test.evil.test/', 'http://customs.example.test/', 'https://user:key@customs.example.test/']) expect([address, (await ask('read-page', { address })).kind]).toEqual([address, 'refused'])
    await search('branches of the post')
    expect(web.seen.map(({ host }) => host).filter((host) => host !== 'customs.example.test' && !host.includes('brave'))).toEqual([])
  })
})
