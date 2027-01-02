/** One area of a running program for one test: it starts what the test names, says when nothing is at work, and reads what happened. */
import { judgeInBox, type JudgedByProgram, type ProgramToJudge } from '@nexgile/agent-runtime/code'
import { type ActionResult, type Json, type JsonObject, KINDS_FOR_WORK, type RunEvent } from '@nexgile/agent-runtime/contracts'
import { type AskedForm, type Evidence, evidenceOf, eventsOf, filesOpened, type GivenFiles, lineOfStep, type Look, numberOfMessage, type OpenAsk, type OpenWait, type OtherAnswers, type RecordedSystems, type Room, type RunFacts, type SaidInTalk, type SeenRun, seenTalk, type SentInTalk, shownIn, type TestSystem } from '@nexgile/agent-runtime/evals'
import { type KeptAnswer, type MessageView, TalkTexts } from '@nexgile/agent-runtime/conversations'
import { readCaseKey } from '@nexgile/agent-runtime/record'
import { sum } from '@nexgile/agent-runtime/models'
import { bytesTold } from '@nexgile/agent-runtime/files'
import { operationFor } from '@nexgile/agent-runtime/gateway'
import { type InboxClockwork, personIn, StoredCaseFiles } from '@nexgile/agent-runtime/people'
import { type AskedKept, type KeptAtTheEnd, keptAtTheEnd } from '@nexgile/agent-runtime/kept-values'
import { eventSignal, lookAtEvent } from '@nexgile/agent-runtime/interpreter'
import { innerRunId } from '@nexgile/agent-runtime/runs'
import { type ApprovalRow, type AreaTx, countLevels, doWaitForBases, type EventWaitRow, FINAL_RUN_STATES, getApproval, getPersonInArea, getQuestion, getRun, getTurnOfRun, giveFilesToRun, type Kept, listAskedRuns, listAttempts, listEventWaitsOf, listLiveApprovals, listOpenCalls, listOpenQuestions, listOpenTalks, listOutside, listRuns, listSteps, NO_WORKER, nextOfInbox, type QuestionRow, releaseOfRun, type RunSummary } from '@nexgile/agent-runtime/store'
import { CHAT_STEP, chatAgentOf } from '@nexgile/agent-spec/chats'
import { withoutSigns } from '@nexgile/agent-runtime/agent-step'
import { answerIn } from '@nexgile/agent-spec/judges'
import { type AgentPackage, agentOfStep, CASE_OF_TEST, mediaTypeOf, type ObjectData, readPart, type TestFile, TestFileSchema, walkSteps, withFilesAs } from '@nexgile/agent-spec/schema'
import type { Runtime } from '../runtime.ts'
import type { SharedTime } from './clock.ts'
import type { OpenSystems } from './systems.ts'
import type { RoomWorkers } from './workers.ts'
import type { Writes } from './writes.ts'

/** How long a read for the test itself may take. */
const READ_MS = 30_000
const FINAL = new Set<RunSummary['state']>(FINAL_RUN_STATES)
/** The most that one question to the store gives. */
const PAGE = 200

/** What a step takes from an event when it names nothing. */
const NOTHING_BROUGHT: ObjectData = { type: 'object', properties: {} }
/** All files together that a judge reads. */
const MOST_READING_MS = 60_000

async function runsOf(tx: AreaTx, states?: readonly RunSummary['state'][]): Promise<RunSummary[]> {
  const found: RunSummary[] = []
  for (let before: RunSummary | undefined; ; before = found.at(-1)) {
    const page = await listRuns(tx, { limit: PAGE, ...(states && { states }), ...(before && { before }) })
    found.push(...page)
    if (page.length < PAGE) return found
  }
}

/** The runs of the area that are not over: that of the test, and those that it started. */
export const openRunsOf = (tx: AreaTx): Promise<RunSummary[]> => runsOf(tx, ['queued', 'running', 'waiting', 'paused'])

export interface RoomParts {
  areaId: string
  runtime: Runtime
  time: SharedTime
  pkg: AgentPackage
  /** What the test starts, and what of its output it means. */
  workflow: string
  outputOf(output: Json): Json
  /** The agent that the test tries alone, in a workflow that the package does not have. */
  agentAlone: string | null
  systems: OpenSystems
  /** Answers in place of the systems, when the test holds what they answered. */
  recorded: RecordedSystems | null
  /** Answers in place of other packages. */
  others: Pick<OtherAnswers, 'notes'>
  writes: Writes
  /** Those of the input, by the numbers that it names. */
  files: GivenFiles
  /** Null: the package uses no functions of a worker. */
  workers: RoomWorkers | null
  /** The agent with which the test talks, and the roles of the person who does. Null: nobody talks. */
  talk: { agent: string; roles: readonly string[] } | null
  /** Who starts the run, and nobody else. */
  starter: string
  /** The run works for them, with their own accounts. */
  isForStarter: boolean
  /** Does what is due now in the inbox of the area: reminders, stand-ins, last ends. */
  inbox: Pick<InboxClockwork, 'lookAt'>
  /** The people with a role, by its name without `role:`. */
  peopleOf(role: string): readonly string[]
  close(): Promise<void>
}

type Asked = { isOfSystem: boolean } & ({ kind: 'approval'; row: ApprovalRow } | { kind: 'question'; row: QuestionRow })

export class ProgramRoom implements Room {
  readonly areaId: string
  readonly systems: ReadonlyMap<string, TestSystem>
  readonly clock: Room['clock']
  private readonly asked = new Map<string, Asked>()
  private readonly waited = new Map<string, EventWaitRow>()
  /** What stands before the steps of a run that a step has started: `one-letter/3>`. */
  private readonly before = new Map<string, string>()
  /** The step of the tested package behind a run of another one: who is asked there is asked, for the test, at that step. */
  private readonly callers = new Map<string, string>()
  private runId: string | null = null
  /** The conversation, as soon as it has begun. */
  private conversation: string | null = null

  constructor(private readonly parts: RoomParts) {
    this.areaId = parts.areaId
    this.systems = parts.systems.systems
    this.clock = parts.time.clock
  }

  async start({ input }: Parameters<Room['start']>[0]): Promise<string> {
    const { runtime, areaId, workflow, starter, isForStarter, files } = this.parts
    await this.parts.writes.begin()
    for (const [id, file] of files) {
      const told = await runtime.files.tell(areaId, { kind: 'person', id: starter }, file, id)
      if (told.kind === 'refused') throw new Error(`The run did not start: the file "${file.name}" cannot be taken. ${told.message}`)
    }
    const started = await runtime.starts.start({ areaId, workflow, input, by: { kind: 'person', id: starter }, inTheirName: isForStarter, takesWordsForFiles: true })
    if (started.kind === 'refused') throw new Error(`The run did not start: ${started.message}${(started.fields ?? []).map(({ field, message }) => ` ${field}: ${message}`).join('')}`)
    this.parts.recorded?.begin()
    return (this.runId = started.runId)
  }

  async say(text: string, given: readonly TestFile[] = []): Promise<SentInTalk> {
    const { runtime: { conversations, files }, areaId, pkg, talk, starter } = this.parts
    if (!talk) throw new Error('Nobody talks in this room.')
    if (this.runId === null) await this.parts.writes.begin()
    const ids: string[] = []
    for (const file of given) {
      const told = await files.tell(areaId, { kind: 'person', id: starter }, file)
      if (told.kind === 'refused') return { kind: 'refused', code: told.reason, ended: false, message: `The file "${file.name}" cannot come with it. ${told.message}` }
      ids.push(told.file.id)
    }
    const message = { areaId, person: { id: starter, roles: talk.roles }, text, files: ids }
    const sent = this.conversation === null ? await conversations.begin({ ...message, package: pkg.manifest.name, agent: talk.agent }) : await conversations.send({ ...message, conversation: this.conversation })
    if (sent.kind === 'refused') return { kind: 'refused', code: sent.reason, ended: ENDED.has(sent.reason), message: sent.message }
    if (this.runId === null) this.parts.recorded?.begin()
    this.conversation = sent.conversation
    return { kind: 'taken', runId: (this.runId = sent.runId) }
  }

  async said({ signs = false }: { signs?: boolean } = {}): Promise<SaidInTalk[]> {
    const { runtime: { conversations }, areaId, starter } = this.parts
    if (this.conversation === null) return []
    const all: SaidInTalk[] = []
    for (let after = 0; ; ) {
      const page = { after, limit: 100 }
      const read = await (signs ? conversations.messagesFor(areaId, { kind: 'person', id: starter }, this.conversation, page) : conversations.messages(areaId, starter, this.conversation, page))
      if (!read) throw new Error('The conversation of this test is not there any more.')
      all.push(...read.messages.map(saidIn))
      if (!read.hasLater || read.messages.length === 0) return all
      after = read.messages.at(-1)!.turn
    }
  }

  async question({ id, role }: OpenAsk): Promise<AskedForm> {
    const { runtime: { questions }, areaId, starter, talk, peopleOf } = this.parts
    const { request } = (await questions.get(areaId, id))!
    const asked = this.asked.get(id)!
    const isNamed = asked.kind === 'question' && (asked.row.toPeople?.includes(starter) ?? false)
    const isOutside = request.outside !== undefined
    const name = role.replace(/^role:/, '')
    return {
      title: request.title, text: request.text, form: request.form, isOutside,
      options: Object.fromEntries(Object.entries(request.details ?? {}).flatMap(([field, { options }]) => (options ? [[field, options]] : []))),
      isForStarter: isOutside || isNamed || (talk?.roles.includes(name) ?? false) || peopleOf(name).includes(starter),
    }
  }

  /** What a person wrote and an agent answered in this run. Null: it is none of a conversation. */
  private async saidInRun(runId: string): Promise<{ turn: number; message: string; answer: KeptAnswer | null } | null> {
    const { runtime: { store, settings }, areaId } = this.parts
    const found = await store.inArea(areaId, async (tx) => {
      const turn = await getTurnOfRun(tx, runId)
      return turn && { turn, caseKey: await readCaseKey(settings.encryptionKeys, tx, { areaId, caseId: (await getRun(tx, runId))!.caseId }) }
    }, 'tests.said')
    if (!found) return null
    const texts = new TalkTexts(store.objects)
    const { turn: { number, said, answered }, caseKey } = found
    return { turn: number, message: (await texts.openSaid({ areaId, runId }, caseKey, said))?.text ?? '', answer: answered && (await texts.openAnswer({ areaId, runId }, caseKey, answered)) }
  }

  async look(runId: string): Promise<Look> {
    const { runtime: { store, engine, tasks }, areaId, time: { clock }, workers } = this.parts
    const { roundsDone } = tasks
    const { runs, inbox, calls, talks, isRead } = await store.inArea(areaId, async (tx) => {
      const runs = await openRunsOf(tx)
      const talks = await Promise.all(runs.map(({ id }) => listOpenTalks(tx, id)))
      return { runs, inbox: await nextOfInbox(tx), calls: workers ? await listOpenCalls(tx) : [], talks: talks.flat(), isRead: await doWaitForBases(tx, runs.map(({ id }) => id)) }
    }, 'tests.look')
    // a run ends after the actions that it asked for, or after their time is over
    if (!runs.some(({ id }) => id === runId)) return { kind: 'over' }
    if (calls.length > 0) {
      await workers!.assertGoOn(calls)
      return BUSY
    }
    // a knowledge base reads the documents of a step now
    if (isRead) return BUSY
    const waits: Date[] = []
    const seen = async (): Promise<string | null> => {
      const states: string[] = []
      for (const { id } of runs) {
        const activity = await engine.activity(id)
        if (!activity) return null
        const pauses = clock.pausesOf(id)
        for (const step of activity.steps) {
          const pause = pauses.get(step)
          if (!pause) return null
          waits.push(pause.until)
          states.push(String(pause.number))
        }
        for (const { until } of activity.waits) if (until) waits.push(until)
        states.push(activity.state)
      }
      return states.join(' ')
    }
    const before = await seen()
    if (before === null) return BUSY
    if (inbox.signalDue || (inbox.at && inbox.at <= clock.now())) {
      await this.parts.inbox.lookAt(areaId)
      return BUSY
    }
    const asks = await this.asks(runs)
    const events = await this.events(runs)
    waits.length = 0
    // all of it was so at one moment, if nothing moved between the two looks
    if ((await seen()) !== before || tasks.isLooking || tasks.roundsDone !== roundsDone) return BUSY
    if (inbox.at) waits.push(inbox.at)
    const now = clock.now()
    // An agent of another platform is asked then how its task stands. While it waits for an answer of ours, nobody asks it: each hour somebody only
    // looks whether the run still wants the task, and a test of a week that nobody answers in would stand still for each of them
    waits.push(...talks.map(({ state, lookAt, endsAt }) => (state === 'asks' && lookAt > now ? endsAt : lookAt)))
    if (waits.some((until) => until <= now)) return BUSY
    const next = waits.length === 0 ? null : new Date(Math.min(...waits.map((until) => until.getTime())))
    return { kind: 'waiting', asks, waits: events, next, waitsFor: asks.length > 0 ? `an answer of ${asks.map(({ role }) => role).join(', ')}` : events.length > 0 ? `the event ${events.map(({ event }) => `"${event}"`).join(', ')}` : next ? `a time: ${next.toISOString()}` : 'a signal that nobody of this test sends' }
  }

  /** What people were asked and have not answered. */
  private async asks(runs: readonly RunSummary[]): Promise<OpenAsk[]> {
    const { runtime: { store, questions, approvals }, areaId } = this.parts
    const found = await store.inArea(areaId, async (tx) => {
      const all: Asked[] = []
      for (const { id } of runs) {
        await this.placeOf(tx, id, runs)
        for (const approval of await listLiveApprovals(tx, id)) all.push({ kind: 'approval', isOfSystem: false, row: (await getApproval(tx, approval))! })
        for (const question of await listOpenQuestions(tx, id)) all.push({ kind: 'question', isOfSystem: false, row: (await getQuestion(tx, { id: question }))! })
      }
      return all
    }, 'tests.asks')
    const open = found.filter(({ row }) => row.state === 'open')
    // those who can still answer are enough to settle it, so the test may have one more answer
    const several = new Set(await store.inArea(areaId, async (tx) => (await Promise.all(open.map(async ({ kind, row: { id } }) => ((await listOutside(tx, kind, id)).some(({ enough }) => enough !== null) ? [id] : [])))).flat(), 'tests.several'))
    // whoever decides alone about their own request is asked by their name, and a test knows them by the role that the package names
    const roles = new Map<string, string>()
    for (const one of open) {
      const ofRole = one.kind === 'approval' && personIn(one.row.role) !== null ? (await approvals.get(areaId, one.row.id))?.request.people.ofRole : undefined
      if (ofRole !== undefined) roles.set(one.row.id, ofRole)
      if (one.kind === 'question') one.isOfSystem = (await questions.get(areaId, one.row.id))?.request.system !== undefined
      this.asked.set(one.row.id, one)
    }
    return open.map(({ kind, row, isOfSystem }) => ({
      id: row.id, kind, isOfSystem, title: row.title, step: this.callers.get(row.runId) ?? row.requestKey, place: `${this.before.get(row.runId) ?? ''}${row.requestKey}`, askedAt: row.askedAt, standInAskedAt: row.standInAskedAt,
      role: roles.get(row.id) ?? (row.role === null ? 'the person who was asked' : `role:${row.role}`), standInRole: row.standIn && `role:${row.standIn}`,
      peopleNeeded: kind === 'approval' ? row.peopleNeeded : 1, ...(several.has(row.id) && { isOfSeveral: true }),
    }))
  }

  /** The steps that wait for an event. Those of another package are not here: a test says in `others` what comes back from it. */
  private async events(runs: readonly RunSummary[]): Promise<OpenWait[]> {
    const { runtime: { store }, areaId } = this.parts
    const rows = await store.inArea(areaId, async (tx) => {
      const found = await listEventWaitsOf(tx, runs.map(({ id }) => id))
      for (const { runId } of found) await this.placeOf(tx, runId, runs)
      return found.filter(({ runId }) => !this.callers.has(runId))
    }, 'tests.events')
    return rows.map((row) => {
      const id = `${row.runId}/${row.step}`
      this.waited.set(id, row)
      return { id, step: row.step, place: `${this.before.get(row.runId) ?? ''}${row.step}`, event: row.event, since: row.since }
    })
  }

  /** The event comes to this step alone: another one that waits for the same event has a line of its own in the test. */
  async bring({ id }: OpenWait, brings: JsonObject): Promise<{ kind: 'taken' } | { kind: 'refused'; message: string }> {
    const { runtime: { store, files, engine, content }, areaId, starter } = this.parts
    const { runId, step, takes } = this.waited.get(id)!
    const shape = takes ?? NOTHING_BROUGHT
    const told: Array<{ id: string; field: string; file: TestFile }> = []
    const value = withFilesAs(shape, brings, (given, path) => {
      const file = readPart(TestFileSchema, given)
      if (!file.ok) return given
      told.push({ id: `file-${Bun.randomUUIDv7()}`, field: path.join('.'), file: file.value })
      return told.at(-1)!.id
    })
    for (const { id: number, file } of told) {
      const made = await files.tell(areaId, { kind: 'person', id: starter }, file, number)
      if (made.kind === 'refused') return { kind: 'refused', message: `The file "${file.name}" cannot come with it. ${made.message}` }
    }
    const caseId = await store.inArea(areaId, async (tx) => {
      const { caseId } = (await getRun(tx, runId))!
      if (told.length > 0) await giveFilesToRun(tx, told, { runId, caseId })
      return caseId
    }, 'tests.event')
    const said = await engine.signal({ runId, name: eventSignal(step), signalId: `test:${step}`, value: await lookAtEvent(content, { areaId, caseId, runId }, shape, value) })
    return said === 'run_over' ? { kind: 'refused', message: 'The run is over.' } : { kind: 'taken' }
  }

  private async placeOf(tx: AreaTx, runId: string, runs: readonly RunSummary[]): Promise<string> {
    const parent = runs.find(({ id }) => id === runId)?.parentRunId
    if (parent && !this.before.has(runId)) {
      const around = await this.placeOf(tx, parent, runs)
      const starts = (await listSteps(tx, parent)).flatMap(({ key, kind }) => (kind === 'workflow' ? [{ runId: innerRunId(parent, key), key }] : []))
      for (const { runId: inner, key } of [...starts, ...(await listAskedRuns(tx, parent))]) {
        this.before.set(inner, `${around}${key}>`)
        const caller = this.callers.get(parent) ?? (runs.find(({ id }) => id === inner)?.package === this.parts.pkg.manifest.name ? undefined : key)
        if (caller !== undefined) this.callers.set(inner, caller)
      }
    }
    return this.before.get(runId) ?? ''
  }

  async answer({ id, role: asRole }: OpenAsk, { role, answer, value, reason }: Parameters<Room['answer']>[1]): Promise<{ kind: 'taken' } | { kind: 'refused'; message: string }> {
    const { runtime: { approvals, questions }, areaId, peopleOf } = this.parts
    const asked = this.asked.get(id)!
    if (role === 'outside') return this.answerFromOutside(asked, { answer, value, reason })
    // about their own request the person of the test answers, and not another one with the same role
    const alone = asked.kind === 'approval' && role === asRole ? personIn(asked.row.role) : null
    const people = (asked.kind === 'question' && asked.row.toPeople) || (alone === null ? peopleOf(role.replace(/^role:/, '')) : [alone])
    let last = `Nobody has the role "${role}".`
    // an approval can need two, and each of them says it once
    for (const person of people) {
      if (asked.kind === 'approval') {
        const seen = await approvals.get(areaId, id)
        if (seen?.decisions.some((one) => one.person === person)) continue
        const result = await approvals.decide({ areaId, approvalId: id, person, answer: answer === 'yes' ? 'yes' : 'no', reason: reason ?? (answer === 'yes' ? null : 'The test says no.') })
        if (result.kind === 'taken') return { kind: 'taken' }
        last = result.kind === 'late' ? 'It was decided already.' : result.problem.message
      } else {
        const filled = await this.withFiles(id, { person }, value)
        const result = filled.kind === 'taken' ? await questions.answer({ areaId, questionId: id, person, answer: filled.value }) : filled
        if (result.kind === 'taken') return { kind: 'taken' }
        last = result.kind === 'late' ? 'It was answered already.' : result.problem.message
      }
    }
    return { kind: 'refused', message: last }
  }

  /** One of those outside answers. In a test nobody gets an email or a code, so what they do before the answer is not tested here. */
  private async answerFromOutside({ kind, row }: Asked, { answer, value, reason }: Pick<Parameters<Room['answer']>[1], 'answer' | 'value' | 'reason'>): Promise<{ kind: 'taken' } | { kind: 'refused'; message: string }> {
    const { runtime: { store, approvals, questions }, areaId } = this.parts
    const all = await store.inArea(areaId, (tx) => listOutside(tx, kind, row.id), 'tests.outside')
    const one = all.find(({ state }) => state === 'asked')
    if (!one) return { kind: 'refused', message: all.length === 0 ? 'Nobody outside is asked here: the step has no "outside".' : `Nobody outside can answer here${all[0]!.why === 'address' ? ', because the case has no email address that can be used' : ''}.` }
    const base = { areaId, outsideId: one.id, saw: `What a test showed for "${row.title}".` }
    const given = async () => {
      if (kind === 'approval') return approvals.decideOutside({ ...base, approvalId: row.id, answer: answer === 'yes' ? 'yes' : 'no', reason: reason ?? (answer === 'yes' ? null : 'The test says no.') })
      if (answer === 'no') return questions.answerOutside({ ...base, questionId: row.id, declines: reason ?? 'The test says no.' })
      const filled = await this.withFiles(row.id, { outsideId: one.id }, value)
      return filled.kind === 'taken' ? questions.answerOutside({ ...base, questionId: row.id, answer: filled.value }) : filled
    }
    const result = await given()
    return result.kind === 'taken' ? { kind: 'taken' } : { kind: 'refused', message: result.kind === 'late' ? 'It was answered already.' : result.problem.message }
  }

  /** Gives the files of the answer first, as the page of the question does. In a filled form, only a file has fields of its own. */
  private async withFiles(questionId: string, who: { person: string } | { outsideId: string }, value: JsonObject | null): Promise<{ kind: 'taken'; value: JsonObject | null } | Exclude<Awaited<ReturnType<Runtime['questions']['addFile']>>, { kind: 'taken' }>> {
    const { runtime: { questions }, areaId } = this.parts
    const filled: JsonObject = {}
    for (const [field, given] of Object.entries(value ?? {})) {
      const file = typeof given === 'object' ? readPart(TestFileSchema, given) : null
      if (!file?.ok) {
        filled[field] = given
        continue
      }
      const added = await questions.addFile({ areaId, questionId, ...who, field, name: file.value.name, type: mediaTypeOf(file.value.name), ...bytesTold(file.value) })
      if (added.kind !== 'taken') return added
      filled[field] = added.file.id
    }
    return { kind: 'taken', value: value && filled }
  }

  async forwardTo(time: Date): Promise<void> {
    const { systems } = this.parts.systems
    await this.parts.time.forwardTo(time, async (ms) => {
      for (const system of systems.values()) await system.settle(ms)
    })
  }

  async read(read: string, input: JsonObject): Promise<ActionResult> {
    const { runtime: { connectors }, areaId, pkg, workers, starter, isForStarter } = this.parts
    const { connection, call, output } = pkg.reads[read]!
    const recorded = this.parts.recorded?.look(read, input)
    if (recorded?.kind === 'done') return { kind: 'done', output: recorded.output, receipt: '' }
    if (recorded?.kind === 'refused') return recorded
    // not through the gateway: what an agent may see is no question of what is true
    const connector = await connectors.of(areaId, connection)
    if (!connector) return { kind: 'failed', code: 'unavailable', message: `There is no connection "${connection}".` }
    const isWorker = connector.kind === 'worker'
    const forPerson = isForStarter && pkg.connections?.connections[connection]?.access === 'person' ? starter : null
    const ask = () => connector.read({ areaId, connection, operation: operationFor(pkg.connections!.connections[connection]!, call as JsonObject), input, outputSchema: (output ?? null) as unknown as JsonObject | null, forPerson, attemptId: null, key: null, expectVersion: null, timeoutMs: READ_MS, ...(isWorker && { from: { runId: this.runId!, requestKey: `test/${read}` } }) })
    let answer = await ask()
    // every place of the worker was taken by other tests
    while (isWorker && answer.kind === 'not_sent' && answer.code === NO_WORKER) {
      workers!.assertHere(connection)
      answer = await ask()
    }
    if (answer.kind === 'done') return { kind: 'done', output: answer.output, receipt: '' }
    if (answer.kind === 'refused') return answer
    return { kind: 'failed', code: answer.code, message: answer.message }
  }

  async facts(runId: string): Promise<RunFacts> {
    const { runtime: { store, content }, areaId, pkg, writes, outputOf } = this.parts
    await writes.end()
    const { every, ofOthers, run, steps, agents, attempts, levels } = await store.inArea(areaId, async (tx) => {
      const every = await runsOf(tx)
      const runs = every.filter((one) => one.package === pkg.manifest.name)
      const all = await Promise.all(runs.map(async ({ id }) => ({ id, steps: await listSteps(tx, id) })))
      const ofOthers = (await Promise.all(every.filter((one) => !runs.includes(one)).map(({ id }) => listAttempts(tx, { list: 'run', runId: id })))).flat().map(({ id }) => id)
      return { every, ofOthers, runs, run: (await getRun(tx, runId))!, steps: all.find(({ id }) => id === runId)!.steps, agents: all.flatMap((one) => one.steps).filter(({ kind }) => kind === 'agent'), attempts: (await Promise.all(runs.map(({ id }) => listAttempts(tx, { list: 'run', runId: id })))).flat(), levels: await countLevels(tx, runs.map(({ id }) => id)) }
    }, 'tests.facts')
    const load = async (kept: Kept | undefined): Promise<Json> => (kept === undefined ? null : await store.load(areaId, kept))
    const failed = (some: typeof steps) => some.filter(({ state }) => state === 'failed').map(({ key, error }) => ({ step: key, problem: error && { code: error.code, message: error.message } }))
    // a test names the true value, and the area hides it from the ledger and from the steps. What a step has decrypted is made up here, as its key is
    const known = async (caseId: string, value: Json): Promise<Json> => (await content.reveal({ areaId, caseId, value, kinds: KINDS_FOR_WORK })).value
    const talk = this.conversation === null ? null : await this.said({ signs: true })
    const shown = talk ? shownIn(talk) : { input: await load(run.input), output: outputOf(await load(run.output)) }
    const end = steps.findLast(({ kind, state }) => kind === 'end' && state === 'done')
    return {
      state: FINAL.has(run.state) ? (run.state as RunFacts['state']) : 'waiting',
      end: end ? { step: end.key, result: String(((await load(end.output)) as JsonObject | null)?.result ?? '') } : null,
      output: await known(run.caseId, shown.output),
      shown,
      problem: run.error && { code: run.error.code, message: run.error.message },
      failedSteps: failed(steps),
      failedAgents: failed(agents),
      attempts: await Promise.all(attempts.map(async ({ id, caseId, requestKey, action, input, state }) => ({ attemptId: id, step: requestKey, action, input: (await known(caseId, await load(input))) as JsonObject, state, changes: writes.changesOf(id) }))),
      unasked: writes.unasked,
      ...(ofOthers.length > 0 && { ofOthers: ofOthers.flatMap((id) => writes.changesOf(id)) }),
      ...(levels && { levels }),
      costUsd: sum(every.map(({ costUsd }) => costUsd)),
    }
  }

  async kept(asked: readonly AskedKept[], runId: string): Promise<KeptAtTheEnd> {
    const { runtime, areaId } = this.parts
    const run = asked.some(({ key }) => key === CASE_OF_TEST) ? await runtime.store.inArea(areaId, (tx) => getRun(tx, runId), 'test.case') : null
    return keptAtTheEnd({ ...runtime, keys: runtime.settings.encryptionKeys }, areaId, run ? asked.map((one) => (one.key === CASE_OF_TEST ? { ...one, key: run.caseId } : one)) : asked)
  }

  async judgeByProgram(runId: string, asked: ProgramToJudge, signal: AbortSignal): Promise<JudgedByProgram> {
    const { runtime: { store, code }, areaId } = this.parts
    const { run, digest } = await store.inArea(areaId, async (tx) => ({ run: (await getRun(tx, runId))!, digest: (await releaseOfRun(tx, runId))! }), 'test.judge')
    return judgeInBox(code, asked, { scope: { areaId, runId, caseId: run.caseId, releaseDigest: digest }, workflowId: run.workflow, key: `judge:${asked.how.id}` }, signal)
  }

  async evidence(runId: string): Promise<Evidence> {
    const { runtime: { store, record, settings, files: pictures }, areaId, pkg, agentAlone } = this.parts
    const rows = await store.inArea(areaId, async (tx) => {
      // what another package did there is judged in its own tests. Its answer stands in the step that asked for it
      const runs = (await runsOf(tx)).filter((one) => one.package === pkg.manifest.name)
      return await Promise.all(runs.map(async ({ id, caseId, workflow }) => ({ id, caseId, workflow, steps: await listSteps(tx, id) })))
    }, 'tests.evidence')
    // the one of the test first, and then those that it started, the oldest one first
    rows.reverse().sort((a, b) => Number(b.id === runId) - Number(a.id === runId))
    const load = async (kept: Kept | undefined): Promise<Json> => (kept === undefined ? null : await store.load(areaId, kept))
    const runs: Array<SeenRun & { caseId: string }> = []
    for (const { id, caseId, workflow, steps } of rows) {
      const { events, lines } = await eventsOf(record.each({ areaId, runId: id }))
      // a step that a person let go again has a row for each attempt, and the last one counts
      const last = new Map(steps.map((step) => [step.key, step]))
      const agents = new Map<string, string>()
      if (Object.hasOwn(pkg.workflows, workflow)) walkSteps(pkg.workflows[workflow]!, (step) => void (agentOfStep(step) !== null && agents.set(step.id, agentOfStep(step)!)))
      // what an agent of a conversation gets and gives stands with the conversation, and its step says neither
      const said = chatAgentOf(workflow) === null ? null : await this.saidInRun(id)
      runs.push({
        id, caseId, lines, ...(said && { message: numberOfMessage(said.turn) }),
        steps: await Promise.all([...last.values()].map(async ({ key, step, kind, state, input, output }) => {
          const loaded = await load(output)
          const answer = answerIn(kind, loaded)
          return {
            key, agent: answer && (agents.get(step) ?? agentAlone ?? step), isDone: state === 'done',
            ...(said && step === CHAT_STEP ? { input: { message: said.message }, output: said.answer && { answer: withoutSigns(said.answer.text) } } : { input: await load(input), output: answer ? answer.answer : loaded }),
          }
        })),
        events,
      })
    }
    const seen = evidenceOf(runs, pkg)
    const talk = this.conversation === null ? null : seenTalk(await this.said({ signs: true }), (run) => lineOfStep(runs.find(({ id }) => id === run), CHAT_STEP))
    const files = new StoredCaseFiles({ store, keys: settings.encryptionKeys, pictures })
    return { ...seen, ...(talk && { talk }), files: await filesOpened(seen, runs, areaId, files, AbortSignal.timeout(MOST_READING_MS)) }
  }

  async readsOf(runId: string): Promise<Array<{ read: string; output: Json }>> {
    const { runtime: { record }, areaId } = this.parts
    const asked = new Map<string, string>()
    const given: Array<{ read: string; output: Json }> = []
    for await (const { event } of record.each({ areaId, runId })) {
      if (event.type === 'action.asked' && event.tool.kind === 'read') asked.set(event.requestKey, event.tool.id)
      else if (event.type === 'action.done' && asked.has(event.requestKey)) given.push({ read: asked.get(event.requestKey)!, output: event.output })
    }
    return given
  }

  async reveal(runId: string, value: Json): Promise<Json> {
    const { runtime: { store, content }, areaId } = this.parts
    const { caseId } = (await store.inArea(areaId, (tx) => getRun(tx, runId), 'tests.case'))!
    return (await content.reveal({ areaId, caseId, value })).value
  }

  async signed(runId: string, value: Json): Promise<Json> {
    const { runtime: { store, content }, areaId } = this.parts
    const { caseId } = (await store.inArea(areaId, (tx) => getRun(tx, runId), 'tests.case'))!
    // whatever the rules say, nothing that is hidden, asked about or refused stands in this value
    return (await content.check({ areaId, caseId, place: 'to_model', value })).value
  }

  notes(): readonly string[] {
    return [...(this.parts.recorded?.notes ?? []), ...this.parts.others.notes]
  }

  close(): Promise<void> {
    return this.parts.close()
  }
}

const BUSY: Look = { kind: 'busy' }
/** Why a conversation takes no more messages, whatever is written. */
const ENDED: ReadonlySet<string> = new Set(['ended', 'too_many_messages'])

function saidIn(message: MessageView): SaidInTalk {
  const said: SaidInTalk = { by: message.role, text: message.parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join(''), tools: [], sources: [], problem: null }
  const files = message.parts.flatMap((part) => (part.kind === 'file' ? [part.name] : []))
  if (files.length > 0) said.files = files
  if (message.role === 'person') return said
  said.runId = message.runId
  for (const part of message.parts) {
    if (part.kind === 'tool') said.tools.push({ title: part.title, kind: part.tool.kind === 'read' || part.tool.kind === 'action' ? part.tool.kind : 'other', state: part.state })
    if (part.kind === 'source') said.sources.push({ title: part.title, place: part.document?.places?.at(-1) ?? null, tool: part.tool })
  }
  return { ...said, problem: message.problem && { code: message.problem.code, message: message.problem.message } }
}
