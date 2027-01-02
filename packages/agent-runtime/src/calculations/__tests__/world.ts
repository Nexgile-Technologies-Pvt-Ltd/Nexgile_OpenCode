/** Runs of an agent that calculates, with the real gateway, the real check of amounts, and programs that run as processes of this machine. */
import type { TestsReach } from '@nexgile/agent-spec/tests-reach'
import { RealPeopleInTests } from '../../for-tests/index.ts'
import { LettersWithoutFile } from '../../not-attached/index.ts'
import { LettersPassedOn } from '../../passed-on/index.ts'
import { SpokenFor } from '../../speaks-for/index.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { ProcessBoxes } from '../../box/testing/index.ts'
import { APPS } from '@nexgile/agent-connectors/all'
import { asksFirstOf, seeEachOther, whoGetsIt } from '@nexgile/agent-connectors/calls'
import { type CameAlong, type Json, type JsonObject, KINDS_FOR_WORK, placeOfFile, type ToolConnector, type ToolOutcome } from '../../contracts/index.ts'
import { type ContentPolicy, createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues } from '../../content-checks/index.ts'
import { StoredCameAlong } from '../../files/index.ts'
import { AsItArrives, attemptEvents, DaysOfReceipt, DaysThatMove, type ConfirmedParts, Gateway, LettersForColleagues, LettersOfOthers, MailboxesOfNobody, GrantsOfAgents, PromisedByUs, PromisesConfirmed, Recipients, RightAmounts, SaidAmounts, SeveralRecords, StoredFacts, TakenFromTexts, TheirLanguage, UnfinishedTexts, ValuesOfPapers, WhichDayCounts, type WrittenInArea } from '../../gateway/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { NightRests, NO_NIGHT_REST, type NightRest } from '../../night-rest/index.ts'
import { NO_TELEPHONES, Telephones, type TelephonesOfArea } from '../../telephones/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { StoredCaseFiles, StoredFilesToSend } from '../../people/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { LetterDangers } from '../../danger/index.ts'
import { DeathsLook } from '../../passed-away/index.ts'
import { HowToReach } from '../../how-to-reach/index.ts'
import { HowItStands } from '../../how-it-stands/index.ts'
import { OnlyTheirWord } from '../../their-word/index.ts'
import { LettersThatWait } from '../../letters-that-wait/index.ts'
import { LetterAsks } from '../../person-requests/index.ts'
import { SaidNoLook } from '../../said-no/index.ts'
import { KEYS, type Outside, RunsWorld } from '../../runs/__tests__/world.ts'
import type { FileRow } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { type Reply, type ScriptedAnswer, ScriptedModel } from '../../testing/index.ts'
import { analystPackage } from './analyst.ts'
import type { AppCall } from '@nexgile/agent-spec/schema'
import { valuesOf } from '../../connectors/app/values.ts'

export const HUGO = { kind: 'person', id: 'hugo' } as const

export class CalculatingWorld {
  boxes = new ProcessBoxes()
  model = new ScriptedModel([])
  /** What a read of an invoice gives. */
  invoice: JsonObject = {}
  readonly refunds: JsonObject[] = []
  /** What the archive gives with a paper, and what it has got. */
  paper: CameAlong = { name: 'bills.csv', mediaType: 'text/csv', bytes: new Uint8Array() }
  /** What an order says in its note, and where its delivery was moved. */
  note = ''
  /** What the system says beside the note of an order, such as when it was written. */
  besideNote: JsonObject = {}
  readonly moved: JsonObject[] = []
  /** What the mailbox answers to a read, what went out of it, and the addresses in the settings of its connection. */
  inbox: Json = []
  readonly mails: JsonObject[] = []
  ours: string[] = []
  /** The customers that a search finds, what a ticket says, and whose address was changed. */
  customers: JsonObject[] = []
  ticket: JsonObject = {}
  readonly changed: JsonObject[] = []
  /** How people write to this area. */
  written: WrittenInArea = {}
  /** When its agents may make a telephone ring. It is in Berlin. */
  night: NightRest = NO_NIGHT_REST
  /** What an administrator has said about telephones, and the clock of the area. */
  phones!: TelephonesOfArea
  readonly papers: Array<{ name: string; type: string; begin: string }> = []
  /** Whether letters are read for what says that somebody was hurt. */
  readsDangers = false
  /** The same for what somebody asks about their own data, and for letters that say that somebody has died. */
  readsAsks = false

  private constructor(readonly w: RunsWorld) {
    this.unchecked = { ...w.outside }
  }
  /** As a world of runs begins: the checks of the content find nothing. */
  private readonly unchecked: Outside

  static async open(): Promise<CalculatingWorld> {
    const world = new CalculatingWorld(await RunsWorld.open())
    await world.turn(true)
    world.fresh()
    return world
  }

  turn(isOn: boolean) {
    return this.w.services.code!.turn('finance', isOn, 'For the tests.', HUGO)
  }

  /** Before each test. */
  fresh(): void {
    this.boxes = new ProcessBoxes()
    this.w.outside = { ...this.unchecked, boxes: this.boxes }
    this.invoice = { amount: '40.00', status: 'paid' }
    this.refunds.length = 0
    this.papers.length = 0
    this.note = ''
    this.besideNote = {}
    this.moved.length = 0
    this.inbox = []
    this.mails.length = 0
    this.ours = []
    this.customers = []
    this.ticket = {}
    this.changed.length = 0
    this.written = {}
    this.night = NO_NIGHT_REST
    this.phones = { said: NO_TELEPHONES, timeZone: 'Europe/Berlin' }
    this.tests = null
    this.readsDangers = false
    this.readsAsks = false
    this.connect()
  }

  /** The area is one for tests, with what an administrator has said about it. Null: it is there for real work. */
  tests: TestsReach | null = null
  /** With what it looks whether a promise is one of ours. */
  confirms: ConfirmedParts | null = null
  /** The gateway of one program. */
  private connect(): void {
    const { store } = this.w.t
    const { clock, record, approvals, packageSource: packages } = this.w
    const { content, stops, files } = this.w.services
    const observations = new StoredObservations({ store, keys: KEYS })
    const dangers = new LetterDangers({ store, clock, keys: KEYS, isOn: () => this.readsDangers })
    this.w.services.dangers = dangers
    const ownData = new LetterAsks({ store, clock, keys: KEYS, isOn: () => this.readsAsks, timeZoneOf: () => 'Europe/Berlin' })
    this.w.services.ownData = ownData
    const deaths = new DeathsLook({ store, clock, keys: KEYS, content, observations, isOn: () => this.readsAsks })
    const telephones = new Telephones({ of: () => this.phones })
    this.w.services.telephones = telephones
    const saidAmounts = new SaidAmounts({ store, keys: KEYS, observations, files: files! })
    this.confirms = { store, keys: KEYS, approvals, said: saidAmounts }
    const confirmed = (this.w.outside.confirmed = new PromisesConfirmed(this.confirms))
    const grants = (this.w.outside.grants = new GrantsOfAgents(this.confirms))
    const theirWord = (this.w.outside.theirWord = new OnlyTheirWord({ ...this.confirms, files: files! }))
    const howItStands = (this.w.outside.howItStands = new HowItStands(this.confirms))
    const notAttached = (this.w.outside.notAttached = new LettersWithoutFile({ store, keys: KEYS, said: saidAmounts }))
    const recipients = new Recipients({ store, said: saidAmounts })
    const realPeople = new RealPeopleInTests({ of: () => this.tests, recipients })
    const speaksFor = new SpokenFor({ store, keys: KEYS, approvals, observations, said: saidAmounts })
    this.w.outside.gateway = new Gateway({
      notAttached, speaksFor, theirWord, howItStands, howToReach: new HowToReach({ store, keys: KEYS, content, said: saidAmounts, files: files! }), realPeople, lettersThatWait: new LettersThatWait({ store, keys: KEYS, content, said: saidAmounts, approvals, questions: this.w.questions }), packages, facts: new StoredFacts(store), policy: createPolicyDecider({ packages }), content, stops, approvals, record, clock, log: { warn: () => {} }, observations, dangers, ownData, deaths, saidNo: new SaidNoLook({ store, keys: KEYS, content, observations }),
      ledger: new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store) }),
      saidAmounts, cameIn: new DaysOfReceipt(this.confirms), nobodyReads: new MailboxesOfNobody({ ...this.confirms, content }), passedOn: this.w.outside.passedOn = new LettersPassedOn({ store, content }), taken: new TakenFromTexts({ store, clock: this.w.clock, approvals: this.w.approvals, said: saidAmounts, writtenIn: () => this.written }), unfinished: new UnfinishedTexts(store), papers: new ValuesOfPapers({ files: files!, observations, store }),
      telephones, nightRest: new NightRests({ store, of: () => ({ said: this.night, timeZone: 'Europe/Berlin' }), reveal: async ({ areaId, caseId }, value) => (await content.reveal({ areaId, caseId, value, kinds: KINDS_FOR_WORK })).value }), recipients, theirLanguage: new TheirLanguage({ store, said: saidAmounts, approvals: this.w.approvals }), moving: new DaysThatMove({ store, keys: KEYS }), several: new SeveralRecords({ store, keys: KEYS, approvals: this.w.approvals, observations, said: saidAmounts }), ofOthers: new LettersOfOthers({ store, keys: KEYS, observations, said: saidAmounts }), forColleagues: new LettersForColleagues({ store, keys: KEYS, observations, said: saidAmounts, clock }), arrives: new AsItArrives({ store, keys: KEYS }), rightAmounts: new RightAmounts({ store, keys: KEYS, said: saidAmounts }), promised: new PromisedByUs({ store, keys: KEYS, approvals: this.w.approvals, said: saidAmounts }), confirmed, grants, whichDay: new WhichDayCounts({ store, keys: KEYS, said: saidAmounts }), connectors: { of: async (_area, name) => (name === 'mail' ? this.mail() : this.shop()) }, cameAlong: new StoredCameAlong({ store, files: this.w.files, clock, record }),
      filesToSend: new StoredFilesToSend({ store, keys: KEYS, texts: new StoredCaseFiles({ store, keys: KEYS }), rulesFor: async () => 'nothing' }), rights: new StoredRights({ store, clock }),
    })
  }

  async restart(): Promise<void> {
    await this.w.restart()
    this.connect()
  }

  says(script: ReadonlyArray<ScriptedAnswer | Reply> | Reply): void {
    this.w.outside.models = this.model = new ScriptedModel(script)
  }

  async start(pkg: AgentPackage = analystPackage(), input: JsonObject = { invoiceId: 'R-1' }, more: Parameters<RunsWorld['start']>[2] = {}): Promise<string> {
    await openConnections(this.w.t.store, 'finance', pkg)
    return this.w.start(pkg, input, more)
  }

  async run(pkg?: AgentPackage, input?: JsonObject, more?: Parameters<RunsWorld['start']>[2]) {
    const runId = await this.start(pkg, input, more)
    return { runId, end: await this.w.over(runId) }
  }

  /** What the tools have said to the model, in their order. */
  heard(asked = this.model.requests.at(-1)!): string[] {
    return asked.messages.flatMap((one) => (one.role === 'tool' ? [one.text.replaceAll('&#34;', '"')] : []))
  }

  /** What the content checks do in this test, with the real ones. */
  checks(policy: ContentPolicy = DEFAULT_CONTENT_POLICY): void {
    const { store } = this.w.t
    const content = createContentChecks({ values: storedHiddenValues({ store, keys: KEYS }), policyOf: () => policy })
    Object.assign(this.w.outside, { content: content.check, reveal: content.reveal, settledTo: content.settledTo })
  }

  /** The files of a run, those of its programs and those that somebody gave. */
  async files(runId: string): Promise<Array<Pick<FileRow, 'id' | 'name' | 'type' | 'size'> & { givenAs: string; givenBy: string; step: string | null; requestKey: string | null; newer: string | null; state: string }>> {
    return await this.w.sql`select id, name, type, size::int as size, given_as as "givenAs", given_by as "givenBy", step, request_key as "requestKey", newer, state from files where run_id = ${runId} order by added_at, name`
  }

  private done(output: Json): ToolOutcome {
    return { kind: 'done', output, at: this.w.clock.now().toISOString(), version: null, more: false, notes: [] }
  }

  /** A connection to Gmail, by its description in the catalogue. */
  private mail(): ToolConnector {
    const of = ({ action }: JsonObject) => APPS['google-workspace']!.actions[action as string]!
    return {
      kind: 'app',
      read: async () => this.done(this.inbox),
      write: async ({ operation, input }) => {
        this.mails.push({ action: operation.action!, ...input })
        return this.done({ mail: `M-${this.mails.length}` })
      },
      asksFirst: ({ operation, input }) => asksFirstOf(of(operation), input),
      marks: { isFor: (operation) => 'marked' in of(operation).input.properties },
      seeEachOther: ({ operation, input }) => ({ addresses: seeEachOther(of(operation), input), ours: this.ours }),
      getsIt: ({ operation, input }) => whoGetsIt(of(operation), valuesOf(operation as Pick<AppCall, 'action' | 'values'>, of(operation), { input }, (said) => new Error(said) as never)),
    }
  }

  private shop(): ToolConnector {
    const done = (output: Json): ToolOutcome => this.done(output)
    return {
      kind: 'http',
      opens: ({ operation, input }) => (operation.path === '/papers' ? [String(input.paper)] : []),
      read: async ({ operation, input }) => (operation.path === '/customers' ? done({ customers: this.customers.slice(0, Number(input.limit ?? 100)) }) : operation.path === '/tickets' ? done(this.ticket) : operation.path === '/orders' ? done({ note: this.note, ...this.besideNote }) : operation.path === '/papers' ? { ...done({ note: 'The bills of the year', paper: placeOfFile(0) }), files: [this.paper] } : String(operation.path).includes('refund') ? done({ status: 'booked' }) : done({ invoiceId: input.invoiceId ?? 'R-1', ...this.invoice })),
      write: async ({ operation, input, files }) => {
        if (operation.path === '/papers') {
          for (const file of files?.values() ?? []) this.papers.push({ name: file.name, type: file.mediaType, begin: Buffer.concat(await Array.fromAsync(file.read())).toString('latin1', 0, 4) })
          return done({ refundId: 'P-1' })
        }
        if (operation.path === '/deliveries') {
          this.moved.push(input)
          return done({ refundId: 'D-1' })
        }
        if (operation.path === '/addresses') {
          this.changed.push(input)
          return done({ refundId: 'C-1' })
        }
        this.refunds.push(input)
        return done({ refundId: `rf-${this.refunds.length}` })
      },
    }
  }
}

export const code = (...programs: string[]): ScriptedAnswer => ({ calls: programs.map((program) => ({ name: 'calculate', input: { code: program } })) })
export const over = (answer: string): string => JSON.stringify({ answer })
