/**
 * A shop to which people and programs hand in papers, an agent reads each, a step writes an answer, and a person gives one more when asked: whole
 * workflows of the real program, for the list of all files of an area (FIL-7). The model follows a script, and a test can move the time.
 */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { cleanUp } from '@nexgile/agent-runtime/record'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import type { AreaFeature } from '../features.ts'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

export const DAY = 86_400_000
export const AREA = '/api/v1/areas/finance'
const PAPERS: Record<string, string> = {
  'workflows/check.yaml': `id: check
title: Check a paper
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers:
  - { id: by-hand, kind: manual }
  - { id: from-shop, kind: api }
input:
  type: object
  properties:
    order: { type: string, maxLength: 300 }
    paper: { type: string, format: file }
  required: [order, paper]
steps:
  - { id: read, title: Read it, kind: agent, agent: reader, with: { paper: "\${input.paper}" }, on_failure: stop }
  - { id: letter, title: Write the letter, kind: write-file, name: "Letter for \${input.order}", content: "It says {{days}} days.", with: { days: "\${steps.read.output.days}" }, as: txt }
  - { id: done, title: Done, kind: end, result: done }
deadline: 30d
`,
  'workflows/ask.yaml': `id: ask
title: Ask for a paper
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: ask-by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 300 } }, required: [order] }
steps:
  - { id: paper, title: The paper, kind: ask, to: role:finance-lead, question: Which paper came?, form: [{ id: paper, label: The paper, kind: file }], deadline: 30d }
  - { id: read, title: Read it, kind: agent, agent: reader, with: { paper: "\${steps.paper.output.paper}" }, on_failure: stop }
  - { id: done, title: Done, kind: end, result: done }
deadline: 40d
`,
  'agents/reader.yaml': `id: reader
title: Reads papers
role: You work in a shop.
instructions: Say how many days the paper speaks of, and 0 when it speaks of none.
model: main
mode: read
tools: []
input: { type: object, properties: { paper: { type: string, format: file } }, required: [paper] }
output: { type: object, properties: { days: { type: integer } }, required: [days] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'models.yaml': 'models:\n  main: { description: Reads. }\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody asks\nworkflow: ask\ninput: { order: A-1 }\nmust: true\nexpect: { result: done }\n',
}

/** The same work in a package that wants its files to go sooner. */
const SHORT: Record<string, string> = {
  'workflows/check-short.yaml': PAPERS['workflows/check.yaml']!.replace('id: check\n', 'id: check-short\n').replaceAll(/by-hand|from-shop/g, '$&-short'),
  'agents/reader.yaml': PAPERS['agents/reader.yaml']!,
  'models.yaml': PAPERS['models.yaml']!,
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody asks\nworkflow: check-short\ninput: { order: A-1, paper: { name: a.txt, text: within 3 days } }\nmust: true\nexpect: { result: done }\n',
}

export interface PaperShop {
  t: TestInstallation
  /** What stands in the file of the settings, for a program of its own (`startProcess`). */
  settings: string
  program: Program
  model: ScriptedModelServer
  heard: Asked[]
  clock: Clock
  /** Works here and may change things. */
  olga: TestCaller
  anna: TestCaller
  lea: TestCaller
  /** She sets the times. */
  ada: TestCaller
  shop: TestCaller
  /** So many days go by for every program of this shop. */
  pass(days: number): void
  /** One more copy of the program, for its routes and its rounds. A process has one engine, so runs stay with the first one. */
  other(): Promise<Program>
  ask(method: string, path: string, body?: unknown, who?: TestCaller): ReturnType<typeof call>
  /** The shop, or a person, hands in a paper, and the workflow is done with it. */
  paper(order: string, name: string, text: string | Uint8Array, by?: TestCaller, workflow?: string): Promise<{ file: string; run: string; case: string }>
  /** Somebody is asked for a paper and gives this one. Without it, the question stays open. */
  asked(order: string, paper?: { name: string; text: string }): Promise<{ file: string | null; question: string; run: string; case: string }>
  caseOf(run: string): Promise<string>
  isOver(run: string): Promise<void>
  /** Every object of the store, by its key. */
  objects(): Promise<string[]>
  /** Those in whose bytes this text stands. */
  objectsWith(text: string): Promise<string[]>
  /** Every row of every table, also those of the engine, in which this text stands. */
  rowsWith(text: string): Promise<string[]>
  /** The round of an hour: how many files went, and then their bytes. */
  round(program?: Program): Promise<number>
  events(run: string): Promise<Array<{ actor: { kind: string; id: string }; event: Record<string, unknown> }>>
  close(): Promise<void>
}

/** `inArea`: more lines of the settings of the area. `daysAgo`: it opens in the past. `program`: more options of its program. */
export async function openPaperShop({ features = ['files', 'settings'], inArea = '', daysAgo = 0, program: options = {} }: { features?: AreaFeature[]; inArea?: string; daysAgo?: number; program?: ProgramOptions } = {}): Promise<PaperShop> {
  const model = startScriptedModel()
  const heard: Asked[] = []
  model.script = (asked) => {
    heard.push(asked)
    return { says: { days: Number(/within (\d+) days/.exec(asked.asked[0]!)?.[1] ?? 0) } }
  }
  let settings = ''
  const t = await createInstallation((text) => (settings = `${withFeatures(...features)(text).replace(/^( {2}finance:\n)/m, `$1${inArea}`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`))
  let later = -daysAgo * DAY
  const clock: Clock = { now: () => new Date(Date.now() + later), waitUntil: (time, signal) => systemClock.waitUntil(new Date(time.getTime() - later), signal) }
  const start = (more: ProgramOptions = {}) => t.start({ clock, sharedTime: async () => clock.now(), fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)), ...more })
  const program = await start(options)
  const endsAt = new Date(clock.now().getTime() + 3650 * DAY)
  for (const [name, more] of [['papers', ''], ['short', 'keep_files: 10d\n']] as const) {
    const files = name === 'papers' ? PAPERS : SHORT
    const release = await installedRelease(program, { files: packageOf(files, name, more) })
    const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId: release, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (result.kind === 'refused') throw new Error(result.message)
  }
  const [ada, olga, anna, lea] = await Promise.all([addPerson(program, 'Ada', { finance: ['administrator'] }, { endsAt }), addPerson(program, 'Olga', { finance: ['operator'] }, { endsAt }), addPerson(program, 'Anna', { finance: ['auditor'] }, { endsAt }), addPerson(program, 'Lea', { finance: ['finance-lead'] }, { endsAt })])
  const shop = await addKey(program, 'finance', 'builder', { name: 'The web shop', endsAt: new Date(clock.now().getTime() + 360 * DAY) })
  const last = new Date(clock.now().getTime() + 360 * DAY).toISOString().slice(0, 10)
  for (const [kind, id, pkg] of [['workflow', 'check', 'papers'], ['workflow', 'ask', 'papers'], ['agent', 'reader', 'papers'], ['workflow', 'check-short', 'short'], ['agent', 'reader', 'short']] as const)
    await program.runtime.identities.put('finance', { kind, package: pkg, id, sponsor: lea.id, until: last, connections: {} }, { kind: 'person', id: 'mia' })
  const ask: PaperShop['ask'] = (method, path, body, who = olga) => call(program, who, method, `${AREA}${path}`, body)
  const caseOf = async (run: string): Promise<string> => ((await t.owner`select case_id as id from runs where id = ${run}`) as Array<{ id: string }>)[0]!.id
  const isOver = (run: string) => until(`the end of ${run}`, async () => {
    const [row] = (await t.owner`select state, ended_at from runs where id = ${run}`) as Array<{ state: string; ended_at: Date | null }>
    if (row?.state === 'failed') throw new Error(`The run has failed: ${JSON.stringify((await shopOf.events(run)).at(-1))}`)
    return row !== undefined && row.ended_at !== null
  })
  const shopOf: PaperShop = {
    t, settings, program, model, heard, clock, ada, olga, anna, lea, shop, ask, caseOf, isOver,
    other: () => start({ parts: () => [] }),
    pass: (days) => void (later += days * DAY),
    async paper(order, name, text, by = shop, workflow = 'check') {
      const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text
      const { status, body: file } = await ask('POST', `/files?${new URLSearchParams({ name })}`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), by)
      if (status !== 201) throw new Error(JSON.stringify(file))
      const started = await ask('POST', `/workflows/${workflow}/runs`, { input: { order, paper: file.id } }, by)
      if (started.status !== 201) throw new Error(JSON.stringify(started.body))
      const run = started.body.runId as string
      await isOver(run)
      return { file: file.id, run, case: await caseOf(run) }
    },
    async asked(order, paper) {
      const started = await ask('POST', '/workflows/ask/runs', { input: { order } })
      if (started.status !== 201) throw new Error(JSON.stringify(started.body))
      const run = started.body.runId as string
      let waits: Array<{ id: string }> = []
      await until('the run asks for the paper', async () => (waits = ((await ask('GET', `/runs/${run}`)).body.waitsFor ?? []) as typeof waits).length > 0, 10_000)
      const question = waits[0]!.id
      if (!paper) return { file: null, question, run, case: await caseOf(run) }
      const added = await ask('POST', `/questions/${question}/files?${new URLSearchParams({ field: 'paper', name: paper.name })}`, new Blob([paper.text], { type: 'application/octet-stream' }), lea)
      const file = added.body.file.id as string
      const answer = await ask('POST', `/questions/${question}/answer`, { answer: { paper: file } }, lea)
      if (answer.body.outcome !== 'taken') throw new Error(JSON.stringify(answer.body))
      await isOver(run)
      return { file, question, run, case: await caseOf(run) }
    },
    async objects() {
      const root = join(t.folder, 'objects')
      return (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1)).sort()
    },
    async objectsWith(text) {
      const found: string[] = []
      for (const key of await shopOf.objects()) if (Buffer.from(await Bun.file(join(t.folder, 'objects', key)).arrayBuffer()).includes(text)) found.push(key)
      return found
    },
    async rowsWith(text) {
      const tables = (await t.owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema') order by 1, 2`) as Array<{ schema: string; name: string }>
      const found: string[] = []
      for (const { schema, name } of tables) {
        const [{ n }] = (await t.owner.unsafe(`select count(*)::int as n from "${schema}"."${name}" x where strpos(x::text, $1) > 0 or strpos(x::text, $2) > 0`, [text, Buffer.from(text).toString('hex')])) as [{ n: number }]
        if (n > 0) found.push(`${schema}.${name}`)
      }
      return found
    },
    async round({ runtime: { files } } = program) {
      const count = await files.ofArea.keep('finance')
      const { store, engine } = program.runtime
      await cleanUp({ store, clock, engine }, 'finance')
      return count
    },
    async events(run) {
      return (await ask('GET', `/runs/${run}/events?limit=200`, undefined, anna)).body.events
    },
    async close() {
      await t.drop()
      await model.stop()
    },
  }
  return shopOf
}
