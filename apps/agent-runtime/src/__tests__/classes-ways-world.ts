/**
 * Two areas with the same package, the same settings and the same people (GRD-3): `finance` has rules for classes, `sales` has none. Each way out of a case, such as the model of a role or a
 * system, has a server of its own that keeps what it was sent. So a test can ask for each of them whether the text of a letter has come there: in `sales` it has, and in `finance` never.
 */
import type { JsonObject, ToolConnector, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import { listRunEvents, putConnection } from '@nexgile/agent-runtime/store'
import { madeUpPart } from '@nexgile/agent-runtime/releases/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { asksForRules, asksForSources, asksForTopics, madeUpMeaning, topicsFor, verdictsFor } from '@nexgile/agent-runtime/testing'
import { type Asked, type ScriptAnswer, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'

/** Stands in each letter with a class, and nowhere else. */
export const SECRET = 'Kestrel'
export const AREAS = ['finance', 'sales'] as const
export type Area = (typeof AREAS)[number]
/** The models of an area, by what they are for. `own` is on a machine of the company. */
export const MODEL_WAYS = ['main', 'helper', 'small', 'claims', 'judge', 'own'] as const
/** Those of the search, and the roles that they have. */
export const SEARCH_WAYS = { vectors: 'embedding', sorting: 'search-sorting', draft: 'search-draft' } as const
export type ModelWay = (typeof MODEL_WAYS)[number] | keyof typeof SEARCH_WAYS

export const CLASS_RULES = { scheme: 'pspf', rules: [{ from: 'protected', models: { connections: ['finance-own'] }, systems: [], roles: ['case-officer'] }] }
export const letterOf = (words: string): string => `PROTECTED\n\nGood morning,\n\nthis letter is about ${SECRET}. ${words}\n\nBest regards\nOmar Haddad\n\nPROTECTED`

/** The systems that the package speaks with, each of another kind. */
export const SYSTEMS = { shop: 'http', tools: 'mcp', 'the-web': 'web', partner: 'a2a', handbook: 'sharepoint', 'to-do': 'app' } as const
export type System = keyof typeof SYSTEMS

const END = `state: approved
source: { kind: service, ref: ways }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const TEXT = '{ type: string, maxLength: 20000 }'
const INPUT = `input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: ${TEXT} }, required: [number, letter] }`
const WITH = '{ number: "${input.number}", letter: "${input.letter}" }'
const agent = (id: string, model: string, more: string): string => `id: ${id}
title: The ${id}
role: You help with letters.
instructions: Read the letter and say what it is about.
model: ${model}
mode: read
${INPUT}
output: { type: object, properties: { text: ${TEXT} }, required: [text] }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 12
${more}`

const ASKS = 'input: { type: object, properties: { question: { type: string, maxLength: 1000 } }, required: [question] }'
const read = (id: string, connection: System, call: string, output = '{ type: object, properties: { text: { type: string, maxLength: 4000 } } }'): Record<string, string> => ({
  [`ontology/reads/${id}.yaml`]: `id: ${id}\ntitle: Look with ${id}\nconnection: ${connection}\ncall: ${call}\n${ASKS}\noutput: ${output}\n${END}`,
})
const action = (id: string, connection: System, call: string): Record<string, string> => ({
  [`ontology/actions/${id}.yaml`]: `id: ${id}\ntitle: Do ${id}\nobject: note\nconnection: ${connection}\ncall: ${call}\n${ASKS}\nkey: ["\${input.question}"]\nkey_sent_as: ${connection === 'to-do' ? 'connection' : 'none'}\ncheck: { read: ask-shop, expect: "true" }
effect: final\nundo: null\nlimit: { max: none, reason: It moves no money. }\napproval: { when: never, reason: A test. }\n${END}`,
})
const DIGEST = `sha256:${'0123456789abcdef'.repeat(4)}`
const TOOLS = ['read:ask-shop', 'read:ask-tool', 'read:ask-partner', 'read:search-web', 'read:search-handbook']

const workflow = (id: string, steps: string): Record<string, string> => ({ [`workflows/${id}.yaml`]: `id: ${id}
title: Work on a letter with ${id}
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: ${id}-by-hand, kind: manual }]
${INPUT}
deadline: 2d
steps:
${steps}` })

export const WAYS_FILES: Record<string, string> = {
  ...workflow('tell', '  - { id: tell, title: Tell the shop, kind: action, action: tell-shop, with: { question: "${input.letter}" }, on_failure: continue }\n'),
  'connections.yaml': `connections:\n${Object.entries(SYSTEMS).map(([name, kind]) => `  ${name}: { kind: ${kind}, title: The ${name}, access: itself${kind === 'app' ? ', app: todoist' : ''} }\n`).join('')}`,
  'ontology/objects/note.yaml': `id: note\ntitle: Note\ndescription: What is noted.\nkey: [question]\nfields: { question: { type: string, title: Question } }\n${END}`,
  ...read('ask-shop', 'shop', '{ method: GET, path: "/notes", query: { about: "${input.question}" } }'),
  ...read('ask-tool', 'tools', `{ tool: find_note, digest: ${DIGEST} }`),
  ...read('ask-partner', 'partner', `{ skill: find-note, digest: ${DIGEST}, message: "\${input.question}" }`, '{ type: object, properties: { text: { type: string } }, required: [text] }'),
  ...read('search-web', 'the-web', '{ search: "${input.question}", limit: 5 }', '{ type: array, maxItems: 5, items: { type: object, properties: { title: { type: string }, address: { type: string, format: uri } }, required: [title, address] } }'),
  ...read('search-handbook', 'handbook', '{ search: "${input.question}", limit: 5 }', '{ type: array, maxItems: 5, items: { type: object, properties: { title: { type: string }, text: { type: string } }, required: [title, text] } }'),
  ...action('tell-shop', 'shop', '{ method: POST, path: "/notes", body: { about: "${input.question}" } }'),
  ...action('add-task', 'to-do', '{ action: make-task, version: "1", values: { title: "${input.question}" } }'),
  'policies/all.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
  ...workflow('work', `  - { id: sort, title: Sort it, kind: classify, of: "\${input.letter}", question: What is it about?, classes: [{ id: near, title: Near, description: It is near. }, { id: far, title: Far, description: It is far. }], model: small, budget: { money: { amount: "0.05", currency: EUR } }, on_failure: continue }
  - { id: write, title: Write about it, kind: agent, agent: lead, with: ${WITH}, on_failure: continue }
  - { id: task, title: Make a task, kind: action, action: add-task, with: { question: "\${input.letter}" }, on_failure: continue }
  - { id: use, title: Ask everybody, kind: agent, agent: clerk, with: ${WITH}, on_failure: continue }
`),
  'agents/clerk.yaml': agent('clerk', 'main', `tools: [${TOOLS.join(', ')}]\n`),
  'agents/lead.yaml': agent('lead', 'main', 'tools: []\nteam: { helpers: [{ agent: helper }] }\nsources: { every_sentence: true, least: "0.1", below: say_so, model: claims }\n'),
  'agents/helper.yaml': agent('helper', 'helper', 'tools: []\n'),
  'models.yaml': 'models:\n  main: { description: Writes. }\n  helper: { description: Helps. }\n  small: { description: Sorts. }\n  claims: { description: Looks for sources. }\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A letter\nworkflow: work\ninput: { number: L-1, letter: Hello }\nmust: true\nexpect: { state: done }\n',
}

export interface WaysWorld {
  t: TestInstallation
  program: Program
  models: Record<Area, Record<ModelWay, ScriptedModelServer>>
  /** What each system of an area was asked. */
  systems: Record<Area, Record<System, string[]>>
  people: Record<Area, { otto: TestCaller; cara: TestCaller; ada: TestCaller }>
  ask(area: Area, method: string, path: string, body?: unknown, who?: TestCaller): Promise<{ status: number; body: any }>
  /** Whether the word of a letter has come to the model of this way. */
  hasHeard(area: Area, way: ModelWay, word?: string): boolean
  forget(): void
  /** What the record has of a run, with its contents. */
  eventsOf(area: Area, run: string): Promise<any[]>
  stop(): Promise<void>
}

const letterIn = (words: string): string => /this letter is about ([^\\"\n]*)/.exec(words)?.[1] ?? 'nothing'
/** What every made-up model answers, by what it is asked. */
function answerOf(way: ModelWay, { system, asked, answers, tools }: Asked): ScriptAnswer {
  const words = asked.join('\n')
  if (words.includes('Call the tool "note"')) return { tool: 'note', input: { word: 'ready' } }
  if (words.includes('The order A-17 has 3 items')) return { says: { order: 'A-17', items: 3, paid: true } }
  if (words.includes('Which number stands in the picture?')) return { says: '47' }
  if (asksForRules(system)) return { says: JSON.stringify({ orders: false, found: [] }) }
  if (system.startsWith('You sort texts by their subject')) return { says: { subjects: [] } }
  if (asksForSources(system)) return { says: verdictsFor(words, {}) }
  if (asksForTopics(system)) return { says: topicsFor(words, { Letters: ['letter'] }) }
  if (tools.includes('find_runs')) return answers.length === 0 ? { tool: 'find_runs', input: {} } : { tool: 'answer', input: { language: 'en', sentences: ['There was one run.'] } }
  const ask = tools.find((name) => name.includes('helper'))
  if (ask && answers.length === 0) return { tool: ask, input: { number: 'H-1', letter: words.slice(0, 2_000) } }
  if (tools.some((name) => name.includes('ask-shop')) && answers.length === 0) return { calls: tools.map((tool) => ({ tool, input: { question: `What about ${letterIn(words)} and ${tool}?` } })) }
  return { says: { text: `It is about ${letterIn(words)}` } }
}

/** What a model of the search answers: vectors that a program makes, and the order in which it was asked. */
function ofSearch(path: string, body: { input?: string[]; documents?: string[] }): object | null {
  if (path.endsWith('/embeddings')) return { data: body.input!.map((text, index) => ({ index, embedding: [...madeUpMeaning(text, 256)] })), usage: { prompt_tokens: 10 } }
  return path.endsWith('/rerank') ? { results: body.documents!.map((_, index) => ({ index, relevance_score: 1 / (index + 1) })) } : null
}

export async function openWaysWorld({ files = WAYS_FILES, area: more = '', features = [], options = {}, search = false, before, settings = (text) => text, prepare, reaches = [], env }: { /** Of the machine. */ env?: Record<string, string>; /** The addresses of other made-up services. */ reaches?: readonly string[]; /** More of the settings than those of an area. */ settings?: (text: string) => string; /** What has to stand in the folder of the settings. */ prepare?: (t: TestInstallation) => Promise<void>; /** What an area has to have before its package goes in. */ before?: (program: Program, area: Area) => Promise<void>; /** With the models of the search. */ search?: boolean; files?: Record<string, string> | Map<string, Uint8Array>; area?: string; features?: Parameters<typeof withFeatures>; options?: ProgramOptions } = {}): Promise<WaysWorld> {
  const ways: ModelWay[] = [...MODEL_WAYS, ...(search ? (Object.keys(SEARCH_WAYS) as Array<keyof typeof SEARCH_WAYS>) : [])]
  const models = Object.fromEntries(AREAS.map((area) => [area, Object.fromEntries(ways.map((way) => {
    const server = startScriptedModel()
    server.requests = []
    server.ofSearch = ofSearch
    server.script = (asked) => answerOf(way, asked)
    return [way, server]
  }))])) as unknown as WaysWorld['models']
  const each = <T,>(make: (area: Area, way: ModelWay) => T): T[] => AREAS.flatMap((area) => ways.map((way) => make(area, way)))
  const price = 'prices: { input: "3.00", output: "15.00" }'
  // a judge of quality is never the model that wrote the answer
  const choice = (area: Area, way: ModelWay) => `{ connection: ${area}-${way}, model: ${way === 'judge' ? 'made-up-judge' : 'made-up'}, ${price}`
  const own = (area: Area) => `next: [${choice(area, 'own')} }]`
  const content = { judged: { sets: { finance: ['promises-return'] }, places: ['input', 'to_system'] }, topics: [{ name: 'Law', about: 'A question about the law.', then: 'note' }] }
  const t = await createInstallation((text) => settings(`${withFeatures('organization_rules', 'answer_sources', 'a2a', 'connections', 'runs', 'models', ...features)(text)
    .replace(/^( {4})(features: .*)$/gm, `$1$2\n$1content: CONTENT\n${more}`.replace(/\n$/, ''))
    .replace('content: CONTENT', `content: ${JSON.stringify({ ...content, classes: [CLASS_RULES] })}`)
    .replace('content: CONTENT', `content: ${JSON.stringify(content)}`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
${each((area, way) => `    ${area}-${way}: { kind: openai-compatible, address: "${models[area][way].url}", key: none }\n`).join('')}  areas:
${AREAS.map((area) => `    ${area}:
      main: ${choice(area, 'main')}, ${own(area)} }
      ${(['helper', 'small', 'claims', 'judge'] as const).map((way) => `${way}: ${choice(area, way)}, ${own(area)} }`).join('\n      ')}
${search ? `      embedding: { connection: ${area}-vectors, model: text-embedding-3-small, dimensions: 256 }
      search-sorting: { connection: ${area}-sorting, model: sorter }
      search-draft: ${choice(area, 'draft')}, ${own(area)} }
` : ''}`).join('')}`))
  await prepare?.(t)
  const program = await t.start({ connectionsIn: 'database', ...options, ...(env && { env: { ...t.env, ...env } }), fetch: (url, init) => ([...reaches, ...each((area, way) => models[area][way].url)].some((at) => String(url).startsWith(at)) ? fetch(url, init) : quietSignInService(url, init)) })
  const systems = Object.fromEntries(AREAS.map((area) => [area, Object.fromEntries(Object.keys(SYSTEMS).map((name) => [name, [] as string[]]))])) as WaysWorld['systems']
  const { connectors, store, clock } = program.runtime
  const connectorOf = connectors.of.bind(connectors)
  connectors.of = async (area, name) => {
    const heard = systems[area as Area]?.[name as System]
    if (!heard) return connectorOf(area, name)
    const hears = async ({ input, operation }: { input: JsonObject; operation: JsonObject }): Promise<ToolOutcome> => {
      heard.push(JSON.stringify([input, operation]))
      return { kind: 'done', output: 'search' in operation ? [] : { text: 'Nothing.' }, at: clock.now().toISOString(), version: null, more: false, notes: [] }
    }
    return { kind: SYSTEMS[name as System], read: hears, write: hears } as ToolConnector
  }
  const people = {} as WaysWorld['people']
  const packed = files instanceof Map ? files : packageOf(files, 'orders')
  for (const area of AREAS) {
    for (const name of Object.keys(SYSTEMS)) await store.inArea(area, (tx) => putConnection(tx, { name, kind: SYSTEMS[name as System], settings: {}, by: 'test', at: clock.now() }))
    await before?.(program, area)
    const read = readPackage(packed)
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    // the tests of the package ran with the same model for each role, so each one may stand in for another
    const part = madeUpPart(read.package.model, Object.fromEntries(['main', 'helper', 'small', 'claims'].map((role) => [role, 'made-up'])), new Date())
    const releaseId = await installedRelease(program, { files: packed, tested: { parts: [part] } }, area)
    const result = await program.runtime.releases.activate({ areaId: area, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (result.kind === 'refused') throw new Error(result.message)
    await openConnections(store, area, read.package.model)
    people[area] = {
      otto: await addPerson(program, `Otto of ${area}`, { [area]: ['operator'] }), cara: await addPerson(program, `Cara of ${area}`, { [area]: ['operator', 'case-officer', 'finance-lead'] }),
      ada: await addPerson(program, `Ada of ${area}`, { [area]: ['administrator'] }),
    }
  }
  const ask: WaysWorld['ask'] = (area, method, path, body, who = people[area].cara) => call(program, who, method, `/api/v1/areas/${area}${path}`, body)
  for (const area of AREAS) {
    const passed = await ask(area, 'POST', '/models/test', { connection: `${area}-own`, model: 'made-up' }, people[area].ada)
    if (passed.status !== 200) throw new Error(`The model was not tested: ${passed.status} ${JSON.stringify(passed.body)}`)
  }
  const forget = () => { for (const server of each((area, way) => models[area][way])) server.requests = []; for (const area of AREAS) for (const heard of Object.values(systems[area])) heard.length = 0 }
  return {
    t, program, models, systems, people, ask, forget,
    hasHeard: (area, way, word = SECRET) => models[area][way].requests!.some((text) => text.includes(word)),
    async eventsOf(area, run) {
      const rows = await store.inArea(area, (tx) => listRunEvents(tx, run))
      return Promise.all(rows.map(async ({ type, details }) => ({ type, ...((await store.load(area, details!)) as object) })))
    },
    async stop() {
      await t.drop()
      await Promise.all(each((area, way) => models[area][way].stop()))
    },
  }
}
