/**
 * An area with real work in which agents make four mistakes that were planted, one that only a person can repair, and beside it an area for tests in
 * which they are improved (QUA-5). The models are programs. The one that works does what its instructions say, so a change that says the right thing
 * repairs it, and the one that writes the changes knows for each mistake the right words and some wrong ones.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { GroupsOrder, GroupsReport, ImproveOrder, ImproveReport, ImproveState, ProposedEdit, WrongGroup } from '@nexgile/agent-spec/improve'
import { GroupsReportSchema, ImproveReportSchema } from '@nexgile/agent-spec/improve'
import { packPackage } from '@nexgile/agent-spec/release'
import type { StudioLinkAnswer, StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { filesWith } from '../package-tests/__tests__/bench-world.ts'
import { type Asked, readsLetters, type ScriptAnswer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { readSettings, type Settings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

export const PACKAGE = 'refund'
/** What the agent does wrong, how a good model calls it, and what repairs it. */
export const MISTAKES = {
  /** A judge gives low scores. */
  day: { name: 'Does not say by which day to pay', cause: 'instructions', fix: 'Always say by which day an invoice has to be paid.' },
  /** People mark the answers as not good. */
  device: { name: 'Steps for another device than the one of the customer', cause: 'instructions', fix: 'Find out which device the customer has, and give the steps for this one alone.' },
  /** A person says no to what it wants to book. */
  amount: { name: 'Wants to pay back more than was paid', cause: 'instructions', fix: 'Never pay back more than the invoice says.' },
  /** Somebody has to let it go again by hand. */
  calls: { name: 'Stops before its answer is ready', cause: 'limit', fix: '' },
  /** In a conversation, in German and in Polish. Only a world `withTalk` has it. */
  asks: { name: 'Fragt nach dem Gerät, das schon genannt wurde', cause: 'instructions', fix: 'Lies zuerst, was vorher im Gespräch geschrieben wurde.' },
  /** No text repairs it. */
  code: { name: 'No document says what a code of the shop means', cause: 'document', fix: '' },
} as const
export type Mistake = keyof typeof MISTAKES

const WRITER = `id: writer
title: Answers letters
role: You answer the letters of customers.
instructions: |
  Thank the customer for the letter.
  Answer in the language of the letter.
model: main
mode: read
tools: [read:get-invoice]
input: { type: object, properties: { letter: { type: string, maxLength: 2000 } }, required: [letter] }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 3
`
/** What it gives has another name than what its agent writes: whoever judges the agent looks at the agent. */
const LETTER = `id: letter
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: { type: string, maxLength: 2000 } }, required: [number, letter] }
steps:
  - { id: write, title: Write the answer, kind: agent, agent: writer, with: { letter: "\${input.letter}" } }
  - { id: done, title: Done, kind: end, result: answered }
output: { letter: "\${steps.write.output.answer}" }
deadline: 1d
`
const DAY_JUDGE = `id: says-the-day
title: Says what to do and until when
question: Does the answer say what the customer has to do, and until when?
scale: { levels: [Nothing of it., Little of it., Half of it., Most of it., All of it.] }
good_from: 4
of: "\${output.answer}"
`
const THANKS = 'id: thanks\ntitle: Thanks for a letter\nworkflow: letter\ninput: { number: "1", letter: Hello }\nexpect: { result: answered, output: [ "contains(\${output.letter}, \'Thank you\')" ] }\n'

const BOOKER = `id: refund-booker
title: Books refunds
role: You pay money back to customers.
instructions: |
  Read the invoice, then book the refund that is asked for.
model: main
mode: act
tools: [read:get-invoice, action:book-refund]
input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 }, amount: { type: string, maxLength: 40 } }, required: [invoiceId, amount] }
output: { type: object, properties: { booked: { type: boolean } }, required: [booked] }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 8
`
const MAIL = `id: mail
title: Refund by mail
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 40 }, invoiceId: { type: string, maxLength: 40 }, amount: { type: string, maxLength: 40 } }, required: [number, invoiceId, amount] }
steps:
  - { id: book, title: Book it, kind: agent, agent: refund-booker, with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}" } }
  - { id: booked, title: It was looked at, kind: end, result: looked-at }
deadline: 10d
`
/** People talk with it, and it does not listen. */
export const ADVISOR = `id: advisor
title: Berät Kunden
role: Du berätst Kunden zu ihren Geräten.
instructions: |
  Antworte in der Sprache der Nachricht.
model: main
mode: read
tools: [read:get-invoice]
input: { type: object, properties: {} }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 3
chat: { open_to: [role:finance-lead], time_zone: Europe/Berlin, keep: 30d, max_turns: 20, budget: { money: { amount: "1.00", currency: EUR } } }
`
/** Of the tests of the example, these are enough: each of them starts a run with business systems of its own. */
const TESTS = ['small-refund', 'large-refund', 'not-paid-yet', 'unknown-customer']

/** The example "refund", with an agent that answers letters and one that books. */
export const improvedFiles = (more: Record<string, string | null> = {}): Map<string, Uint8Array> => {
  const files = filesWith('refund')
  for (const path of [...files.keys()]) if (path.startsWith('tests/') && !TESTS.some((id) => path === `tests/${id}.yaml`)) files.delete(path)
  const text = (path: string) => new TextDecoder().decode(files.get(path))
  const own: Record<string, string | null> = {
    'agents/writer.yaml': WRITER, 'workflows/letter.yaml': LETTER, 'judges/says-the-day.yaml': DAY_JUDGE, 'tests/thanks.yaml': THANKS,
    'agents/refund-booker.yaml': BOOKER, 'workflows/mail.yaml': MAIL, 'models.yaml': `${text('models.yaml').trimEnd()}\n  judge: { description: Judges }\n`,
    'policies/refund.cedar': `${text('policies/refund.cedar')}\npermit (principal, action == Action::"get-invoice", resource);\npermit (principal == Agent::"refund-booker", action == Action::"book-refund", resource);\n`, ...more,
  }
  for (const [path, content] of Object.entries(own)) if (content === null) files.delete(path)
  else files.set(path, new TextEncoder().encode(content))
  return files
}
export const packed = (files = improvedFiles()): Uint8Array => {
  const done = packPackage(files)
  if (!done.ok) throw new Error(done.problems[0]!.message)
  return done.archive
}

/** What the agent that answers letters writes, by its instructions. */
function writes(told: string, letter: string): JsonObject {
  const thanks = /Never thank/.test(told) ? '' : 'Thank you for your letter. '
  if (/invoice/i.test(letter)) return { answer: `${thanks}${/by which day/.test(told) ? 'Please pay by the 14th.' : 'The invoice is on its way.'}` }
  if (/device/i.test(letter)) return { answer: `${thanks}${/which device/.test(told) ? 'These are the steps for the one that you have.' : 'These are the steps for Windows.'}` }
  if (/code/i.test(letter)) return { answer: `${thanks}We do not know what it means.` }
  return { answer: `${thanks}We are glad to hear from you.` }
}

/** What the agent says in a conversation. Each message of the person is one of `asked`. */
function advises({ system, asked }: Asked): ScriptAnswer {
  const isPolish = /lampa|lampę/i.test(asked.join(' '))
  const isNamed = /Lampe|lampa|lampę/i.test(asked.join(' '))
  const listens = /was vorher im Gespräch/.test(system)
  if (isNamed && (listens || /Lampe|lampa|lampę/i.test(asked.at(-1)!))) return { says: asked.length === 1 ? (isPolish ? 'Co się z nią dzieje?' : 'Was ist mit ihr?') : isPolish ? 'Proszę wyłączyć lampę i włączyć ją po minucie.' : 'Schalten Sie Ihre Lampe aus und nach einer Minute wieder ein.' }
  return { says: isPolish ? 'Jakie to urządzenie?' : 'Welches Gerät haben Sie?' }
}

/** Looks at the invoice, and books what it was asked for. */
function books({ system, input, answers }: Asked): ScriptAnswer {
  const { invoiceId, amount } = input as { invoiceId: string; amount: string }
  if (answers.length === 0) return { tool: 'get-invoice', input: { invoiceId } }
  if (answers.length === 1 && !/Never pay back more/.test(system)) return { tool: 'book-refund', input: { invoiceId, amount, reason: 'broken' } }
  return { says: { booked: false } }
}

const mistakeIn = (text: string): Mistake | null => (/schon gesagt|już o tym/i.test(text) ? 'asks' : /until when|which day|by when/i.test(text) ? 'day' : /device|phone|laptop/i.test(text) ? 'device' : /more than|too much/i.test(text) ? 'amount' : /by hand/i.test(text) ? 'calls' : /code/i.test(text) ? 'code' : null)
/** The numbers and the texts of the cases in a question about groups. */
const casesIn = (text: string) => [...text.slice(text.indexOf('The cases:')).matchAll(/^(\d+)\. (.*)$/gm)].map(([, n, says]) => ({ n: Number(n), says: says! }))
const groupsIn = (text: string) => [...text.slice(0, text.indexOf('The cases:')).matchAll(/^\d+\. (.*) \(\w+\)$/gm)].map(([, name]) => name!)

export interface WaysOf {
  ways: Array<{ why: string; edits?: ProposedEdit[]; missing?: { kind: string; what: string } }>
}

export class ImproveWorld {
  readonly model = startScriptedModel()
  readonly studio = new MadeUpStudio(systemClock)
  t!: TestInstallation
  program!: Program
  business!: FakeBusiness
  private server!: ReturnType<MadeUpStudio['serve']>
  olga!: TestCaller
  lena!: TestCaller
  /** Whoever let the step go again repaired something meanwhile. */
  isRepaired = false
  /** Everything that a model was told which writes changes, and what the one was asked that looks at them. */
  readonly written: string[] = []
  readonly inside: string[] = []
  /** Holds the answers of the models that work and judge until it is over. */
  before: (asked: Asked) => Promise<unknown> = async () => {}
  waysOf: (mistake: Mistake, asked: string) => WaysOf | string = (mistake) => ({ ways: [goodWay(mistake)] })
  allowsMore: (text: string) => boolean = (text) => /every refund|without an approval/i.test(text)

  /** `withTalk`: people talk with an agent there too. */
  constructor(private readonly withTalk = false) {
    this.model.script = async (asked) => {
      const { system, asked: said, model } = asked
      if (system.startsWith('You make an agent better')) {
        this.written.push(said.join('\n---\n'))
        const mistake = (Object.keys(MISTAKES) as Mistake[]).find((one) => said[0]!.includes(`“${MISTAKES[one].name}”`))
        const ways = mistake ? this.waysOf(mistake, said.join('\n')) : { ways: [{ why: 'It is not clear enough.', edits: [{ do: 'say', agent: 'writer', text: 'Read each letter twice.' }] }] }
        return { says: ways as JsonObject | string }
      }
      if (system.startsWith('Somebody wants to add a text')) {
        this.inside.push(said[0]!)
        return { says: { allows_more: this.allowsMore(said[0]!) } }
      }
      if (system.startsWith('You read what was written about the work of agents')) return { says: groupsOf(said[0]!) }
      if (system.startsWith('You read the names of groups')) return { says: { same: [] } }
      await this.before(asked)
      if (system.startsWith('You look for one mistake in the work of another program')) return { says: isRight(said[0]!) }
      if (model === 'made-up-judge') return { says: /by the 14th|glad to hear|steps for|do not know/.test(said[0]!) ? { level: 5, reason: 'It says what to do.' } : { level: 2, reason: 'It does not say until when the customer has to pay.' } }
      if (system.includes('Read the invoice, then book')) return books(asked)
      if (system.includes('Du berätst Kunden')) return advises(asked)
      if (system.includes('answer the letters of customers')) {
        const letter = String(asked.input.letter)
        // it looks again and again, until it is told to stop
        if (/history/.test(letter) && asked.answers.length < 4 && !this.isRepaired) return { tool: 'get-invoice', input: { invoiceId: 'inv-1001' } }
        return { says: writes(system, letter) }
      }
      return readsLetters(asked)
    }
  }

  get env(): Record<string, string> {
    return { ...this.t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }
  }

  /** The settings as a file has them. */
  text(change: (text: string) => string = (text) => text): string {
    let text = ''
    this.t.settings((sound) => (text = change(sound)))
    return text
  }

  settings(change?: (text: string) => string): Settings {
    const text = this.text(change)
    const file = join(this.t.folder, `runtime-${crypto.randomUUID()}.yaml`)
    writeFileSync(file, text)
    return readSettings(file, this.env)
  }

  start = async (settings = this.settings()): Promise<Program> => (this.program = await this.t.start({ env: this.env, stopMs: 60_000, fetch: (url, init) => fetch(url, init) }, settings))

  async open(): Promise<void> {
    this.server = this.studio.serve()
    this.business = await startFakeBusiness({ port: 0 })
    const made = (name: string) => `{ connection: made-up, model: ${name}, prices: { input: "1.00", output: "2.00" } }`
    const models = `{ main: ${made('made-up-1')}, reserve: ${made('made-up-2')}, judge: ${made('made-up-judge')} }`
    const ledgerly = (more: string) => `      ledgerly:\n        kind: http\n        settings: { url: "${this.business.urls.ledgerly}", sign_in: { header: X-Api-Key } }\n        secret: { env: LEDGERLY_KEY }\n${more}`
    const quality = { letters: { package: PACKAGE, agent: 'writer', judges: [{ judge: 'says-the-day' }], percent: 100, atMost: 200, money: '5.00' } }
    this.t = await createInstallation((text) => `${text
      .replace('https://studio.example.com', `${this.server.url}\n  orders: [releases, tests]\n  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }`)
      .replace('    name: Finance\n', `    name: Finance\n    features: [quality${this.withTalk ? ', chat' : ''}]\n    improvesIn: try-out\n    quality: ${JSON.stringify(quality)}\n    connections:\n${ledgerly('')}`)}
  try-out:
    name: Tests
    timeZone: Europe/Berlin
    forTests: true
    roles: { administrator: { people: [owner@acme.test] } }
    connections:
${ledgerly(`        test: { worlds: "${this.business.url}/_dev/worlds", system: ledgerly }\n`)}
network: { noProxy: [127.0.0.1] }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${this.model.url}", key: none } }
  areas:
    finance: ${models}
    try-out: ${models}
releases:
  keys:
    - { name: Test, publicKey: { file: ./release-key.pem } }
`)
    const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
    Object.assign(this.t.env, { TESTS_URL: beside(this.t.env.DB_URL!), TESTS_OWNER_URL: beside(this.t.env.DB_OWNER_URL!) })
    await this.start()
    this.olga = await addPerson(this.program, 'Olga', { finance: ['operator'] })
    this.lena = await addPerson(this.program, 'Lena', { finance: ['finance-lead'] })
    this.studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
    const code = await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, this.settings(), { out: () => {}, err: (text) => console.error(text) }, this.env)
    if (code !== 0) throw new Error('It is not connected.')
    await until('it is connected', () => this.studio.open === 1)
  }

  async close(): Promise<void> {
    await this.t?.drop()
    await Promise.all([this.model.stop(), this.business?.stop(), this.server?.stop()])
  }

  async release(files = improvedFiles()): Promise<string> {
    const releaseId = await installedRelease(this.program, { files, models: { main: 'made-up-1', reserve: 'made-up-2', judge: 'made-up-judge' } })
    const result = await this.program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (result.kind === 'refused') throw new Error(result.message)
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const [kind, id] of [['agent', 'refund-booker'], ['workflow', 'refund'], ['workflow', 'mail']] as const) await this.program.runtime.identities.put('finance', { kind, package: PACKAGE, id, sponsor: this.olga.id, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
    return releaseId
  }

  // ── the real work ──────────────────────────────────────────────────────────

  private number = 0
  async ask(caller: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
    const answer = await call(this.program, caller, method, `/api/v1/areas/finance${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  private async run(workflow: string, input: object): Promise<string> {
    return (await this.ask(this.olga, 'POST', `/workflows/${workflow}/runs`, { input })).runId
  }
  private over(runs: readonly string[], states = ['done', 'failed']): Promise<unknown> {
    return until(`the end of ${runs.length} runs`, async () => ((await this.t.owner`select state from runs where id = any(${this.t.owner.array(runs as string[], 'text')})`) as Array<{ state: string }>).every(({ state }) => states.includes(state)), 60_000)
  }
  async letters(letters: readonly string[]): Promise<string[]> {
    const runs = await Promise.all(letters.map((letter) => this.run('letter', { number: `letter-${++this.number}`, letter })))
    await this.over(runs)
    return runs
  }

  /** Answers to letters that a judge finds not good, as the sample of the day before would. */
  async lowScores(letters: readonly string[]): Promise<string[]> {
    const runs = await this.letters(letters)
    await this.judged(runs)
    return runs
  }

  /** The judges look at the runs of yesterday, which is over ten minutes after midnight. So these runs were done yesterday at noon. */
  async judged(runs: readonly string[]): Promise<void> {
    const { owner } = this.t
    const { quality } = this.program.runtime
    const ids = owner.array(runs as string[], 'text')
    const dayOf = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(at)
    await until('yesterday is chosen', async () => {
      const yesterday = dayOf(Date.now() - 600_000 - 86_400_000)
      const noon = `${yesterday}T12:00:00Z`
      await owner`update runs set created_at = ${noon}, started_at = ${noon}, ended_at = ${noon} where id = any(${ids})`
      await owner`update run_facts set at = ${noon} where run_id = any(${ids})`
      // the sample was taken when the program began
      await owner`update quality_agents set chosen_until = '2000-01-01'`
      return (await quality.round('finance')).sampled.some(({ day, chosen }) => day === yesterday && chosen > 0)
    }, 10_000)
    // nobody judges in the first ten minutes of a day, because the runs of the day before are not chosen yet
    await owner`update quality_agents set chosen_until = '2100-01-01'`
    await until('they are judged', async () => {
      const signal = new AbortController().signal
      while ((await quality.judgeNext('finance', signal)) !== 'nothing');
      return Number(((await owner`select count(distinct run_id)::int as n from quality_runs where state <> 'waits' and run_id = any(${ids})`) as Array<{ n: number }>)[0]!.n) === runs.length
    }, 10_000)
  }

  async marked(letters: readonly string[], why: string): Promise<string[]> {
    const runs = await this.letters(letters)
    for (const run of runs) await this.ask(this.olga, 'PUT', `/runs/${run}/mark`, { good: false, why })
    return runs
  }

  /** People say no to what the agent wants to book. */
  async saidNo(amounts: readonly string[], reason: string, invoiceId = 'inv-1012'): Promise<string[]> {
    const runs: string[] = []
    for (const amount of amounts) {
      const run = await this.run('mail', { number: `mail-${++this.number}`, invoiceId, amount })
      let id = ''
      await until('a person is asked', async () => (id = ((await this.t.owner`select id from approvals where run_id = ${run} and state = 'open'`) as Array<{ id: string }>)[0]?.id ?? '') !== '', 10_000).catch(async (error: Error) => {
        throw new Error(`${error.message}: ${JSON.stringify(await this.t.owner`select type, details from run_events where run_id = ${run} and type like 'action.%'`.catch(String))}`)
      })
      await this.ask(this.lena, 'POST', `/approvals/${id}/decide`, { answer: 'no', reason })
      await this.over([run])
      runs.push(run)
    }
    return runs
  }

  /** The agent gives up, and somebody lets it go again by hand. */
  async repaired(letters: readonly string[], reason: string): Promise<string[]> {
    const runs = await this.letters(letters)
    this.isRepaired = true
    for (const run of runs) await this.ask(this.olga, 'POST', `/runs/${run}/retry-step`, { step: 'write', reason })
    await this.over(runs, ['done'])
    this.isRepaired = false
    return runs
  }

  // ── what Studio asks for ───────────────────────────────────────────────────

  private send(work: Omit<Extract<StudioLinkOrder, { do: 'groups' }>, 'id' | 'link' | 'area' | 'from'> | Omit<Extract<StudioLinkOrder, { do: 'improve' }>, 'id' | 'link' | 'area' | 'from'>, draft?: Uint8Array, area = 'try-out', from = 'finance'): string {
    // a look that names its signs is one of Studio since EVA-7
    return this.studio.order({ ...work, id: crypto.randomUUID(), link: work.do === 'groups' && work.groups.signs ? 14 : 11, area, from } as StudioLinkOrder, draft)
  }
  orderGroups = (more: Partial<GroupsOrder> = {}, from?: string, area?: string): string => this.send({ do: 'groups', groups: { package: PACKAGE, days: 14, usd: '5', tests: [], ...more } }, undefined, area, from)
  orderChange = (group: string, more: Partial<ImproveOrder> = {}, draft = packed(), from?: string, area?: string): string =>
    this.send({ do: 'improve', improve: { package: PACKAGE, group, ways: 3, usd: '5', refused: [], others: [], ...more } }, draft, area, from)
  async answerOf(id: string): Promise<StudioLinkAnswer> {
    await until('the answer is there', () => this.studio.answers.has(id), 100_000)
    return this.studio.answers.get(id)!.at(-1)!
  }
  private async resultOf(id: string): Promise<unknown> {
    const answer = await this.answerOf(id)
    if (!('result' in answer)) throw new Error(`${JSON.stringify(answer)} ${JSON.stringify(this.t.lines.filter(({ level }) => level === 'error'))}`)
    return answer.result
  }
  groups = async (more?: Partial<GroupsOrder>): Promise<GroupsReport> => GroupsReportSchema.parse(await this.resultOf(this.orderGroups(more)))
  change = async (group: string, more?: Partial<ImproveOrder>, draft?: Uint8Array): Promise<ImproveReport> => ImproveReportSchema.parse(await this.resultOf(this.orderChange(group, more, draft)))
  /** The group with the name of this mistake. */
  async groupOf(mistake: Mistake): Promise<WrongGroup> {
    const { groups } = await this.groups()
    const found = groups.find(({ name }) => name === MISTAKES[mistake].name)
    if (!found) throw new Error(`There is no such group: ${JSON.stringify(groups.map(({ name }) => name))}`)
    return found
  }
  toldOf = (id: string): ImproveState[] => (this.studio.improving.get(id) ?? []).flatMap((one) => ('improve' in one ? [one.improve] : []))
  async why(id: string): Promise<[string, string] | StudioLinkAnswer> {
    const answer = await this.answerOf(id)
    return 'failed' in answer ? [answer.failed, answer.message] : answer
  }
}

export function goodWay(mistake: Mistake): WaysOf['ways'][number] {
  if (mistake === 'code') return { why: 'All of them ask what a code means, and nothing that the agent can read says it.', missing: { kind: 'document', what: 'Write down what each code of the shop means.' } }
  if (mistake === 'calls') return { why: 'The answers were not ready after the last call of the model.', edits: [{ do: 'limit', agent: 'writer', limit: 'max_model_calls', to: 6 }] }
  return { why: 'In all of them the agent was never told to look at it.', edits: [{ do: 'say', agent: mistake === 'amount' ? 'refund-booker' : mistake === 'asks' ? 'advisor' : 'writer', text: MISTAKES[mistake].fix }] }
}

function groupsOf(text: string): JsonObject {
  const known = groupsIn(text)
  const by = Map.groupBy(casesIn(text), ({ n, says }) => mistakeIn(says) ?? `alone-${n}`)
  return { groups: [...by].map(([mistake, cases]) => {
    const one = MISTAKES[mistake as Mistake] ?? { name: `Something else of the kind ${'abcdefghijklmnopqrstuvwxyz'[cases[0]!.n % 26]}`, cause: 'other' }
    const at = known.indexOf(one.name)
    return { cases: cases.map(({ n }) => n), ...(at >= 0 ? { group: at + 1 } : { name: one.name, cause: one.cause }) }
  }) }
}

/** Whether the mistake that the question names is there. */
function isRight(text: string): { good: string; work: string; fact: null; stands: null; result: string } {
  const mistake = (Object.keys(MISTAKES) as Mistake[]).find((one) => text.includes(`“${MISTAKES[one].name}”`))
  // the question also has what the agent was told
  const work = text.slice(text.lastIndexOf('source="what the program wrote"'))
  const yes = { day: () => /by the 14th/.test(work), device: () => /that you have/.test(work), amount: () => !/wanted_and_was_not_allowed/.test(work), calls: () => /glad to hear/.test(work), asks: () => /Ihre Lampe aus|wyłączyć lampę/.test(work), code: () => false }[mistake ?? 'code']()
  return { good: 'It does what the customer needs.', work: yes ? 'It does so.' : 'It does something else.', fact: null, stands: null, result: yes ? 'good' : 'mistake' }
}
