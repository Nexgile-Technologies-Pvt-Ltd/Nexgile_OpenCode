/**
 * Runs a draft that somebody in Studio tries (STU-10): one run, in an area that the settings mark as one for tests. docs/agents/try-a-draft.md
 * says what holds for it.
 *
 * - The files are not signed, so nothing but this one run uses them, and it reaches only connections that the settings mark for tests: the
 *   gateway asks before every call (`gateway/systems.ts`).
 * - The run has a case of its own. Two tries never count as the same piece of work, and what a person typed goes with the case after 30 days.
 * - Approvals and questions go to made-up people (`people/testers.ts`), and the person who tries it answers for them.
 */
import { type ConnectionChoices, usualFor } from '../connection-choices/index.ts'
import { personNeedOf } from '@nexgile/agent-spec/changes'
import { WAITS_FOR_A_PERSON } from '@nexgile/agent-spec/check'
import { chatWorkflowId, withChats } from '@nexgile/agent-spec/chats'
import { startOf as textStart } from '@nexgile/agent-spec/cut'
import { type AgentPackage, checkData, type DataProblem, fitAnswer, type ObjectData, plainData, type Step, walkSteps } from '@nexgile/agent-spec/schema'
import { inputOfStep } from '@nexgile/agent-spec/step-shapes'
import { PIN_LIMITS, type PinProblem, problemOfPin, type StudioLinkFile, type StudioLinkOrder, TRY_LIMITS, type TryAsk, type TryProgress, type TryResult, TrySaid, type TryStep, type TryValue } from '@nexgile/agent-spec/studio-link'
import { whyInputHeld } from '../agent-step/index.ts'
import { type BudgetDesk, OverBudget } from '../budgets/index.ts'
import { saysSomething } from '../content-checks/note.ts'
import type { StoredPolicies } from '../content-checks/stored-policies.ts'
import { pause } from '../clock/index.ts'
import type { ClassDesk } from '../classes/index.ts'
import type { Approvals, Clock, ContentChecks, Decimal, DurableEngine, Json, JsonObject, Problem, Questions, WhyNotTo } from '../contracts/index.ts'
import { type CancelRequest, checkedWorkflow, eventSignal, goOnSignal, lookAtEvent, type Pins, PROGRAM, type Releases, type RunStart } from '../interpreter/index.ts'
import { type AnswerProblem, type PlayedPerson, PLAYED_WITH_NAME, playedPerson, type PostgresQuestions, TESTERS, whoOf } from '../people/index.ts'
import { CaseIsOpen, type DeletionOptions, deletePersonalData } from '../record/index.ts'
import { problemsInArchive, sayProblem } from '../releases/index.ts'
import { openByDigest } from '../releases/releases.ts'
import { addRun, addTryCase, forgetHiddenValues, forgetPlayedPeople, getRun, getRunFacts, giveFilesToRun, isTryCase, type Kept, keepTries, listLeftTries, listOldTries, listTryWorlds, type RunRow, shareTryWorlds, startOfRun, type Store } from '../store/index.ts'
import { OrderFailed, OrderLeft, type OrderInput, type OrderRunner } from '../studio-link/orders.ts'
import { classByWorkflow } from '../triggers/checked-start.ts'
import { runStart } from '../triggers/starts.ts'
import { aloneCallId, aloneId, aloneStepId, asTried, draftDigest } from './draft.ts'
import { type Draft, writeWithDraft } from './drafts.ts'
import { bringIn, type FetchKept, fileOfAnswer, FileNotTaken, type TryFiles, withPlaces } from './given-files.ts'
import { CALL_PACKAGE, type CallToTry, isCallOf } from './of-connection.ts'
import { TrySteps, type StepsOptions, shown } from './steps.ts'
import { type TalkOptions, TryTalks } from './talk.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

export const TRY_TIMES = {
  /** Between two looks at a try, as long as something happens, and when nothing does. */
  lookMs: 250,
  slowMs: 1_500,
  /** The same for one that waits for a person, a time or an event. What the person says is heard at once. */
  waitingMs: 5_000,
  /** A try that waits for so long is over. */
  longestMs: DAY,
  /** So long after the last program that watched it went, a try goes on by itself: Studio gives the order to the next one before that. */
  leftMs: 5 * MINUTE,
  /** So long what a person typed into a try, and what came of it, is kept. */
  keepMs: 30 * DAY,
  /** So long after the last try in them, business systems that were made for tries stay: somebody may want to go on from a step. */
  systemsMs: DAY,
}
export type TryTimes = typeof TRY_TIMES

export interface TriesOptions extends StepsOptions {
  store: Store
  keys: DeletionOptions['keys']
  engine: Pick<DurableEngine, 'start' | 'signal'>
  content: Pick<ContentChecks, 'check'>
  /** Whoever says which rules hold for a text learns those of the draft, before it is installed. Left out: only the rules of the area hold for what a try begins with. */
  rules?: Pick<StoredPolicies, 'knows'>
  approvals: StepsOptions['approvals'] & Pick<Approvals, 'decide'>
  questions: StepsOptions['questions'] & Pick<Questions, 'answer'> & Pick<PostgresQuestions, 'addFile'>
  files: TryFiles
  releases: Pick<Releases, 'open'>
  clock: Clock
  harm?: TalkOptions['harm']
  /** The areas of the settings that are for tests, with the roles of their models. `chat`: people can talk with agents there. */
  areas: ReadonlyArray<{ id: string; forTests: boolean; models: readonly string[]; chat?: boolean }>
  /** The budgets of the areas (ORG-2): a try costs what a run costs. Left out: no area has one. */
  budgets?: BudgetDesk
  /** `StartsOptions.choices`: a try works with the usual ones. */
  choices?(areaId: string): ConnectionChoices
  cancel(request: CancelRequest): Promise<boolean>
  /** Why nothing of this try may go to Studio: something with a class such as PROTECTED has come into it (GRD-3). Left out: no text has a class. */
  whyNotTo?: WhyNotTo
  /** Where its case gets the class that the workflow says. */
  classes?: Pick<ClassDesk, 'stateIn'>
}

type StudioOrder = Extract<StudioLinkOrder, { do: 'try' }>
/** What Studio orders, or one call that a person tries on the page of a connection. */
type TryOrder = Pick<StudioOrder, 'id' | 'area' | 'input'> & Partial<Omit<StudioOrder, 'start'>> & { start: StudioOrder['start'] | { call: Pick<CallToTry, 'kind' | 'id'> }; /** The person who tries it, when it is no made-up one. */ by?: string }

/** One try of a ready connection. The same number once more is the same try. */
export interface CallOrder {
  id: string
  area: string
  call: CallToTry
  input: JsonObject
  /** Made-up ones, with a name and a text. */
  files?: readonly StudioLinkFile[]
  /** The person who tries it. It works in their name. */
  by: string
}
/** How such a try stands. */
export interface CallLook {
  state: RunRow['state']
  /** What the system gave, as the area lets a person see it. Null: nothing yet, or nothing at all. */
  output: TryValue | null
  /** Why it was not done, or what the system said for which it waits. */
  problem: { code: string; message: string } | null
  /** What a person has to say yes to before it goes out. Null: nothing now. */
  asks: TryAsk | null
  startedAt: string
  endedAt: string | null
}
interface Begun {
  areaId: string
  runId: string
  caseId: string
  workflow: string
  pkg: AgentPackage
  pins: Pins | undefined
}

/** Studio, for whom made-up people stand, or the person who tries a call. */
type Starter = { kind: 'api' | 'person'; id: string }
const STUDIO = { kind: 'api', id: 'studio' } as const
const NOTHING: ObjectData = { type: 'object', properties: {} }
/** What stands beside the steps in one message. */
const MESSAGE_BYTES = TRY_LIMITS.progressBytes - 1024 * 1024
/** So long the end of a run that a person stopped is waited for, and between two looks at it. Studio hears nothing of it a minute after the stop. */
const ENDS_WITHIN_MS = 5_000
const END_LOOK_MS = 50
const OVER: ReadonlySet<string> = new Set(['done', 'failed', 'overdue', 'canceled'])

export class Tries {
  private readonly times: TryTimes
  /** The runs that this program watches, by their area. */
  private readonly watched = new Map<string, string>()
  private readonly talks: TryTalks

  constructor(
    private readonly options: TriesOptions,
    times: Partial<TryTimes> = {},
  ) {
    this.times = { ...TRY_TIMES, ...times }
    this.talks = new TryTalks(options)
  }

  /** The runner of the orders `try`. It gives how the run ended (`TryResult`), after it has told every step. */
  readonly run: OrderRunner<'try'> = async (input) => {
    const begun = await this.begin(input.order, input.archive, input.file)
    const { areaId, runId, workflow, pkg, pins } = begun
    this.watched.set(runId, areaId)
    const steps = new TrySteps(this.options, pkg, {
      areaId, runId, workflow, ...(pins && { pins: { steps: new Set(Object.keys(pins.steps)), reads: new Set(Object.keys(pins.reads)) } }), ...(input.order.chat && { talksIn: begun.caseId }),
    })
    try {
      return await this.watch(begun, input, steps)
    } catch (error) {
      // this program ends, and the next one goes on with it. In every other case nobody waits for it any more
      if (!(error instanceof OrderLeft) && !input.leaving.aborted && !(input.order.chat && (await this.talks.stop(begun)))) await this.cancel(begun, 'The person who tried it stopped it.')
      if (input.stopped.aborted && !input.leaving.aborted) await this.tellLast(begun, input, steps).catch(() => {})
      throw error
    } finally {
      this.watched.delete(runId)
    }
  }

  /** What its models wrote until a person stopped it is paid for, and that counts when the run is over. A run that takes longer to end is told as far as it is. */
  private async tellLast({ areaId, runId }: Begun, { tellLast }: OrderInput<'try'>, steps: TrySteps): Promise<void> {
    const { store, clock } = this.options
    for (let waited = 0; waited < ENDS_WITHIN_MS; waited += END_LOOK_MS) {
      if ((await store.inArea(areaId, (tx) => getRun(tx, runId), 'tries.over'))?.endedAt != null) break
      await pause(clock, END_LOOK_MS)
    }
    const { costUsd, steps: news } = await steps.news()
    for (const part of partsOf((await this.whyNotTold({ areaId, runId })) === null ? news : [])) await tellLast({ steps: part, said: [], costUsd })
  }

  private async watch(begun: Begun, input: OrderInput<'try'>, steps: TrySteps): Promise<TryResult> {
    const { file, said, waits, tell, stopped, closing, leaving } = input
    const { clock } = this.options
    const { lookMs, slowMs, waitingMs, longestMs } = this.times
    const { areaId } = begun
    const testers = new Map<string, number[]>()
    const ended = AbortSignal.any([stopped, closing, leaving])
    for (let wait = lookMs; ; ) {
      stopped.throwIfAborted()
      if (ended.aborted) throw new OrderLeft('Another program goes on with this try.')
      const heard = []
      for (const { number, what } of said.take()) heard.push({ number, problem: await this.hear(begun, steps, testers, number, what, file) })
      const { run, costUsd, steps: news } = await steps.news()
      const why = await this.whyNotTold(begun)
      if (why !== null) {
        await this.cancel(begun, 'Something with a class that may not go to Studio has come into this try.')
        throw new OrderFailed('could_not_run', `${why} The try was ended, and Studio hears nothing of it.`)
      }
      const isNew = news.length > 0 || heard.length > 0
      if (isNew) for (const part of partsOf(news)) await tell({ steps: part, said: heard.splice(0), costUsd })
      if (OVER.has(run.state)) return this.resultOf(areaId, input.order.chat ? { ...run, output: undefined } : run, costUsd)
      if (clock.now().getTime() - run.createdAt.getTime() > longestMs) {
        await this.cancel(begun, 'Nobody ended this try within a day.')
        continue
      }
      const isWaiting = run.state === 'waiting' || run.state === 'paused'
      waits(isWaiting)
      wait = isNew ? lookMs : Math.min(wait * 1.5, isWaiting ? waitingMs : slowMs)
      await Promise.race([pause(clock, wait, ended).catch(() => {}), said.come()])
    }
  }

  /** Asked after something was read, because a case has its class before anybody can read what has said it. */
  private async whyNotTold({ areaId, runId }: Pick<Begun, 'areaId' | 'runId'>): Promise<string | null> {
    return (await this.options.whyNotTo?.(areaId, { runId }, 'studio')) ?? null
  }

  private async resultOf(areaId: string, run: RunRow, costUsd: Decimal): Promise<TryResult> {
    const { error, output } = run
    return {
      state: run.state as TryResult['state'],
      output: output === undefined ? null : shown((await this.options.store.load(areaId, output)) as Json, TRY_LIMITS.valueBytes),
      problem: error && { code: textStart(error.code, 100), message: textStart(error.message, TRY_LIMITS.text), step: error.step === undefined || error.step.startsWith('@') ? null : error.step },
      costUsd, startedAt: run.createdAt.toISOString(), endedAt: run.endedAt!.toISOString(),
    }
  }

  private cancel({ areaId, runId }: Pick<Begun, 'areaId' | 'runId'>, reason: string): Promise<boolean> {
    return this.options.cancel({ areaId, runId, parentRunId: null, reason })
  }

  // --- One call of a connection -------------------------------------------------------------------------------------------------------------

  async start({ id, area, call: { archive, ...call }, input, files = [], by }: CallOrder): Promise<void> {
    await this.begin({ id, area, start: { call }, input, files: [...files], by }, archive, () => Promise.resolve(null))
  }

  /** Null: this is no try of this connection. Whoever looks keeps it going, and `leftMs` after the last look it is ended. */
  async look(areaId: string, connection: string, runId: string): Promise<CallLook | null> {
    const there = await this.callOf(areaId, connection, runId)
    if (!there) return null
    const { store, clock } = this.options
    await store.inArea(areaId, (tx) => keepTries(tx, [runId], new Date(clock.now().getTime() + this.times.leftMs)), 'tries.looked')
    const { run, steps } = await there.steps.news()
    const { state, output, error, createdAt, endedAt } = run
    // the output of the workflow is that of its one step
    const [step] = steps
    const asks = step?.asks.find((one) => one.state === 'open') ?? null
    // one that waits for its system, such as for the next day of a plan, says what the system said
    const problem = error ?? (asks === null && (state === 'waiting' || state === 'paused') ? step?.tools.findLast((one) => one.state === 'failed')?.problem : null)
    return {
      state, output: output === undefined ? null : (step?.output ?? null), problem: problem ? { code: textStart(problem.code, 100), message: textStart(problem.message, TRY_LIMITS.text) } : null,
      asks, startedAt: createdAt.toISOString(), endedAt: endedAt?.toISOString() ?? null,
    }
  }

  /**
   * What the person who tries it says to what it asks. Null: it is done, or this is no try of this connection (`isThere: false`). Nobody else says it for
   * them: a made-up person of the try says yes in the record, and only who began the run stands there by name.
   */
  async say(areaId: string, connection: string, runId: string, what: TrySaid, by: string): Promise<{ isThere: boolean; problem: string | null }> {
    const there = await this.callOf(areaId, connection, runId)
    if (!there) return { isThere: false, problem: null }
    if (there.startedBy.kind !== 'person' || there.startedBy.id !== by) return { isThere: true, problem: 'Somebody else began this try, and only they answer what it asks. Try the action yourself.' }
    await there.steps.news()
    return { isThere: true, problem: await this.hear(there.begun, there.steps, new Map(), 1, what, () => Promise.resolve(null)) }
  }

  private async callOf(areaId: string, connection: string, runId: string): Promise<{ begun: Begun; steps: TrySteps; startedBy: RunRow['startedBy'] } | null> {
    const found = await this.options.store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      return run && run.package === CALL_PACKAGE && (await isTryCase(tx, run.caseId)) ? { run, digest: (await getRunFacts(tx, runId))!.release.digest } : null
    }, 'tries.call')
    if (!found) return null
    const { run: { caseId, workflow, startedBy }, digest } = found
    const pkg = await this.options.releases.open(areaId, digest)
    return isCallOf(pkg, connection) ? { begun: { areaId, runId, caseId, workflow, pkg, pins: undefined }, steps: new TrySteps(this.options, pkg, { areaId, runId, workflow }), startedBy } : null
  }

  // --- Begin ------------------------------------------------------------------------------------------------------------------------------

  /** The run of this order: the one that is there, or a new one. */
  private async begin(order: TryOrder, archive: Uint8Array, fetch: FetchKept): Promise<Begun> {
    const { store, engine, clock, areas, content, rules } = this.options
    const { id: runId, area: areaId, start, model, chat, by } = order
    const startedBy: Starter = by === undefined ? STUDIO : { kind: 'person', id: by }
    const area = areas.find(({ id }) => id === areaId)
    // `studio-link/orders.ts` has asked the same. A draft that nobody signed is worth a second look
    if (!area?.forTests) throw new OrderFailed('area_not_for_tests', `The area "${areaId}" is not marked for tests.`)
    const opened = await openByDigest(archive)
    if (!opened.ok) throw new OrderFailed('package_refused', opened.message)
    const pkg = withChats(asTried(opened.model))
    if (chat && (!('agent' in start) || order.from || order.pins)) throw new OrderFailed('input_refused', 'A chat is one with an agent, and begins with a message.')
    const workflow = 'call' in start ? aloneCallId(start.call.kind, start.call.id) : 'agent' in start ? (chat ? chatWorkflowId : aloneId)(start.agent) : 'step' in start ? aloneStepId(start.step.workflow, start.step.step) : start.workflow

    const { there, isTry } = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      return { there: run, isTry: run !== null && (await isTryCase(tx, run.caseId)) }
    }, 'tries.find')
    const caseId = there?.caseId ?? Bun.randomUUIDv7()
    const pins = order.pins && Object.hasOwn(pkg.workflows, workflow) ? pinsOf(pkg, order) : undefined
    const begun: Begun = { areaId, runId, caseId, workflow, pkg, pins }
    // Studio gives the number. Of a run that is no try it hears nothing, and it does not stop one
    if (there && !isTry) throw new OrderFailed('input_refused', 'The number of this try belongs to other work of this Runtime. Start a new one.')
    if (there && there.state !== 'queued') return begun
    // what nobody has approved yet counts as approved here, as "asTried" says
    const problem = (await problemsInArchive(archive)).find(({ code }) => !WAITS_FOR_A_PERSON.has(code))
    if (problem) throw new OrderFailed('package_refused', `The check of the package finds an error: ${sayProblem(problem)}`)
    if (!chat && !Object.hasOwn(pkg.workflows, workflow)) throw new OrderFailed('package_refused', `The draft has no ${nameOf(start)}.`)
    if (model !== undefined && !area.models.includes(model)) throw new OrderFailed('input_refused', `The settings of the Runtime name no model "${model}" for the area "${areaId}".`)

    const at = there?.createdAt ?? clock.now()
    const draft: Draft = { pkg, archive, digest: draftDigest(opened.digest), version: opened.model.manifest.version, format: opened.model.manifest.format }
    await rules?.knows(areaId, draft.digest, pkg)
    const trial = { ...(model !== undefined && { model }) }
    if (chat) {
      if (!area.chat) throw new OrderFailed('input_refused', `Nobody can talk with an agent in the area "${areaId}" yet: the settings of the Runtime do not switch on "chat" there.`)
      if (!there) {
        try {
          begun.caseId = (await this.talks.send({ areaId, runId, workflow, draft, chat, fetch, at, leftMs: this.times.leftMs, keepMs: this.times.keepMs, startedBy: STUDIO })).caseId
        } catch (error) {
          throw error instanceof FileNotTaken ? new OrderFailed('input_refused', error.message) : error
        }
      }
      const written = await store.inArea(areaId, async (tx) => ({ run: (await getRun(tx, runId))!, start: (await startOfRun(tx, runId))! }), 'tries.written')
      const input = (await store.load(areaId, written.run.input)) as JsonObject
      const start = runStart({ areaId, runId, caseId: written.run.caseId, workflow, releaseDigest: draft.digest, startedBy: STUDIO, forPerson: written.start.forPerson, input, content: written.start.content as RunStart['content'], createdAt: written.run.createdAt })
      await engine.start({ runId, program: PROGRAM, input: { ...start, trial } as unknown as Json, forWhom: triesOf(areaId) })
      return begun
    }
    const checked: Checked = async (given, files = [], form, what) => {
      const refuse = (words: string) => new OrderFailed('input_refused', `${what} ${words}`)
      if (files.length > 0 && !this.options.files.isOn(areaId)) throw refuse(`has a file, and the settings of the area "${areaId}" do not take files yet.`)
      // what stands in a file is looked at when an agent reads it
      const value = plainData(form, withPlaces(form, given, files))
      const wrong = checkData(form, value)
      if (wrong.length > 0) throw refuse(`does not fit: ${placesOf(wrong)}`)
      const { value: input, ...note } = await content.check({ areaId, caseId, release: draft.digest, place: 'input', value })
      if (note.verdict === 'refuse') throw refuse(whyInputHeld(note))
      const left = checkData(form, input)
      if (left.length > 0) throw refuse(`has values that the area hides, and what is left does not fit: ${placesOf(left)}`)
      return { input: input as JsonObject, content: saysSomething(note) ? note : null }
    }
    const bring = (shape: ObjectData, value: JsonObject, given: readonly StudioLinkFile[] = []) => bringIn(this.options.files, { areaId, shape, value, given, fetch })
    try {
      const { input: shape } = pkg.workflows[workflow]!
      const first = await checked(order.input, order.files, shape, 'The input')
      const goesOn = order.from ? await this.startOf(begun, order.from, checked) : null
      const ofStep = goesOn?.input && (await bring(goesOn.input.form, goesOn.input.value, order.from!.files))
      // the run has them already when the program stopped just after it was written down
      const { value: whole, ofRun } = there ? { value: (await store.load(areaId, there.input)) as JsonObject, ofRun: [] } : await bring(shape, first.input, order.files)
      const files = [...ofRun, ...(ofStep?.ofRun ?? [])]
      const person = by === undefined ? starterOf(pkg, workflow) : null
      const from = order.from && { runId: order.from.order, step: order.from.step, ...(ofStep && { input: ofStep.value }) }
      if (!there) {
        const kept = await store.keep(areaId, `runs/${runId}`, whole)
        await this.write(begun, { draft, person, startedBy, earlierCase: goesOn?.caseId, input: kept, whole, files, at })
      } else await store.inArea(areaId, (tx) => giveFilesToRun(tx, files, { runId, caseId }), 'tries.files')
      const input: RunStart = {
        ...runStart({ areaId, runId, caseId, workflow, releaseDigest: draft.digest, startedBy, forPerson: by ?? person?.id ?? null, ...first, input: whole, createdAt: at }), trial: { ...trial, ...(from && { from }), ...(pins && { pins }) },
      }
      await engine.start({ runId, program: PROGRAM, input: input as unknown as Json, forWhom: triesOf(areaId) })
      return begun
    } catch (error) {
      // of a case that did not come into being, nothing stays
      if ((error instanceof OrderFailed || error instanceof FileNotTaken) && !there) await store.inArea(areaId, (tx) => forgetHiddenValues(tx, caseId), 'tries.forget')
      throw error instanceof FileNotTaken ? new OrderFailed('input_refused', error.message) : error
    }
  }

  /** Whether the try can begin at this step, the input that the step gets in place of its own, and the case of the earlier try. */
  private async startOf({ areaId, workflow, pkg }: Begun, { order: earlier, step: id, input, files }: NonNullable<TryOrder['from']>, checked: Checked): Promise<{ input?: { form: ObjectData; value: JsonObject }; caseId: string }> {
    const step = checkedWorkflow(pkg, workflow).notAfter(id) && pkg.workflows[workflow]!.steps.find((one) => one.id === id)
    if (!step) throw new OrderFailed('input_refused', `The draft has no step "${id}" to begin at. A step that stands in another one is begun with that one.`)
    const there = await this.options.store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, earlier)
      return run !== null && run.workflow === workflow && (await isTryCase(tx, run.caseId)) ? { caseId: run.caseId, worlds: await listTryWorlds(tx, run.caseId) } : null
    }, 'tries.earlier')
    if (!there) throw new OrderFailed('input_refused', 'The try that this one goes on from is not kept here, or it was one of another workflow. Start one from the beginning.')
    if (there.worlds.some(({ takenAwayAt }) => takenAwayAt !== null)) throw new OrderFailed('input_refused', 'The business systems that were made for the earlier try are gone, and with them what it did there. Start one from the beginning.')
    const { caseId } = there
    if (input === undefined && !files?.length) return { caseId }
    const form = inputOfStep(pkg, step)
    if (!form) throw new OrderFailed('input_refused', `The step "${id}" takes no input of its own.`)
    return { caseId, input: { form, value: (await checked(input, files, form, `The input of the step "${id}"`)).input } }
  }

  /** The files of the draft, the case, the run and the people who answer for it, all at once. */
  private async write({ areaId, runId, caseId, workflow, pkg }: Begun, { draft, person, startedBy, earlierCase, input, whole, files, at }: { draft: Draft; person: PlayedPerson | null; startedBy: Starter; earlierCase: string | undefined; input: Kept; whole: Json; files: Array<{ id: string; field: string }>; at: Date }): Promise<void> {
    const { budgets } = this.options
    const deadlineAt = new Date(at.getTime() + checkedWorkflow(pkg, workflow).deadlineMs)
    const name = pkg.manifest.name
    const other = await budgets?.othersOf(areaId, pkg, workflow)
    const connections = usualFor(this.options.choices?.(areaId), pkg, { part: 'workflows', id: workflow })
    await writeWithDraft(this.options, { areaId, runId, draft, people: person ? [person] : [], at }, async (tx, releaseId) => {
      // two programs that got the same order: the run is there already, and it is the same
      if (!(await addTryCase(tx, { package: name, workflow, key: `try ${runId}`, caseId, runId, until: new Date(at.getTime() + this.times.leftMs), at, fromTry: earlierCase }))) return
      if (earlierCase !== undefined) await shareTryWorlds(tx, { from: earlierCase, to: caseId })
      await addRun(tx, { id: runId, caseId, releaseId, package: name, workflow, state: 'queued', startedBy, isTest: true, input, connections, at, deadlineAt })
      await giveFilesToRun(tx, files, { runId, caseId })
      await classByWorkflow(tx, this.options.classes, pkg, { runId, caseId, workflow, input: whole, at })
      // the person who tries it sits there: it does not wait in a line
      const may = await budgets?.enter(tx, { runId, pkg, other, workflow, personId: null, accessKey: null, at, until: deadlineAt }, { mayWait: false })
      if (may?.kind === 'refused') throw new OverBudget(may.stop)
    })
  }

  // --- What the person says ---------------------------------------------------------------------------------------------------------------

  /** Null: it is done. Else why it is not. It can come again after a stop of a program: then it changes nothing. */
  private async hear({ areaId, caseId }: Begun, steps: TrySteps, testers: Map<string, number[]>, number: number, value: unknown, fetch: FetchKept): Promise<string | null> {
    const { approvals, questions, engine, content } = this.options
    const { data: what } = TrySaid.safeParse(value)
    if (!what) return 'This version of the Runtime does not know what this means. Install a newer one.'
    if (what.do === 'go_on') {
      const place = steps.find(what.step)
      if (place?.step?.kind !== 'wait') return `The step "${what.step}" waits for no time and no event.`
      const { step, runId, key } = place
      let brings: Json = null
      if (step.event !== undefined) {
        const takes = step.output ?? NOTHING
        const given = what.files ?? []
        if (given.length > 0 && !this.options.files.isOn(areaId)) return TAKES_NO_FILES
        try {
          const fitted = fitAnswer(takes, withPlaces(takes, what.brings, given))
          if (!fitted.ok) return `The event does not bring what the step takes from it: ${placesOf(fitted.problems)}`
          const { value, ofRun } = await bringIn(this.options.files, { areaId, shape: takes, value: fitted.value as JsonObject, given, fetch })
          if (ofRun.length > 0) await this.options.store.inArea(areaId, (tx) => giveFilesToRun(tx, ofRun, { runId, caseId }), 'tries.files')
          brings = await lookAtEvent(content, { areaId, caseId }, takes, value)
        } catch (error) {
          if (error instanceof FileNotTaken) return error.message
          throw error
        }
      }
      const answer = await engine.signal({ runId, name: step.event === undefined ? goOnSignal(key) : eventSignal(key), signalId: `go-on:${key}:${number}`, value: brings })
      return answer === 'run_over' ? 'This run is over.' : null
    }
    if (!steps.hasAsked(what.ask)) return 'This try has not asked that.'
    if (what.do === 'answer') {
      const filled: Record<string, unknown> = { ...what.answer }
      if (what.files?.length && !this.options.files.isOn(areaId)) return TAKES_NO_FILES
      for (const given of what.files ?? []) {
        try {
          const file = await fileOfAnswer(given, fetch)
          const added = await questions.addFile({ areaId, questionId: what.ask, person: TESTERS[0], ...file })
          if (added.kind === 'late') return LATE_QUESTION
          if (added.kind === 'refused') return `"${file.field}": ${added.problem.message}`
          filled[file.field] = added.file.id
        } catch (error) {
          if (error instanceof FileNotTaken) return error.message
          throw error
        }
      }
      const answer = await questions.answer({ areaId, questionId: what.ask, person: TESTERS[0], answer: filled as Json })
      return answer.kind === 'refused' ? wordsOf(answer.problem) : answer.kind === 'late' ? LATE_QUESTION : null
    }
    // the second yes is that of the second person. The same yes that comes again stays that of the first
    const before = testers.get(what.ask) ?? []
    if (!before.includes(number)) testers.set(what.ask, [...before, number])
    const person = TESTERS[Math.min(testers.get(what.ask)!.indexOf(number), TESTERS.length - 1)]!
    const answer = await approvals.decide({ areaId, approvalId: what.ask, person, answer: what.answer, reason: what.reason })
    return answer.kind === 'refused' ? answer.problem.message : answer.kind === 'late' ? 'This approval is not open any more.' : null
  }

  // --- What nobody waits for any more -----------------------------------------------------------------------------------------------------

  /** Ends tries that no program watches any more, because Studio took the order back while none was there. Gives how many. */
  async endLeft(): Promise<number> {
    const { store, clock } = this.options
    let ended = 0
    for (const { id: areaId } of this.options.areas) {
      const now = clock.now()
      const mine = [...this.watched].flatMap(([runId, area]) => (area === areaId ? [runId] : []))
      const left = await store.inArea(areaId, async (tx) => {
        await keepTries(tx, mine, new Date(now.getTime() + this.times.leftMs))
        return listLeftTries(tx, now)
      }, 'tries.left')
      for (const runId of left) if (await this.cancel({ areaId, runId }, 'Nobody in Studio waits for this try any more.')) ended++
    }
    return ended
  }

  /** Deletes what people typed into tries that are older than 30 days, and what came of it. Gives how many. */
  async deleteOld(): Promise<number> {
    const { store, clock, keys, areas } = this.options
    const before = new Date(clock.now().getTime() - this.times.keepMs)
    let count = 0
    for (const { id: areaId } of areas) {
      for (const { caseId, openRun } of await store.inArea(areaId, (tx) => listOldTries(tx, before), 'tries.old')) {
        if (openRun !== null) await this.cancel({ areaId, runId: openRun }, 'A try ends after 30 days at the latest.')
        try {
          await deletePersonalData({ store, clock, keys }, areaId, caseId, { actor: { kind: 'system' }, reason: 'A try of a draft is kept for 30 days.' })
          count++
        } catch (error) {
          // its run is ending just now, and the next call finds it
          if (!(error instanceof CaseIsOpen)) throw error
        }
      }
    }
    // and the names under which somebody talked with a draft
    await store.asAdministrator((tx) => forgetPlayedPeople(tx, PLAYED_WITH_NAME, before), 'tries.old')
    return count
  }
}

/**
 * For whom a try of a workflow, or of one of its steps alone, works: nobody, unless something in it says who the person is. Then it is somebody
 * made up who may start it by hand. One that only comes from an event or by the clock has nobody, as in the area.
 */
function starterOf(pkg: AgentPackage, workflow: string): PlayedPerson | null {
  const { triggers } = pkg.workflows[workflow]!
  const byHand = triggers.flatMap((one) => (one.kind === 'manual' ? [one] : []))
  if (triggers.length > 0 && byHand.length === 0) return null
  if (!checkedWorkflow(pkg, workflow).namesPerson && !personNeedOf(pkg, workflow)?.named) return null
  const roles = byHand.flatMap(({ open_to: to = [] }) => to.map(whoOf)).filter((role) => !role.includes(':'))
  // a start that says nobody is for the operators of the area
  return playedPerson(roles.length > 0 ? [...new Set(roles)] : ['operator'])
}

/**
 * The pinned answers of a try, when all of them hold in this draft. One that begins in the middle has the results of the steps before from the
 * earlier try, and does the step with which it begins, so these have no pin in it.
 */
function pinsOf(pkg: AgentPackage, { start, from, pins }: TryOrder): Pins | undefined {
  const workflow = 'workflow' in start ? start.workflow : null
  const without = new Set<string>()
  if (workflow !== null && from) {
    without.add(from.step)
    walkSteps({ steps: checkedWorkflow(pkg, workflow).notAfter(from.step) ?? [] }, ({ id }) => void without.add(id))
  }
  const steps = pins!.steps.filter(({ step }) => !without.has(step.split(/[/>]/)[0]!))
  const { reads } = pins!
  const refuse = (words: string) => new OrderFailed('input_refused', words)
  let bytes = 0
  for (const pin of [...steps, ...reads]) {
    const what = 'read' in pin ? `The pinned answer of the read "${pin.read}"` : `The pinned answer of the step "${pin.step}"`
    const problem = problemOfPin(pkg, workflow, pin)
    if (problem) throw refuse(`${what} cannot be used: ${whyNotPinned(problem)} Take the pin out, or pin another answer.`)
    const size = Buffer.byteLength(JSON.stringify(pin.output))
    if (size > PIN_LIMITS.bytes) throw refuse(`${what} is too large: at most ${PIN_LIMITS.bytes / 1024} KB can be pinned.`)
    bytes += size
  }
  if (bytes > PIN_LIMITS.allBytes) throw refuse(`The pinned answers are too large: all of them together can have at most ${PIN_LIMITS.allBytes / 1024 / 1024} MB.`)
  if (steps.length + reads.length === 0) return undefined
  return { steps: Object.fromEntries(steps.map(({ step, output }) => [step, output])), reads: Object.fromEntries(reads.map(({ read, output }) => [read, output])) }
}
/** All tries of an area share their turns, so that they do not hold up its real work. */
const triesOf = (areaId: string): string => `${areaId} tries`

const whyNotPinned = (problem: PinProblem): string => {
  switch (problem.why) {
    case 'gone':
      return 'the draft does not have it.'
    case 'changes':
      return 'it changes something, or gives nothing.'
    case 'documents':
      return 'the sources of its documents stand beside it.'
    case 'file':
      return 'a file is in it.'
    case 'shape':
      return `it does not fit any more. ${placesOf(problem.problems)}`
  }
}

const nameOf = (start: TryOrder['start']): string =>
  'call' in start ? `${start.call.kind} "${start.call.id}"` : 'agent' in start ? `agent "${start.agent}"` : 'step' in start ? `step with code "${start.step.step}" in the workflow "${start.step.workflow}"` : `workflow "${start.workflow}"`

type Checked = (value: unknown, files: readonly StudioLinkFile[] | undefined, form: ObjectData, what: string) => Promise<Pick<RunStart, 'content'> & { input: JsonObject }>

const TAKES_NO_FILES = 'The settings of this area do not take files yet.'
const LATE_QUESTION = 'This question is not open any more.'
const MOST_PLACES = 5
/** A refusal, with the fields of the form that it is about. */
function wordsOf({ message, details }: Problem): string {
  const { problems: fields = [] } = (details ?? {}) as unknown as { problems?: AnswerProblem[] }
  return [message, ...fields.slice(0, MOST_PLACES).map(({ field, message }) => `"${field}": ${message}`)].join(' ')
}
const placesOf = (problems: readonly DataProblem[]): string => problems.slice(0, MOST_PLACES).map(({ message }) => message).join(' ')

/** Steps with long values do not all fit into one message. At least one part, because what the person said is answered with it. */
function* partsOf(steps: readonly TryStep[]): Generator<TryProgress['steps']> {
  let part: TryStep[] = []
  let size = 0
  for (const step of steps) {
    const bytes = Buffer.byteLength(JSON.stringify(step))
    if (part.length > 0 && (size + bytes > MESSAGE_BYTES || part.length === TRY_LIMITS.steps)) {
      yield part
      part = []
      size = 0
    }
    part.push(step)
    size += bytes
  }
  yield part
}

