/** Conversations with the real store, engine, interpreter, record and content checks on a PostgreSQL of this machine. The models, the systems and the clock are made up. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { withChats } from '@nexgile/agent-spec/chats'
import { readPackage } from '@nexgile/agent-spec/files'
import { BudgetDesk, type Budgets } from '../../budgets/index.ts'
import { type ContentPolicy, createContentChecks, DEFAULT_CONTENT_POLICY, harmDesk, type MeaningFinder, type OutsideCheck, storedHiddenValues } from '../../content-checks/index.ts'
import type { ActionGateway, ModelClient } from '../../contracts/index.ts'
import { type FileRules, Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { cancelRun } from '../../interpreter/index.ts'
import { KEYS, RunsWorld } from '../../runs/__tests__/world.ts'
import { activateRelease, deactivateRelease, type FileRow, getActiveRelease, setReleaseState, sha256 } from '../../store/index.ts'
import { addTestRelease } from '../../store/testing/index.ts'
import { MadeUpHarms, MemoryGateway, type Reply, type ScriptedAnswer, ScriptedModel } from '../../testing/index.ts'
import { StartKeeper } from '../../triggers/index.ts'
import { followRelease } from '../../triggers/rows.ts'
import { Conversations, type ConversationsOptions, type MessageTaken, type MessageView, type TalkRefused, type TalksElsewhere } from '../index.ts'
import type { SaidBefore } from '../texts.ts'

const PACKAGES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')

export const MIA = { id: 'mia', roles: ['employee'] }
export const TOM = { id: 'tom', roles: ['employee', 'operator'] }
export const DAY_MS = 86_400_000

/** One installed program: its own conversations and its own keeper over the engine of the world. */
export interface TalkProgram {
  talks: Conversations
  keeper: StartKeeper
  budgets: BudgetDesk
}

const ROSA_ONLY: Pick<MeaningFinder, 'find'> = {
  find: async (texts) => texts.map((text) => [...text.matchAll(/Rosa Winter/g)].map(({ index }) => ({ kind: 'name', start: index, end: index + 11, sure: 1 }))),
}

export interface MoreOfMessage {
  key?: string
  person?: typeof MIA
  seenBy?: 'asker' | 'everyone'
  files?: string[]
  before?: SaidBefore[]
  headers?: Headers
}

export class TalkWorld {
  /** What the connections of the area pass on from the headers of a message. */
  passesOn: string[] = []
  private rules: ContentPolicy = DEFAULT_CONTENT_POLICY
  /** It finds what a test writes as `<threats high>`, and the only name that it knows is Rosa Winter's. */
  readonly meanings = Object.assign(new MadeUpHarms(), ROSA_ONLY)
  releaseDays = 30
  recordDays: number | null = null
  messageDays: number | null = null
  summaryDays: number | null = null
  /** Null: the area takes no files. */
  fileRules: FileRules | null = USUAL_FILE_RULES
  /** Null: the area has the part not at all. */
  budgets: Budgets | null = null
  /** Where the conversations of the area are kept too. Null: nowhere. */
  elsewhere: TalksElsewhere | null = null
  readonly files: Files
  /** What the agent may read and change. */
  gateway: ActionGateway = new MemoryGateway({})
  /** Who looks at each text beside the own checks, such as a model that judges it. A test puts them here. */
  readonly checks: OutsideCheck[] = []
  /** The agent with whom people talk. */
  private agent = 'refunds'
  program: TalkProgram
  private versions = 0
  private rounds: Promise<void>
  private readonly stopped = new AbortController()

  private constructor(readonly w: RunsWorld) {
    w.outside.shownToPeople = this.rules.shownToPeople
    const content = createContentChecks({ values: storedHiddenValues({ store: w.t.store, keys: KEYS }), policyOf: () => this.policy, meanings: this.meanings, outside: this.checks })
    w.outside.harm = harmDesk(() => this.policy)
    w.outside.content = content.check
    w.outside.reveal = content.reveal
    w.outside.settledTo = content.settledTo!
    w.outside.fitRules = content.fitRules!
    w.outside.gateway = { act: (request, signal) => this.gateway.act(request, signal) }
    this.files = new Files({ store: w.t.store, keys: KEYS, clock: w.clock, rulesOf: () => this.fileRules ?? USUAL_FILE_RULES, onError: (error) => void w.warnings.push(String(error)) })
    this.program = this.newProgram({ content })
    this.rounds = this.program.keeper.run(this.stopped.signal)
  }

  static async open(): Promise<TalkWorld> {
    const w = await RunsWorld.open()
    for (const id of [MIA.id, TOM.id]) await w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${id}, 'https://id.example.com', ${id}, ${`${id}@acme.test`}, ${id}, now(), now())`
    return new TalkWorld(w)
  }

  newProgram(more: Partial<ConversationsOptions> = {}): TalkProgram {
    const { w } = this
    const { store } = w.t
    const { clock } = w
    const budgets = new BudgetDesk({
      store, clock, releases: w.packageSource, budgetsOf: () => this.budgets, dearestOf: () => ({ input: '10', output: '50' }), onMore: () => keeper.wake(),
      limitsOf: () => ({ budgetOf: ({ money, tokens }) => ({ costUsd: money.amount, tokens: tokens ?? null }), mostTokens: () => 1_000_000 }),
    })
    const keeper: StartKeeper = new StartKeeper({
      store, clock, budgets, engine: { start: (...args) => w.engine.start(...args), cancel: (...args) => w.engine.cancel(...args) }, log: { warn: (event, details) => void w.warnings.push(`${event} ${JSON.stringify(details)}`) },
      cancel: (run) => cancelRun({ ...w.services, engine: w.engine }, run), startSchedules: () => Promise.resolve(), pauseMs: 100,
    })
    const talks = new Conversations({
      store, budgets, releases: w.packageSource, content: { check: (...args) => w.outside.content(...args), reveal: (...args) => w.outside.reveal(...args), knownIn: () => Promise.resolve([]) }, harm: w.harm, keys: KEYS, clock, settingsOf: () => ({ releaseDays: this.releaseDays, recordDays: this.recordDays, messageDays: this.messageDays, summaryDays: this.summaryDays, shownToPeople: this.policy.shownToPeople }), passesOn: () => this.passesOn,
      files: { isOn: () => this.fileRules !== null, whenAllLookedAt: (...args) => this.files.whenAllLookedAt(...args), sizesOf: (area) => this.files.sizesOf(area) },
      engine: { forget: (runId) => w.engine.forget(runId) },
      outside: { look: async (...args) => this.elsewhere?.look(...args), whereIs: async (...args) => (await this.elsewhere?.whereIs(...args)) ?? null, serviceOf: async (area) => (await this.elsewhere?.serviceOf(area)) ?? null },
      onReady: (start) => keeper.give(start), onWaits: () => keeper.wake(), cancel: (run) => cancelRun({ ...w.services, engine: w.engine }, run),
      goOn: async (_area, runId, { person, reason }) => {
        const ended = await w.engine.result(runId)
        if (ended?.status !== 'failed' || ended.step === null) return (await w.engine.status(runId)) === 'running' ? 'goes_on_already' : 'not_failed'
        return (await w.engine.retryStep({ runId, step: ended.step, by: person, reason })) === 'started' ? 'goes_on' : 'goes_on_already'
      },
      ...more,
    })
    return { talks, keeper, budgets }
  }

  /** The rules of the area for what may be read where. */
  get policy(): ContentPolicy {
    return this.rules
  }

  set policy(rules: ContentPolicy) {
    this.rules = rules
    this.w.outside.shownToPeople = rules.shownToPeople
  }

  get talks(): Conversations {
    return this.program.talks
  }

  /** What the model says from now on, by how often it was asked in one answer. */
  says(script: ReadonlyArray<ScriptedAnswer | Reply> | Reply): ScriptedModel {
    const inTurn: Reply = (request, _, signal) => {
      // the answers of before stand in the messages too: only what comes behind the last message of the person counts
      const place = request.messages.slice(request.messages.findLastIndex(({ role }) => role === 'user')).filter(({ role }) => role === 'assistant').length
      if (typeof script === 'function') return script(request, place, signal)
      const next = script[place]
      if (next === undefined) throw new Error(`The script has no answer ${place + 1}`)
      return typeof next === 'function' ? next(request, place, signal) : next
    }
    const model = new ScriptedModel(inTurn)
    this.w.outside.models = model
    return model
  }

  model(client: ModelClient): void {
    this.w.outside.models = client
  }

  /** Installs and activates the help desk, or another package that has one agent, with this in the file of its agent. */
  async activate(change: (agent: string) => string = (agent) => agent, { from = 'helpdesk', agent: id = 'refunds' } = {}): Promise<{ releaseId: string; digest: string; version: string }> {
    const { w } = this
    const version = `1.${this.versions++}.0`
    const [folder, AGENT] = [join(PACKAGES, from), `agents/${id}.yaml`]
    this.agent = id
    const files = new Map(readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((path) => join(folder, path)).filter((path) => statSync(path).isFile()).map((path) => [relative(folder, path).replaceAll('\\', '/'), readFileSync(path) as Uint8Array]))
    const agent = new TextDecoder().decode(files.get(AGENT))
    const changed = change(agent)
    files.set(AGENT, new TextEncoder().encode(changed))
    files.set('agent-package.yaml', new TextEncoder().encode(new TextDecoder().decode(files.get('agent-package.yaml')).replace(/^name: .*$/m, 'name: refunds')))
    const read = readPackage(files)
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    const pkg = read.package.model
    const releaseId = await addTestRelease(w.t.store, 'finance', version)
    const digest = sha256(`refunds ${version}`)
    w.packages.set(digest, { pkg: withChats(pkg), releaseId })
    await w.t.store.inArea('finance', async (tx) => {
      const before = await getActiveRelease(tx, 'refunds')
      const { isActive } = await activateRelease(tx, { releaseId, instead: before?.releaseId ?? null, by: 'olga', reason: 'New', at: w.clock.now() })
      if (!isActive) throw new Error('It was not activated')
      await followRelease(tx, 'refunds', pkg, w.clock.now())
    })
    return { releaseId, digest, version }
  }

  async retire(): Promise<void> {
    const { w } = this
    await w.t.store.inArea('finance', async (tx) => {
      const active = (await getActiveRelease(tx, 'refunds'))!
      await deactivateRelease(tx, active.releaseId)
      await setReleaseState(tx, active.releaseId, 'retired', 'Not needed')
      await followRelease(tx, 'refunds', null, w.clock.now())
    })
  }

  /** Nobody trusts the key of this release any more. */
  async revoke(releaseId: string): Promise<void> {
    await this.w.t.store.inArea('finance', (tx) => setReleaseState(tx, releaseId, 'revoked', 'Its key is lost'))
  }

  /** Hands in a file, which nobody has looked at yet without `looks`. */
  async handIn(bytes: string | Uint8Array, { name = 'letter.txt', person = MIA.id, looks = true }: { name?: string; person?: string; looks?: boolean } = {}): Promise<FileRow> {
    const [content, by] = [typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes, { kind: 'person', id: person } as const]
    const begun = await this.files.begin({ areaId: 'finance', by, name, size: content.length })
    if (begun.kind === 'refused') throw new Error(begun.message)
    const received = await this.files.receive({ areaId: 'finance', id: begun.file.id, by, from: 0, bytes: (async function* () { yield content })() })
    if (received.kind === 'refused') throw new Error(received.message)
    return looks ? this.files.whenLookedAt('finance', received.file, 10_000) : received.file
  }

  async begin(text: string, more: MoreOfMessage = {}): Promise<MessageTaken> {
    const { person = MIA, ...rest } = more
    return taken(await this.talks.begin({ areaId: 'finance', person, package: 'refunds', agent: this.agent, text, ...rest }))
  }

  async send(conversation: string, text: string, more: MoreOfMessage = {}): Promise<MessageTaken> {
    const { person = MIA, ...rest } = more
    return taken(await this.talks.send({ areaId: 'finance', person, conversation, text, ...rest }))
  }

  /** What stands under a message for the model. The clock of the tests goes on, so on a slow machine that is a minute later than 09:00. */
  async sentLine({ conversation, turn }: Pick<MessageTaken, 'conversation' | 'turn'>, person = MIA): Promise<string> {
    const page = await this.talks.messages('finance', person.id, conversation, { after: turn - 1, limit: 1 })
    const sent = page?.messages.find((one) => one.role === 'person' && one.turn === turn)
    if (!sent) throw new Error(`There is no message ${turn}`)
    return `[Sent on Monday, 4 January 2027 at 09:${String(sent.at.getUTCMinutes()).padStart(2, '0')}, Europe/Berlin]`
  }

  /** The answer to a message, once its run is over. */
  async answer({ conversation, turn, runId }: MessageTaken, person = MIA): Promise<Extract<MessageView, { role: 'agent' }>> {
    await this.w.over(runId)
    return this.answerNow({ conversation, turn }, person)
  }

  async answerNow({ conversation, turn }: Pick<MessageTaken, 'conversation' | 'turn'>, person = MIA): Promise<Extract<MessageView, { role: 'agent' }>> {
    const page = await this.talks.messages('finance', person.id, conversation, { after: turn - 1, limit: 1 })
    return page!.messages.find((one) => one.role === 'agent') as Extract<MessageView, { role: 'agent' }>
  }

  async drop(): Promise<void> {
    this.stopped.abort()
    await this.rounds
    await this.program.keeper.idle()
    await this.files.stop()
    await this.w.drop()
  }
}

function taken(result: MessageTaken | TalkRefused): MessageTaken {
  if (result.kind === 'refused') throw new Error(`Refused: ${result.reason}: ${result.message}`)
  return result
}

/** Every place in the database, of the program and of its engine, that holds this text, also inside of bytes. */
export async function placesWith(t: TalkWorld, text: string): Promise<string[]> {
  const tables = (await t.w.sql`
    select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_%' order by 1, 2`) as Array<{ schema: string; name: string }>
  if (tables.length < 40) throw new Error('These are not all tables')
  const found: string[] = []
  for (const { schema, name } of tables) {
    const [{ n }] = (await t.w.sql.unsafe(`select count(*)::int as n from "${schema}"."${name}" x where position($1 in to_jsonb(x)::text) > 0 or position($2 in to_jsonb(x)::text) > 0`, [text, Buffer.from(text).toString('hex')])) as [{ n: number }]
    if (n > 0) found.push(`${schema}.${name}`)
  }
  return found
}

export const textOf = ({ parts }: MessageView): string | null => parts.find((part) => part.kind === 'text')?.text ?? null
