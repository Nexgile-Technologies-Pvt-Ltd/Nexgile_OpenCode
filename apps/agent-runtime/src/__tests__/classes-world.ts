/**
 * An area with rules for classes of information (GRD-3), in the real program. Texts of the class PROTECTED may go to the model of the company's own machine and nowhere else, and only a case officer
 * sees them. Every server beside it keeps what it was sent, so a test can ask whether a word of such a text has come to it.
 */
import { listRunEvents, putConnection } from '@nexgile/agent-runtime/store'
import { type Asked, type ScriptAnswer, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { LETTER_FILES, type PostOffice, postOffice, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'

/** Stands in each text with a class, and in none of the others. */
export const SECRET = 'Kestrel'
export const protectedLetter = (words = `The visit of ${SECRET} is on Friday.`): string => `PROTECTED\n\nGood morning,\n\n${words}\n\nBest regards\nOmar Haddad\n\nPROTECTED`

export const CLASS_RULES = { scheme: 'pspf', rules: [{ from: 'protected', models: { connections: ['own-au'] }, systems: [], roles: ['case-officer'] }] }

export interface ClassesWorld {
  t: TestInstallation
  program: Program
  /** On a machine of the company. */
  own: ScriptedModelServer
  vendor: ScriptedModelServer
  /** What each of them was asked, as it came. */
  ownAsked: Asked[]
  vendorAsked: Asked[]
  post: PostOffice
  /** `cara` is a case officer. */
  people: Record<'otto' | 'cara' | 'aida' | 'ada' | 'carl', TestCaller>
  ask(method: string, path: string, body?: unknown, who?: TestCaller): Promise<{ status: number; body: any }>
  /** Starts a run with this letter. */
  start(number: string, letter: string, who?: TestCaller): Promise<string>
  /** The events of a run, as the store has them. */
  events(run: string): Promise<Array<{ type: string } & Record<string, any>>>
  stop(): Promise<void>
}

export async function openClassesWorld({ area = '', settings = (text) => text, rules = CLASS_RULES, files = LETTER_FILES }: { area?: string; files?: Record<string, string>; settings?: (text: string) => string; rules?: object | null } = {}): Promise<ClassesWorld> {
  const [own, vendor] = [startScriptedModel(), startScriptedModel()]
  const [ownAsked, vendorAsked]: [Asked[], Asked[]] = [[], []]
  /** The test of a model (`models/questions.ts`) and what the Runtime asks when it begins are about no case. */
  const answers = (heard: Asked[]) => (asked: Asked): ScriptAnswer | Promise<ScriptAnswer> => {
    const words = asked.asked.join('\n')
    if (words.includes('Call the tool "note"')) return { tool: 'note', input: { word: 'ready' } }
    if (words.includes('The order A-17 has 3 items')) return { says: { order: 'A-17', items: 3, paid: true } }
    if (words.includes('Which number stands in the picture?')) return { says: '47' }
    return words.includes('<data-') ? (heard.push(asked), writesBack(asked)) : { says: 'Hello.' }
  }
  own.script = answers(ownAsked)
  vendor.script = answers(vendorAsked)
  const t = await createInstallation((text) => settings(`${withFeatures('settings', 'organization_rules', 'runs', 'models')(text)
    .replace(/^( {4})(features: .*)$/m, `$1$2\n${rules ? `$1content: ${JSON.stringify({ classes: [rules] })}\n` : ''}${area}`.replace(/\n$/, ''))}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own-au: { kind: openai-compatible, address: "${own.url}", key: none }
    vendor: { kind: openai-compatible, address: "${vendor.url}", key: none }
  areas:
    finance:
      main: { connection: vendor, model: made-up, prices: { input: "3.00", output: "15.00" }, next: [{ connection: own-au, model: made-up, prices: { input: "3.00", output: "15.00" } }] }
`))
  const post = postOffice()
  const program = await t.start({ connectionsIn: 'database', fetch: (url, init) => ([own, vendor].some((one) => String(url).startsWith(one.url)) ? fetch(url, init) : quietSignInService(url, init)) })
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (areaId, name) => (name === 'post' ? post.connector : of(areaId, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  await activate(program, files)
  const people = {
    otto: await addPerson(program, 'Otto', { finance: ['operator'] }), cara: await addPerson(program, 'Cara', { finance: ['operator', 'case-officer', 'finance-lead'] }), aida: await addPerson(program, 'Aida', { finance: ['auditor'] }),
    ada: await addPerson(program, 'Ada', { finance: ['administrator'] }), carl: await addPerson(program, 'Carl', { finance: ['operator', 'case-officer', 'finance-lead'] }),
  }
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
    await identities.put('finance', { kind, package: 'orders', id, sponsor: people.cara.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
  const ask: ClassesWorld['ask'] = (method, path, body, who = people.otto) => call(program, who, method, `/api/v1/areas/finance${path}`, body)
  // a model that steps in for another one has passed a test of its own
  const passed = await ask('POST', '/models/test', { connection: 'own-au', model: 'made-up' }, people.ada)
  if (passed.status !== 200) throw new Error(`The model was not tested: ${passed.status} ${JSON.stringify(passed.body)}`)
  return {
    t, program, own, vendor, ownAsked, vendorAsked, post, people, ask,
    async start(number, letter, who = people.otto) {
      const { status, body } = await ask('POST', '/workflows/reply/runs', { input: { number, letter } }, who)
      if (status !== 201) throw new Error(`The run did not start: ${status} ${JSON.stringify(body)} ${status === 500 ? JSON.stringify(t.lines.slice(-4)) : ''}`)
      return body.runId
    },
    async events(run) {
      const rows = await store.inArea('finance', (tx) => listRunEvents(tx, run))
      return Promise.all(rows.map(async ({ type, details }) => ({ type, ...((await store.load('finance', details!)) as object) })))
    },
    async stop() {
      await t.drop()
      await Promise.all([own.stop(), vendor.stop()])
    },
  }
}
