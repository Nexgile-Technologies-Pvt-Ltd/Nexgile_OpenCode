/**
 * The example package `parcels` in the real program (OPN-3): the freight company has an agent of its own, made up as docs/agents/made-up-apps.md
 * says, and a scripted model decides what ours asks it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { FREIGHT_HOST, FREIGHT_KEY_HEADER, FREIGHT_KEYS, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { type Script, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { call, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

export const AREA = '/api/v1/areas/finance'
const FOLDER = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/parcels')

const NUMBER = '{ type: string, minLength: 1, maxLength: 20 }'
const workflow = (id: string, input: string, steps: string) => `id: ${id}
title: ${id === 'move' ? 'Deliver on another day' : 'Look where a parcel is'}
time_zone: Europe/Berlin
case: { key: "\${input.questionId}", keep: 30d }
deadline: 20d
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { questionId: ${NUMBER}, number: ${NUMBER}${input} }, required: [questionId, number] }
steps:
${steps}
`
/** Beside the workflow of the package, whose agent asks: one that orders another day itself, and one that only looks. */
const MORE = {
  'workflows/move.yaml': workflow('move', ', day: { type: string, format: date }', `  - { id: order, title: Order the day, kind: action, action: move-delivery, with: { number: "\${input.number}", day: "\${input.day}" }, retry: { attempts: 9, wait: 1s, errors: before_effect }, on_failure: stop }
  - { id: moved, title: Moved, kind: end, result: moved }`).replace('required: [questionId, number]', 'required: [questionId, number, day]'),
  'workflows/look.yaml': workflow('look', '', `  - { id: see, title: See where it is, kind: read, read: get-shipment, with: { number: "\${input.number}" }, retry: { attempts: 9, wait: 1s, errors: before_effect } }
  - { id: seen, title: Seen, kind: end, result: seen }`).replace('\nsteps:', '\noutput: { status: "${steps.see.output.status}" }\nsteps:'),
  'tests/moves.yaml': 'id: moves\ntitle: Another day\nworkflow: move\ninput: { questionId: Q-2, number: "88213", day: 2027-01-20 }\nmust: true\nexpect: { result: moved }\n',
}
const encoder = new TextEncoder()
export type FileChanges = Record<string, (text: string) => string>
export function parcelsFiles(change: FileChanges = {}): Map<string, Uint8Array> {
  const paths = readdirSync(FOLDER, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
  const texts = new Map<string, string>([...paths.map((path): [string, string] => [path.slice(FOLDER.length + 1), readFileSync(path, 'utf8')]), ...Object.entries(MORE)])
  const policy = 'policies/freight.cedar'
  texts.set(policy, `${texts.get(policy)}\npermit (principal == Workflow::"move", action == Action::"move-delivery", resource);\n`)
  for (const [path, how] of Object.entries(change)) texts.set(path, how(texts.get(path) ?? ''))
  return new Map([...texts].map(([path, text]) => [path, encoder.encode(text)]))
}

export interface ParcelsOptions {
  /** Of the connection, beside where the card lies and how the program signs in. */
  settings?: JsonObject
  /** Beside `settings:` of the connection, such as `test`. */
  beside?: string
  features?: Parameters<typeof withFeatures>
  /** More lines of the area. */
  area?: string
}

export interface ParcelsWorld {
  apps: FakeApps
  model: ScriptedModelServer
  t: TestInstallation
  /** The whole text, for a program that is a process of its own. */
  settingsText(): string
  start(options?: ProgramOptions): Promise<Program>
  install(program: Program, change?: FileChanges): Promise<string>
  next(way: string, more?: JsonObject): Promise<void>
  tasks(): TaskThere[]
  shipment(number: string): { day: string; changes: number }
  drop(): Promise<void>
}
export interface TaskThere {
  id: string
  state: string
  asked: Array<{ message: string; words: string }>
  call_backs: Array<{ url: string }>
  /** Lines that are open on it now. */
  lines: number
}

export async function parcelsWorld({ settings = {}, beside = '', features = ['a2a', 'files'], area = '' }: ParcelsOptions = {}): Promise<ParcelsWorld> {
  const apps = await startFakeApps({ port: 0 })
  await apps.do('a2a', 'card', { sign_in: 'key' })
  const model = startScriptedModel()
  const port = await freePort()
  const issuer: Bun.Server<undefined> = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { const at = `${issuer.url.origin}/issuer`; return Response.json({ issuer: at, authorization_endpoint: `${at}/authorize`, token_endpoint: `${at}/token`, jwks_uri: `${at}/keys` }) } })
  const freight = { url: `${apps.at(FREIGHT_HOST)}/.well-known/agent-card.json`, sign_in: { header: FREIGHT_KEY_HEADER }, seconds: 5, skills: { 'find-shipment': 'reads', 'change-delivery-day': 'changes' }, ...settings }
  let whole = ''
  const t = await createInstallation((text) => (whole = `${withFeatures(...features)(text)
    .replace('  sales:\n', `${area}    connections:\n      freight: { kind: a2a, settings: ${JSON.stringify(freight)}, secret: { env: FREIGHT_KEY }${beside} }\n  sales:\n`)
    .replace(/(sales:\n(?: {4}.*\n)*?) {4}features: .*\n/, '$1')
    .replace('https://sign-in.example.com', `${issuer.url.origin}/issuer`)
    .replace('https://studio.example.com', 'http://127.0.0.1:1')
    .replace('https://tools.example.com/agents', `http://127.0.0.1:${port}/agents`)
    .replace('127.0.0.1:0', `127.0.0.1:${port}`)}network: { noProxy: [127.0.0.1] }
models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`))
  t.env.FREIGHT_KEY = Object.keys(FREIGHT_KEYS)[0]!
  const there = () => apps.state('a2a') as unknown as { agent: { tasks: TaskThere[]; shipments: Array<{ number: string; day: string; changes: number }> } }
  return {
    apps, model, t,
    settingsText: () => (t.settings(), whole),
    start: (options = {}) => t.start({ fetch: undefined, env: t.env, ...options }),
    async install(program, change) {
      const releaseId = await installedRelease(program, { files: parcelsFiles(change) })
      const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })
      if (result.kind === 'refused') throw new Error(result.message)
      const [{ digest }] = (await t.owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
      await openConnections(program.runtime.store, 'finance', (await program.runtime.releases.load('finance', digest))!)
      return releaseId
    },
    next: async (way, more = {}) => void (await apps.do('a2a', 'next', { way, ...more })),
    tasks: () => there().agent.tasks,
    shipment: (number) => there().agent.shipments.find((one) => one.number === number)!,
    async drop() {
      await t.drop()
      await Promise.all([apps.stop(), model.stop(), issuer.stop(true)])
    },
  }
}

/** Asks once, and gives the numbers of shipments that the question lacks when the other agent wants one. */
export const asksFreight = (answer: string): Script => ({ input, answers }) => {
  const last = answers.at(-1)
  const asks = (more: JsonObject = {}) => ({ tool: 'ask-freight', input: { question: String(input.question), ...more } })
  if (last === undefined) return asks()
  const asked = /"answers_question": \{"question": "([^"]+)"/.exec(last)?.[1]
  if (asked) return asks({ answers_question: { question: asked, text: answer } })
  return { says: { answer: last.slice(0, 1_900) } }
}

export type Api = (who: TestCaller, method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>
export const apiOf = (program: Program): Api => (who, method, path, body) => call(program, who, method, `${AREA}${path}`, body)

export async function beginRun(api: Api, who: TestCaller, name: string, input: JsonObject): Promise<string> {
  const { status, body } = await api(who, 'POST', `/workflows/${name}/runs`, { input })
  if (![200, 201].includes(status)) throw new Error(`The run did not begin: ${status} ${JSON.stringify(body)}`)
  return body.runId
}
/** The run when it is over, or when `holds` says so of it. */
export async function runWhen(api: Api, who: TestCaller, runId: string, holds: (run: any) => boolean = (run) => ['done', 'failed', 'canceled', 'timed_out'].includes(run.state), withinMs = 60_000): Promise<any> {
  for (const last = Date.now() + withinMs; ; await Bun.sleep(100)) {
    const { body: run } = await api(who, 'GET', `/runs/${runId}`)
    if (holds(run)) return run
    if (Date.now() > last) throw new Error(`The run ${runId} stands so: ${JSON.stringify(run).slice(0, 2_000)}`)
  }
}
export const eventsOf = async (api: Api, who: TestCaller, runId: string): Promise<any[]> => (await api(who, 'GET', `/runs/${runId}/events?limit=500`)).body.events.map(({ event }: any) => event)
