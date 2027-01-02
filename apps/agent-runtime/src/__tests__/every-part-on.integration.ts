/**
 * Every new part on in one area and none in the area beside it (RDY-2, #2128; docs/agents/new-parts.md), in one real program: with nothing set up that a part
 * would like to have, with everything around the Runtime away at once, and with a package that needs a dozen of the parts. What each part does, its own
 * tests say, in both modes.
 */
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import { ROLES } from '@nexgile/agent-runtime/store'
import { AREA_FEATURES, type AreaFeature } from '../features.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { answeringBoxes } from './made-up-boxes.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(120_000)

const everyPart = (text: string): string => text.replace(/^( {2}finance:\n)/m, `$1    features: [${AREA_FEATURES.join(', ')}]\n`)
/** The library of the durable engine allows one program at a time in this process. */
let now: { t: TestInstallation; stop(): Promise<void> } | null = null
const isOver = async (): Promise<void> => {
  await now?.t.drop()
  await now?.stop()
  now = null
}
afterEach(isOver)
/** A program with every part on in `finance`, none in `sales`, and somebody with every role in both. */
async function open({ area = '', settings = '', env = {}, stop = async () => {}, ...options }: { area?: string; settings?: string; env?: Record<string, string>; stop?(): Promise<void> } & ProgramOptions = {}): Promise<{ t: TestInstallation; program: Program; olga: TestCaller }> {
  const t = await createInstallation((text) => `${everyPart(text).replace(/^( {4}features: .*\n)/m, `$1${area}`)}${settings}`, undefined, { off: 'as-written' })
  now = { t, stop }
  Object.assign(t.env, env)
  const program = await t.start({ ...options, env: { ...process.env, ...t.env } })
  return { t, program, olga: await addPerson(program, 'Olga', { finance: [...ROLES], sales: [...ROLES] }) }
}

/** What each part would like to have, and has not. With "?": it does something without, or an account at another company can do the same. */
const missing = async (who: Program, caller: TestCaller): Promise<Record<string, string[]>> => {
  const { status, body } = await call(who, caller, 'GET', '/api/v1/areas/finance/new-parts')
  expect(status).toBe(200)
  const parts = body.parts as Array<{ name: string; needs: Array<{ kind: string; must: boolean; isThere: boolean }> }>
  expect(parts.map(({ name }) => name).sort()).toEqual([...AREA_FEATURES].sort())
  return Object.fromEntries(parts.flatMap(({ name, needs }) => { const not = needs.filter(({ isThere }) => !isThere).map(({ kind, must }) => (must ? kind : `${kind}?`)); return not.length > 0 ? [[name, not]] : [] }))
}
const isReady = async (who: Program): Promise<number> => (await fetch(`${who.url}/health/ready`)).status

test('with no model, no box and no other service the program is ready, and the page says which part waits for what', async () => {
  const { t, program, olga } = await open()
  expect(await isReady(program)).toBe(200)
  expect(await missing(program, olga)).toEqual({
    computers: ['computer_box?'], files: ['office?'], knowledge: ['model?', 'browser_box?'], knowledge_facts: ['model'], memory: ['model?'], organization_rules: ['model?'], quality: ['model?'], run_questions: ['model'],
    sealed_box: ['box?'], translations: ['model'], web: ['browser_box?'], workbench: ['workbench_box'],
  })
  expect(t.lines.filter(({ level }) => level === 'error')).toEqual([])
})

test('in the area beside it no route of a part is there, whatever somebody asks and whichever role they have', async () => {
  const { program, olga } = await open()
  const ofParts = ROUTES.filter(({ feature, path }) => feature !== undefined && path.includes('/areas/:area/'))
  expect(ofParts.length).toBeGreaterThan(350)
  const others: string[] = []
  for (const { id, method, path } of ofParts) {
    const { status, body } = await call(program, olga, method, path.replace(':area', 'sales').replaceAll(/:\w+/g, 'not-there'), method === 'GET' || method === 'DELETE' ? undefined : {})
    if (status !== 404 || body.error.message !== 'There is nothing at this address.') others.push(`${id}: ${status} ${JSON.stringify(body).slice(0, 100)}`)
  }
  expect(others).toEqual([])
})

/** The refund, with a dozen things that each need a part of their own. */
const TWELVE = {
  change: {
    'agent-package.yaml': ['owner: role:finance-head', `owner: role:finance-head
content_rules: { sense: { least: "0.9", then: say, says: I did not understand that. } }`],
    'agents/letter-reader.yaml': ['model: main\n', `model: main
temperature: "0.2"
sources: { every_sentence: true, least: "0.85", below: say_so }
write_files: { kinds: [docx] }
calculate: { seconds: 60, memory_mb: 512 }
workbench: { image: node, keep: 7d }
`],
    'workflows/refund.yaml': ['    limit: { at_once: 10 }\n', `    limit: { at_once: 10 }
  - { id: from-the-shop, kind: event, proof: access_key, case_key: "\${run.id}", try_again: { times: 2 } }
open_to: [offers]
kept:
  letters-of-customer: { description: How many letters came., schema: { type: integer }, begin: 0, keep: 365d }
`],
    'connections.yaml': ['connections:\n', `connections:
  code: { kind: git, title: The Git server, access: itself }
  handbook: { kind: knowledge, base: shop-rules, access: itself }
  freight: { kind: a2a, title: The agent for freight, access: itself }
`],
  } as Record<string, [string, string]>,
}

const PARTS_OF_TWELVE: AreaFeature[] = ['answer_sources', 'organization_rules', 'a2a', 'knowledge', 'connections', 'flows', 'files', 'memory', 'models', 'schedules']

test('a package that needs twelve parts comes in where they are on, and beside it the area says by name which are missing', async () => {
  const { program, olga } = await open(await answeringBoxes(() => ({ kind: 'refused', code: 'no_box', message: 'Nothing runs here.' })))
  const install = async (areaId: string, { change }: typeof TWELVE) => program.runtime.releases.install({ areaId, archive: await newRelease({ change }), actor: { kind: 'person', id: 'test' }, from: 'test' })
  const lacks = async (areaId: string, id: string): Promise<string[] | undefined> => (await call(program, olga, 'GET', `/api/v1/areas/${areaId}/releases/${id}`)).body.missingFeatures
  // The two parts that run code are asked about before anything of the package is kept
  expect(await install('finance', TWELVE)).toMatchObject({ kind: 'refused', reason: 'code_not_allowed', message: expect.stringContaining('No administrator of this area has allowed that code runs here.') })
  expect(await install('sales', TWELVE)).toMatchObject({ kind: 'refused', reason: 'code_not_allowed', message: expect.stringContaining('its settings do not turn them on') })
  expect((await call(program, olga, 'PUT', '/api/v1/areas/finance/box', { isOn: true, reason: 'For the refunds.' })).status).toBe(200)
  const there = await install('finance', TWELVE)
  if (there.kind !== 'installed') throw new Error(JSON.stringify(there))
  expect(await lacks('finance', there.release.id)).toBeUndefined()

  const [before, after] = TWELVE.change['agents/letter-reader.yaml']
  const without = await install('sales', { change: { ...TWELVE.change, 'agents/letter-reader.yaml': [before, after.replace(/^(calculate|workbench): .*\n/gm, '')] } })
  if (without.kind !== 'installed') throw new Error(JSON.stringify(without))
  expect((await lacks('sales', without.release.id))?.sort()).toEqual([...PARTS_OF_TWELVE].sort())
  expect(PARTS_OF_TWELVE.length + ['sealed_box', 'workbench'].length).toBe(12)
})

/** Every service around the Runtime at a port where nobody answers. */
const AWAY = `    connections:
      shop: { kind: http, settings: { url: "http://127.0.0.1:9", sign_in: none } }
      warehouse: { kind: sql, settings: { system: postgresql, host: 127.0.0.1, port: 9, database: orders, user: reader, tls: "off" }, secret: { env: ANY_KEY } }
      rooms: { kind: mcp, settings: { url: "http://127.0.0.1:9/mcp", sign_in: none } }
      old-handbook: { kind: index, settings: { base: handbook, use: read, store: qdrant, url: "http://127.0.0.1:9", sign_in: key, index: handbook-v3, fields: { text: content, vector: embedding, rights: groups }, rights: groups, everybody: all-staff }, secret: { env: ANY_KEY } }
    connectionHosts: [127.0.0.1]
    forTests: true
    channels:
      slack: { name: Finance agents, agents: [helpdesk.refunds], inChannels: true, botToken: { env: ANY_KEY }, signingSecret: { env: ANY_KEY }, madeUp: "http://127.0.0.1:9" }
`

test('with every service around it away at once the program is ready, says what is away, and its pages open', async () => {
  const away = 'http://127.0.0.1:9'
  const { t, program, olga } = await open({
    env: { ANY_KEY: 'made-up-key-of-a-test-0123456789abcdef' },
    area: AWAY,
    settings: `boxes: { address: "${away}", key: { env: ANY_KEY }, requireTls: false }
office: { address: "${away}", key: { env: ANY_KEY }, requireTls: false }
telemetry: { openTelemetry: { url: "${away}", requireTls: false } }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${away}/v1", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`,
  })
  const post = (at: string, body: object) => call(program, olga, 'POST', `/api/v1/areas/finance/${at}`, body)
  expect(await isReady(program)).toBe(200)
  // The two that belong to the machine of the box are not there, and nobody has allowed that code runs
  expect(await missing(program, olga)).toEqual({
    computers: ['computer_box?'], knowledge: ['model?', 'browser_box?'], memory: ['model?'], organization_rules: ['model?'], quality: ['model?'], sealed_box: ['box?'], web: ['browser_box?'], workbench: ['workbench_box'],
  })
  expect((await call(program, olga, 'GET', '/api/v1/areas/finance/troubles')).body.troubles.map(({ code }: { code: string }) => code)).toEqual(['files.office_away'])

  // Whoever tests one of them reads that it is not reached, and not an error of the program
  const steps = await Promise.all(['shop', 'warehouse', 'rooms', 'old-handbook'].map(async (name) => {
    const { status, body } = await post(`connections/${name}/test`, {})
    return [name, status, body.ok, body.steps[0].question, body.steps[0].code]
  }))
  expect(steps).toEqual(['shop', 'warehouse', 'rooms', 'old-handbook'].map((name) => [name, 200, false, 'reached', 'not_reachable']))
  expect(await call(program, olga, 'PUT', '/api/v1/areas/finance/memory-service/mem0', { address: away, key: { value: 'made-up-key' }, textsLeaveTheNetwork: true, replaces: null, reason: 'It is away.' })).toMatchObject({ status: 400, body: { error: { reason: 'away' } } })

  // Every page of the area opens
  const pages = ROUTES.filter(({ method, path }) => method === 'GET' && /^\/api\/v1\/areas\/:area\/[^:]+$/.test(path))
  expect(pages.length).toBeGreaterThan(100)
  const wrong: string[] = []
  for (const { id, path } of pages) {
    const from = performance.now()
    const { status, body } = await call(program, olga, 'GET', path.replace(':area', 'finance'))
    if (status >= 500 || performance.now() - from > 5_000) wrong.push(`${id}: ${status} ${JSON.stringify(body).slice(0, 200)}`)
  }
  expect(wrong).toEqual([])
  expect(t.lines.filter(({ level }) => level === 'error')).toEqual([])
})
