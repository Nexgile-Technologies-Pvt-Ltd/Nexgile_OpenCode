/**
 * Runs a draft that somebody in Studio tries (STU-10): one run, in an area that the settings mark as one for tests. docs/agents/try-a-draft.md
 * says what holds for it.
 *
 * - The files are not signed, so nothing but this one run uses them, and it reaches only connections that the settings mark for tests: the
 *   gateway asks before every call (`gateway/systems.ts`).
 * - The run has a case of its own. Two tries never count as the same piece of work, and what a person typed goes with the case after 30 days.
 * - Approvals and questions go to made-up people (`people/testers.ts`), and the person who tries it answers for them.
 */
import { type AgentPackage, checkData, type DataProblem, fitData, type ObjectData, type Step, walkSteps } from '@nexgile/agent-spec/schema'
import { PIN_LIMITS, type PinProblem, problemOfPin, type StudioLinkFile, type StudioLinkOrder, TRY_LIMITS, type TryProgress, type TryResult, TrySaid, type TryStep } from '@nexgile/agent-spec/studio-link'
import { whyInputHeld } from '../agent-step/index.ts'
import { type BudgetDesk, OverBudget, toldOf } from '../budgets/index.ts'
import { saysSomething } from '../content-checks/note.ts'
import type { StoredPolicies } from '../content-checks/stored-policies.ts'
import { pause } from '../clock/index.ts'
import type { Approvals, Clock, ContentChecks, Decimal, DurableEngine, Json, JsonObject, Problem, Questions } from '../contracts/index.ts'
import { type CancelRequest, checkedWorkflow, eventSignal, goOnSignal, inputOf, lookAtEvent, type Pins, PROGRAM, type RunStart } from '../interpreter/index.ts'
import { type AnswerProblem, type PostgresQuestions, TESTERS } from '../people/index.ts'
import { CaseIsOpen, type DeletionOptions, deletePersonalData } from '../record/index.ts'
import { connectionsOf, problemsInArchive, sayProblem } from '../releases/index.ts'
import { folderOf, openByDigest } from '../releases/releases.ts'
import { addRelease, addRun, addTryCase, type AreaTx, findReleaseByDigest, forgetHiddenValues, getRun, giveFilesToRun, isTryCase, type Kept, keepTries, listLeftTries, listOldTries, listTryWorlds, putPerson, type RunRow, sha256, shareTryWorlds, type Store } from '../store/index.ts'
import { OrderFailed, OrderLeft, type OrderInput, type OrderRunner } from '../studio-link/orders.ts'
import { runStart } from '../triggers/starts.ts'
import { aloneId, aloneStepId, asTried, draftDigest } from './draft.ts'
import { bringIn, type FetchKept, fileOfAnswer, FileNotTaken, type TryFiles, withPlaces } from './given-files.ts'
import { TrySteps, type StepsOptions, shown } from './steps.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

export const TRY_TIMES = {
  /** Between two looks at a try, as long as something happens, and when nothing does. */
  lookMs: 250,
  slowMs: 1_500,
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
  clock: Clock
  /** The areas of the settings that are for tests, with the roles of their models. */
  areas: ReadonlyArray<{ id: string; forTests: boolean; models: readonly string[] }>
  /** The budgets of the areas (ORG-2): a try costs what a run costs. Left out: no area has one. */
  budgets?: BudgetDesk
  cancel(request: CancelRequest): Promise<boolean>
}

type TryOrder = Extract<StudioLinkOrder, { do: 'try' }>
interface Begun {
  areaId: string
  runId: string
  caseId: string
  workflow: string
  pkg: AgentPackage
  pins: Pins | undefined
}

const STUDIO = { kind: 'api', id: 'studio' } as const
const NOTHING: ObjectData = { type: 'object', properties: {} }
/** What stands beside the steps in one message. */
const MESSAGE_BYTES = TRY_LIMITS.progressBytes - 1024 * 1024
const OVER: ReadonlySet<string> = new Set(['done', 'failed', 'overdue', 'canceled'])

export class Tries {
  private readonly times: TryTimes
  /** The runs that this program watches, by their area. */
  private readonly watched = new Map<string, string>()

  constructor(
    private readonly options: TriesOptions,
    times: Partial<TryTimes> = {},
  ) {
    this.times = { ...TRY_TIMES, ...times }
  }

  /** The runner of the orders `try`. It gives how the run ended (`TryResult`), after it has told every step. */
  readonly run: OrderRunner<'try'> = async (input) => {
    const begun = await this.begin(input.order, input.archive, input.file)
    this.watched.set(begun.runId, begun.areaId)
    try {
      return await this.watch(begun, input)
    } catch (error) {
      // this program ends, and the next one goes on with it. In every other case nobody waits for it any more
      if (!(error instanceof OrderLeft) && !input.leaving.aborted) await this.cancel(begun, 'The person who tried it stopped it.')
      throw error
    } finally {
      this.watched.delete(begun.runId)
    }
  }

  private async watch(begun: Begun, { file, said, tell, stopped, closing, leaving }: OrderInput<'try'>): Promise<TryResult> {
    const { clock } = this.options
    const { lookMs, slowMs, longestMs } = this.times
    const { areaId, runId, workflow, pkg, pins } = begun
    const steps = new TrySteps(this.options, pkg, { areaId, runId, workflow, ...(pins && { pins: { steps: new Set(Object.keys(pins.steps)), reads: new Set(Object.keys(pins.reads)) } }) })
    const testers = new Map<string, number[]>()
    const ended = AbortSignal.any([stopped, closing, leaving])
    for (let wait = lookMs; ; ) {
      stopped.throwIfAborted()
      if (ended.aborted) throw new OrderLeft('Another program goes on with this try.')
      const heard = []
      for (const { number, what } of said.take()) heard.push({ number, problem: await this.hear(begun, steps, testers, number, what, file) })
      const { run, costUsd, steps: news } = await steps.news()
      const isNew = news.length > 0 || heard.length > 0
      if (isNew) for (const part of partsOf(news)) await tell({ steps: part, said: heard.splice(0), costUsd })
      if (OVER.has(run.state)) return this.resultOf(areaId, run, costUsd)
      if (clock.now().getTime() - run.createdAt.getTime() > longestMs) {
        await this.cancel(begun, 'Nobody ended this try within a day.')
        continue
      }
      wait = isNew ? lookMs : Math.min(wait * 1.5, slowMs)
      await Promise.race([pause(clock, wait, ended).catch(() => {}), said.come()])
    }
  }

  private async resultOf(areaId: string, run: RunRow, costUsd: Decimal): Promise<TryResult> {
    const { error, output } = run
    return {
      state: run.state as TryResult['state'],
      output: output === undefined ? null : shown((await this.options.store.load(areaId, output)) as Json, TRY_LIMITS.valueBytes),
      problem: error && { code: error.code.slice(0, 100), message: error.message.slice(0, TRY_LIMITS.text), step: error.step === undefined || error.step.startsWith('@') ? null : error.step },
      costUsd, startedAt: run.createdAt.toISOString(), endedAt: run.endedAt!.toISOString(),
    }
  }

  private cancel({ areaId, runId }: Pick<Begun, 'areaId' | 'runId'>, reason: string): Promise<boolean> {
    return this.options.cancel({ areaId, runId, parentRunId: null, reason })
  }

  // --- Begin ------------------------------------------------------------------------------------------------------------------------------

  /** The run of this order: the one that is there, or a new one. */
  private async begin(order: TryOrder, archive: Uint8Array, fetch: FetchKept): Promise<Begun> {
    const { store, engine, clock, areas, content, rules } = this.options
    const { id: runId, area: areaId, start, model } = order
    const area = areas.find(({ id }) => id === areaId)
    // `studio-link/orders.ts` has asked the same. A draft that nobody signed is worth a second look
    if (!area?.forTests) throw new OrderFailed('area_not_for_tests', `The area "${areaId}" is not marked for tests.`)
    const opened = await openByDigest(archive)
    if (!opened.ok) throw new OrderFailed('package_refused', opened.message)
    const pkg = asTried(opened.model)
    const workflow = 'agent' in start ? aloneId(start.agent) : 'step' in start ? aloneStepId(start.step.workflow, start.step.step) : start.workflow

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
    const [problem] = await problemsInArchive(archive)
    if (problem) throw new OrderFailed('package_refused', `The check of the package finds an error: ${sayProblem(problem)}`)
    if (!Object.hasOwn(pkg.workflows, workflow)) throw new OrderFailed('package_refused', `The draft has no ${nameOf(start)}.`)
    if (model !== undefined && !area.models.includes(model)) throw new OrderFailed('input_refused', `The settings of the Runtime name no model "${model}" for the area "${areaId}".`)

    const at = there?.createdAt ?? clock.now()
    const digest = draftDigest(opened.digest)
    await rules?.knows(areaId, digest, pkg)
    const checked: Checked = async (given, files = [], form, what) => {
      const refuse = (words: string) => new OrderFailed('input_refused', `${what} ${words}`)
      if (files.length > 0 && !this.options.files.isOn(areaId)) throw refuse(`has a file, and the settings of the area "${areaId}" do not take files yet.`)
      // what stands in a file is looked at when an agent reads it
      const value = withPlaces(form, given, files)
      const wrong = checkData(form, value)
      if (wrong.length > 0) throw refuse(`does not fit: ${placesOf(wrong)}`)
      const { value: input, ...note } = await content.check({ areaId, caseId, release: digest, place: 'input', value })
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
      const from = order.from && { runId: order.from.order, step: order.from.step, ...(ofStep && { input: ofStep.value }) }
      if (!there) {
        const kept = await store.keep(areaId, `runs/${runId}`, whole)
        await this.write(begun, { archive, digest, version: opened.model.manifest.version, format: opened.model.manifest.format, caseId, earlierCase: goesOn?.caseId, input: kept, files, at })
      } else await store.inArea(areaId, (tx) => giveFilesToRun(tx, files, { runId, caseId }), 'tries.files')
      const trial = { ...(model !== undefined && { model }), ...(from && { from }), ...(pins && { pins }) }
      const input: RunStart = { ...runStart({ areaId, runId, caseId, workflow, releaseDigest: digest, startedBy: STUDIO, forPerson: null, ...first, input: whole, createdAt: at }), trial }
      await engine.start({ runId, program: PROGRAM, input: input as unknown as Json })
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
    const form = inputOf(pkg, step)
    if (!form) throw new OrderFailed('input_refused', `The step "${id}" takes no input of its own.`)
    return { caseId, input: { form, value: (await checked(input, files, form, `The input of the step "${id}"`)).input } }
  }

  /** The files of the draft, the case, the run and the people who answer for it, all at once. */
  private async write({ areaId, runId, workflow, pkg }: Begun, { archive, digest, version, format, caseId, earlierCase, input, files, at }: { archive: Uint8Array; digest: string; version: string; format: string; caseId: string; earlierCase: string | undefined; input: Kept; files: Array<{ id: string; field: string }>; at: Date }): Promise<void> {
    const { store, budgets } = this.options
    const deadlineAt = new Date(at.getTime() + checkedWorkflow(pkg, workflow).deadlineMs)
    const there = await budgets?.ready(areaId)
    const sum = sha256(archive)
    const name = pkg.manifest.name
    await store.asAdministrator(async (tx) => {
      for (const [index, id] of TESTERS.entries()) await putPerson(tx, { id, issuer: 'nexgile', subject: id, email: null, name: `Tester ${index + 1}`, at })
    }, 'tries.testers')
    const known = await store.inArea(areaId, (tx) => findReleaseByDigest(tx, digest), 'tries.draft')
    const releaseId = known?.id ?? Bun.randomUUIDv7()
    // the same draft can come as other bytes, from a Studio that packs in another way
    if (!known) await store.objects.put(folderOf(areaId, releaseId) + sum, archive)
    const used = await store.inArea(areaId, async (tx: AreaTx) => {
      const added = await addRelease(tx, {
        id: releaseId, package: name, version: `${version}+draft.${digest.slice(0, 16)}`, digest, format, signer: 'draft', signedAt: at, statement: {}, archive: { digest: sum, size: archive.length },
        needsConnections: connectionsOf(pkg), keyIds: [], installedBy: 'studio', installedAt: at, isDraft: true,
      })
      const draft = added.isAdded ? releaseId : added.there.id
      // two programs that got the same order: the run is there already, and it is the same
      if (await addTryCase(tx, { package: name, workflow, key: `try ${runId}`, caseId, runId, until: new Date(at.getTime() + this.times.leftMs), at, fromTry: earlierCase })) {
        if (earlierCase !== undefined) await shareTryWorlds(tx, { from: earlierCase, to: caseId })
        await addRun(tx, { id: runId, caseId, releaseId: draft, package: name, workflow, state: 'queued', startedBy: STUDIO, isTest: true, input, at, deadlineAt })
        await giveFilesToRun(tx, files, { runId, caseId })
        // the person who tries it sits there: it does not wait in a line
        const may = await budgets?.enter(tx, { runId, pkg, workflow, personId: null, accessKey: null, at, until: deadlineAt }, { mayWait: false })
        if (may?.kind === 'refused') throw new OverBudget(may.stop)
      }
      return draft
    }, 'tries.begin').catch(async (error: unknown) => {
      if (!(error instanceof OverBudget)) throw error
      if (!known) await store.objects.deleteUnder(folderOf(areaId, releaseId))
      await store.objects.deleteUnder(`${areaId}/runs/${runId}/`)
      await budgets!.noteRefused(areaId, error.stop)
      throw new OrderFailed('could_not_run', toldOf(error.stop, { timeZone: there!.timeZone, does: 'refused' }).message)
    })
    if (used !== releaseId) await store.objects.deleteUnder(folderOf(areaId, releaseId))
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
          const fitted = fitData(takes, withPlaces(takes, what.brings, given))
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
    return count
  }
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
  'agent' in start ? `agent "${start.agent}"` : 'step' in start ? `step with code "${start.step.step}" in the workflow "${start.step.workflow}"` : `workflow "${start.workflow}"`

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

