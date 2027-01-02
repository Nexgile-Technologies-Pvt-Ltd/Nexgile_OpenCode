/** What each kind of step does. `workflow-run.ts` has done its `when` before, and does its `on_failure` after. */
import {
  type ActionStep, type AgentPackage, type AgentStep, type AskStep, checkData, type ChooseStep, type CodeStep, type DataSchema, type DataStep, type EachStep, type EndStep, filePath, formDetails, formShape, itemsOfKept, type ObjectData, type ParallelStep, type ReadStep,
  type RepeatStep, type RememberStep, REMEMBER_WAYS, type Retry, type RuleStep, type ScriptStep, type Step, type TemplateKind, USUAL_SCRIPT_LIMITS, VALUE_LIMIT, type WaitStep, type WorkflowStep, type WriteFileStep, kindOfTemplate, kindToWrite, wayOfWriting, fitAnswer,
} from '@nexgile/agent-spec/schema'
import { behindResult, calculateResults, resultPlaces, resultsOfFiles, type Calculated, type Calculation, type ResultPath, type RowsRead, type RowsWanted } from '@nexgile/agent-spec/data-step'
import { hashKeysIn, opensText, sizeOf } from '@nexgile/agent-spec/expr'
import { isYes } from '@nexgile/agent-spec/mails'
import { evaluateRule } from '@nexgile/agent-spec/tables'
import { type AgentStepRequest, type AgentStepResult, type AnswerReader, type ChatAnswer, memoryProblem, personalReadsOf, proposeAfter, rulesOfPage, runAgentStep, TO_REPAIR, type ToRepair } from '../agent-step/index.ts'
import { harmDesk } from '../content-checks/harm/desk.ts'
import { heldHarms } from '../content-checks/harm/held.ts'
import { answerOf, inputFile, ownErrors, programOf, runCode, takenFrom } from '../code/index.ts'
import { markOf } from '../content-checks/opened.ts'
import { notPutBack } from '../content-checks/signs.ts'
import { KINDS_FOR_WORK, morningSignal, waitsUntilThen, type ActionRequest, approvalSignal, busyPauseMs, type HarmFinding, type Json, type JsonObject, isBusy, longestBusyMs, NotNow, type Problem, type Question, type QuestionFieldDetails, questionSignal, type RunEvent, workerSignal, type OpenedMark } from '../contracts/index.ts'
import { notForTests } from '../tries/not-for-tests.ts'
import { inputDigest, spelled } from '../ledger/key.ts'
import { startOfDay } from '../ledger/window.ts'
import type { AskedWords } from '../people/asked-words.ts'
import { formProblem } from '../people/form.ts'
import { type AnswerLengths, answerUntil } from '../work-time/index.ts'
import { untilContinued } from '../stops/index.ts'
import { withDeeds } from './deeds.ts'
import { agentRequest, askedByRules, type AskedByRules, earlier, later, mayGoAgain, mustFit, pinnedReads, untilOf } from './attempts.ts'
import { budgetsOver, sharedBudgets } from './budgets.ts'
import { subjectOf } from './case-name.ts'
import { type ChatBefore, type ChatHistory, type ChatTurn, type ChatTurns, chatTurnOf, historyOf } from './chat-turn.ts'
import { lengthOf } from './checked.ts'
import { holdsSigns, knownValues, signOpened } from './hidden.ts'
import { openedByValues } from './opened-results.ts'
import { stopThatCounts } from './next.ts'
import { aboveOther, asksOther, broughtByOther, failedThere, isOther, lookedAtByOther, MOST_LEVELS, nameOfCalled, otherFor, tooDeep, whenThereIsRoom } from './others.ts'
import { notReadable, placeOf, StepProblem } from './problems.ts'
import { readAgain } from './read-again.ts'
import { personDecided, ruleDecidedBy, whyNotVariant } from './rule-decided.ts'
import { classify, improve, rank } from './scores.ts'
import { computer } from './computers.ts'
import { sentLater } from './sent-later.ts'
import { keepInKnowledge } from './keeping.ts'
import { workbench } from './workbenches.ts'
import { plan } from './plans.ts'
import { protect } from './protecting.ts'
import { tooLarge } from './size.ts'
import { eventSignal, goOnSignal, runSignal, type RunStart, type TrySupport } from './services.ts'
import { fileIdsIn } from '../files/index.ts'
import type { FileRow } from '../store/index.ts'
import type { FileSource, FileWritten, NotWritten } from '../written-files/index.ts'
import {
  type Back, broughtBy, type Done, type Failed, type Frame, hasActed, InsideFailed, ITEM, leftOut, type ListEnd, newStretch, OVERDUE, passedIn, type Read, together, type Tries,
  type Work,
} from './work.ts'
import { lookedAtEvent } from './told-event.ts'
import { placeInLoops, type WorkflowRun, writeNote } from './workflow-run.ts'

/** The longest time of one attempt when the package names none. */
const ATTEMPT_MS = 600_000
/** Our own time limit comes first; the one of the engine is for a call that does not listen. */
const GRACE_MS = 30_000
/** Of a call of a function, before the run waits for its end in the engine: `Functions.call` waits for a shorter time. With it, that somebody looks into the files that the function made. */
const ROUND_MS = 90_000 + 5 * 60_000
/** How often people may be asked for one action, for example when the data changed after each approval, or when the access of a person ends again each time. */
const MOST_APPROVALS = 5
/** How long a person has for a rule that a person decides, because a rule names no time. */
const RULE_ANSWER_MS = 2 * 86_400_000
/** A step that calculates lets the other runs of this program go on after this time. */
const TURN_MS = 20
/** The items that a problem names. The output has all of them. */
const NAMED_ITEMS = 20

const KINDS: { [Kind in Step['kind']]: (run: WorkflowRun, work: Work<Extract<Step, { kind: Kind }>>) => Promise<Done> } = {
  agent, read: callSystem, action: callSystem, rule, ask, choose, parallel, each, repeat, wait, data, script, 'write-file': writeFile, code, classify, rank, improve, plan, computer, workbench, remember, 'keep-in-knowledge': keepInKnowledge, protect, workflow, end,
}
export const doStep = (run: WorkflowRun, work: Work): Promise<Done> => KINDS[work.step.kind](run, work as never)

// --- What a workflow keeps for its next run ------------------------------------------------------------------------------------------------

/** Looks at one value that the workflow keeps, or changes it. Runs at the same moment do it one after the other, and the same step of a run once. */
async function remember(run: WorkflowRun, work: Work<RememberStep>): Promise<Done> {
  const { step, frame } = work
  const is = run.checked.workflow.kept![step.name]!
  const way = REMEMBER_WAYS.find(one => step[one] !== undefined)!
  const item = itemsOfKept(is)
  const isWhole = (way === 'look' || way === 'forget') && step[way] === true
  const key = run.keyOfKept(step.name, step, frame)
  const value: Read<Json> = isWhole ? { value: true, rests: [] } : run.given(step, frame, way, way === 'set' ? is.schema : way === 'add' ? undefined : (item ?? undefined))
  const onlyIf: Read<Json> | null = step.only_if === undefined ? null : run.given(step, frame, 'only_if', is.schema)
  const wrong = [key, value, ...(onlyIf ? [onlyIf] : [])].find(read => 'problem' in read)
  if (wrong) return run.refuse(work, (wrong as { problem: StepProblem }).problem)
  const { rests } = { rests: together(...[key, value, ...(onlyIf ? [onlyIf] : [])].map(read => (read as { rests: readonly string[] }).rests)) }
  const said = { key: (key as { value: string | null }).value, value: (value as { value: Json }).value, ...(onlyIf && { onlyIf: (onlyIf as { value: Json }).value }) }
  const input: JsonObject = { name: step.name, ...(said.key !== null && { key: said.key }), [way]: said.value, ...(onlyIf && { only_if: said.onlyIf! }) }
  const done = await run.first(work, { value: input, rests }, async signal => {
    const result = await run.services.kept.change(run.keptPlace, { name: step.name, is, key: said.key }, {
      way, value: said.value, ...(onlyIf && { onlyIf: said.onlyIf! }), keepMs: lengthOf(is.keep), observationIds: rests, personalReads: personalReadsOf(run.checked.pkg),
      // a run that goes back comes with the same step and perhaps with another value: that one is new
      requestKey: `${placeInLoops(step, frame)} ${inputDigest(input).slice(0, 16)}`,
    })
    if ('refused' in result) throw new StepProblem(result.refused, result.says)
    // the rules of the area can hide something by now that they let through when another run kept it
    const output = await run.looked(work, 'from_outside', result.output, signal)
    return run.writeDone(work, output, rests)
  })
  if (done === null) return OVERDUE
  if (way !== 'look') hasActed(step.id, frame.stretch)
  return { kind: 'done', ...done.value }
}

// --- What touches the world outside -------------------------------------------------------------------------------------------------------

const triesOf = (retry: Retry | undefined, timeoutMs: number): Tries => ({ attempts: retry?.attempts ?? 1, timeoutMs: timeoutMs + GRACE_MS, ...(retry && { waitMs: lengthOf(retry.wait) }) })

/** A read or an action, through the gateway. While a person has to approve it, or to connect their account, the run waits in the engine. */
async function callSystem(run: WorkflowRun, work: Work<ReadStep | ActionStep>): Promise<Done> {
  const { step, name, frame } = work
  const { gateway, journal } = run.services
  const isAction = step.kind === 'action'
  const tool = isAction ? ({ kind: 'action', id: step.action } as const) : ({ kind: 'read', id: step.read } as const)
  const input = run.input(work, (isAction ? run.checked.pkg.actions[tool.id] : run.checked.pkg.reads[tool.id])!.input)
  const timeoutMs = step.timeout === undefined ? ATTEMPT_MS : lengthOf(step.timeout)
  const tries = triesOf(step.retry, timeoutMs)
  const tooLong = isAction
    ? { message: 'The action took too long. The ledger holds whether it happened.', again: false }
    : { message: 'The read took too long.', again: true }
  // the clock of the run goes on while it waits for a person, and the words of the input do not
  const written = isAction && 'value' in input ? run.written.of(input.value, new Date(frame.from)) : null
  let approval: { waiting: string; retries: number } | null = null
  let question: string | null = null
  for (let round = 0, times = 0, busy = 0, busyMs = 0; times <= MOST_APPROVALS; round++) {
    const pauseAfter = (code?: string): number => busyPauseMs(busy + 1, `${run.scope.runId}/${name.key}`, code)
    const act = async (signal: AbortSignal, nth: number): Promise<{ output: Json; rests: string[] } | { waiting: string; retries: number } | { connects: string } | { worker: string } | { busy: true | string } | { morning: string } | { anew: true } | { readAgain: string[]; over: string[]; message: string; retries: number }> => {
      const { value, rests } = input as Extract<typeof input, { value: unknown }>
      // somebody has answered: a system can take a minute, and nobody waits for a person meanwhile
      if (round > 0) await journal.stepWorks(run.scope, name)
      const byAi = isAction ? run.fieldsByAi(step) : []
      const request: ActionRequest = {
        scope: run.scope, requestKey: name.key, tool, input: value, agentId: null, forPerson: run.start.forPerson, observationIds: [...rests], ...run.seen(rests), ...(approval && { approvalId: approval.waiting }), ...pinnedReads(run.start),
        ...(run.ctx.retries > 0 && { retries: run.ctx.retries }), ...(nth > 1 && { nth }),
        ...(isAction && { waitsUntil: frame.deadline?.toISOString() ?? null, waitsForHour: frame.deadline?.toISOString() ?? null, ...(run.holdsAiText(step, frame, 'value', 'with') && { aiWords: true as const }), ...(byAi.length > 0 && { chosenByAi: byAi }), ...run.nowhereIn(tool.id, value), ...run.unreadIn(value), ...(written && { written }) }),
      }
      const result = await run.within(timeoutMs, signal, tooLong, inTime => gateway.act(request, inTime))
      switch (result.kind) {
        case 'done':
          return run.writeDone(work, result.output, isAction ? rests : [...rests, result.receipt])
        case 'waiting':
          await journal.stepWaits(run.scope, name)
          return { waiting: result.approvalId, retries: run.ctx.retries }
        case 'needs_access':
          await journal.stepWaits(run.scope, name)
          return { connects: result.questionId }
        case 'needs_worker':
          await journal.stepWaits(run.scope, name)
          return { worker: result.waitId }
        case 'refused':
          // Somebody said no, and an operator lets the step go again: people are asked once more
          if (result.code === 'approval_refused' && approval && run.ctx.retries > approval.retries) return { anew: true }
          // it would make a telephone ring at night. The run waits for the morning, and that is no failed attempt
          if (result.until !== undefined && waitsUntilThen(result.until, request.waitsForHour)) {
            await journal.stepWaits(run.scope, name)
            return { morning: result.until }
          }
          // A check could not be made, such as a database that is away: that is no answer about this action. And a stop that came between our
          // question and the gateway's is found when we ask again
          if (result.changed) {
            const way = run.wayBack(work, result.changed)
            if (way) return { ...way, message: result.message }
          }
          if (result.isAway) throw new NotNow(`[${result.code}] ${result.message}`)
          if (result.code === 'unavailable' || result.code === 'stopped') throw new Error(`[${result.code}] ${result.message}`)
          throw new StepProblem(result.code, result.message)
        case 'failed':
          // That a system takes no more calls for now says nothing about this case. It waits, and that is no failed attempt
          if (isBusy(result.code) && busyMs < longestBusyMs(result.code)) {
            await journal.stepWaits(run.scope, name, earlier(frame.deadline, later(run.services.clock.now(), pauseAfter(result.code))), result.code)
            return { busy: result.code }
          }
          throw new StepProblem(result.code, result.message, true)
        case 'unknown':
          throw new StepProblem('action_unknown', `Nobody knows whether it happened. A person has to look (attempt ${result.attemptId}).`)
      }
    }
    const begun = round === 0 ? await run.first(work, input, act, tries) : await run.begin(work, `${name.key}@approval-${round}`, act, tries)
    if (begun === null) return OVERDUE
    if ('output' in begun.value) {
      if (isAction) hasActed(step.id, frame.stretch)
      return { kind: 'done', ...begun.value }
    }
    if ('readAgain' in begun.value) return run.sendBack(work, begun.value)
    if ('busy' in begun.value) {
      // a run of an older version has kept no code
      const pauseMs = pauseAfter(begun.value.busy === true ? undefined : begun.value.busy)
      busy++
      busyMs += pauseMs
      await run.ctx.sleepUntil(earlier(frame.deadline, later(run.ctx.now(), pauseMs)))
      continue
    }
    if ('morning' in begun.value) {
      // it is before the end of the run. Whoever changes the rule meanwhile wakes it
      await run.ctx.waitFor(morningSignal(name.key), { until: new Date(begun.value.morning) })
      continue
    }
    if ('worker' in begun.value) {
      // no person is asked, so this may take as many rounds as it needs
      if ((await run.ctx.waitFor(workerSignal(begun.value.worker), untilOf(frame.deadline))).kind === 'deadline') return OVERDUE
      continue
    }
    if ('connects' in begun.value) {
      // The person connects their account. The request stays what it was, with an approval that was given already
      if (begun.value.connects !== question) times++
      question = begun.value.connects
      const connected = await run.ctx.waitFor(questionSignal(begun.value.connects), untilOf(frame.deadline))
      if (connected.kind === 'deadline') return OVERDUE
      continue
    }
    const before = approval?.waiting
    approval = 'waiting' in begun.value ? begun.value : null
    // Still the one that we waited for: the signal was wrong, and nobody was asked again
    if (approval === null) {
      times = 0
      continue
    }
    if (approval.waiting !== before) times++
    // What the person decided is read by the gateway and not taken from the signal: only the gateway may allow. Another step may wait for the
    // same approval: who asks for the same thing twice in a run asks the people once
    const answer = await run.ctx.waitFor(approvalSignal(approval.waiting), { ...untilOf(frame.deadline), as: name.key })
    if (answer.kind === 'deadline') return OVERDUE
  }
  return run.fails(`${name.key}@approvals`, new StepProblem('approval_refused', `People were asked ${MOST_APPROVALS} times, and it could still not start.`))
}

/** A function of the customer that reads or calculates. While no worker has it, or while it takes long, the run waits in the engine. */
async function code(run: WorkflowRun, work: Work<CodeStep>): Promise<Done> {
  const { step, name, frame } = work
  const { ctx, services: { functions, journal, content } } = run
  const input = run.input(work)
  const { connection, version } = step
  const { attempts = 1, waitMs } = triesOf(step.retry, 0)
  /** Attempts of the package that have failed, over all rounds. */
  let failures = 0
  let afterStop = false
  for (let round = 0; ; round++) {
    let failed = failures
    const comesBack = afterStop
    const act = async (signal: AbortSignal): Promise<{ output: Json; rests: string[] } | { waits: string; failures: number } | { stopId: string; failures: number }> => {
      const { value, rests } = input as Extract<typeof input, { value: unknown }>
      const { areaId, caseId } = run.scope
      if (run.start.trial && !(await run.services.tries?.isForTests(areaId, connection))) throw new StepProblem('no_access', notForTests(connection))
      const { value: sent, unknown } = await content.reveal({ areaId, caseId, value: (await run.looked(work, 'to_system', value, signal)) as JsonObject, kinds: KINDS_FOR_WORK })
      if (unknown[0]) throw new StepProblem('content_refused', notPutBack(unknown[0].sign))
      const result = await functions.call({
        scope: run.scope, requestKey: name.key, retries: ctx.retries, afterStop: comesBack, package: run.checked.pkg.manifest.name, workflow: run.start.workflow,
        connection, function: step.function, version, input: sent, output: step.output, timeoutMs: step.timeout === undefined ? ATTEMPT_MS : lengthOf(step.timeout),
      }, signal)
      switch (result.kind) {
        case 'waiting':
          await journal.stepWaits(run.scope, name)
          return { waits: result.waitId, failures: failed }
        case 'stopped':
          return { stopId: result.stopId, failures: failed }
        case 'failed':
          failed++
          throw new StepProblem(result.code, await wordsOfFunction(run, result.message, value, signal), result.again)
        case 'done': {
          const output = fitAnswer(step.output, await run.keptFiles(work, connection, result, signal))
          if (!output.ok) throw new StepProblem('output', `The function "${step.function}" gave something else than the step says${placeOf(output.problems[0]!)}`)
          return run.writeDone(work, await run.looked(work, 'from_outside', output.value, signal, value), rests)
        }
      }
    }
    const tries = { attempts: attempts - failures, waitMs, timeoutMs: ROUND_MS }
    const begun = round === 0 ? await run.first(work, input, act, tries) : await run.begin(work, `${name.key}@worker-${round}`, act, tries)
    if (begun === null) return OVERDUE
    if ('output' in begun.value) return { kind: 'done', ...begun.value }
    failures = begun.value.failures
    afterStop = 'stopId' in begun.value
    if ('stopId' in begun.value) await untilContinued(ctx, begun.value.stopId, name.key, frame.deadline)
    else if ((await ctx.waitFor(workerSignal(begun.value.waits), untilOf(frame.deadline))).kind === 'deadline') return OVERDUE
  }
}

const MB = 1024 * 1024

/**
 * A script of the package in a sealed box (SBX-2). It changes nothing outside, so doing it twice gives the same. It works with the true values
 * of what the area hides, and hands on their signs. A mistake of the script comes again each time, so only a box that could not be had is
 * tried again.
 */
async function script(run: WorkflowRun, work: Work<ScriptStep>): Promise<Done> {
  const { step, name, frame } = work
  const { ctx, scope, start, services: { code: desk, content } } = run
  const { language, output } = step
  const text = run.checked.pkg[language][step.script]!
  const input = run.input(work, step.input)
  const begun = await run.first(work, input, async () => {
    if (!desk) throw new StepProblem('code_not_here', 'There is no sealed box on this server, and code never runs without one.')
    await mustFit(run, input, step.input, `the script "${step.script}"`)
    return { retries: ctx.retries }
  })
  if (begun === null) return OVERDUE
  const { value, rests } = input as Extract<typeof input, { value: unknown }>
  const { seconds, memory_mb } = { ...USUAL_SCRIPT_LIMITS, ...step.limits }
  const { attempts = 1, waitMs = 0 } = triesOf(step.retry, 0)
  let { retries } = begun.value
  for (let attempt = 1, failures = 0; ; attempt++) {
    const key = `${name.key}/box${attempt === 1 ? '' : `-${attempt}`}`
    const answer = await runCode(desk!, {
      ctx, scope, actor: { kind: 'workflow', id: start.workflow }, workflowId: start.workflow, agentId: null, step: name.key, key, writtenBy: 'people', language, program: programOf(language, text), files: [inputFile(value)],
      known: async () => {
        const known = await knownValues(content, scope, value, KINDS_FOR_WORK)
        return { files: [inputFile(known.value)], taken: files => takenFrom(files, output), said: errors => ownErrors(language, errors, { file: filePath(language, step.script), text }), hide: made => known.hide(made) }
      },
      // the one file is its result
      limits: { seconds, memory: memory_mb * MB, files: 1 }, until: frame.deadline,
    })
    if (answer.kind === 'refused' && answer.code === 'overdue') return OVERDUE
    const seen = retries
    const kept = await run.durable(`${key}@end`, async () => {
      const outcome = answerOf(answer, { script: step.script, language, text })
      if (outcome.ok) return run.writeDone(work, outcome.result, rests)
      const isWorthIt = outcome.again && failures + 1 < attempts
      // a person let this step go again: the script begins anew, because its last answer would only fail again
      if (isWorthIt || ctx.retries > seen) return { again: true, retries: ctx.retries, by: isWorthIt ? 'package' : 'person' }
      throw new StepProblem(outcome.problem.code, outcome.problem.message)
    })
    if ('output' in kept) return { kind: 'done', ...kept }
    retries = kept.retries
    if (kept.by === 'person') failures = 0
    else await ctx.sleepUntil(later(ctx.now(), waitMs * 2 ** failures++))
  }
}

/**
 * Writes a file of Word, Excel or PowerPoint, a text or a table out of data (FIL-4). No model takes part, and nothing leaves the company here. The
 * true values of what the area hides stand in the file. Its name has their signs, because names stand in the record.
 */
async function writeFile(run: WorkflowRun, work: Work<WriteFileStep>): Promise<Done> {
  const { step, name: { key }, frame } = work
  const { scope, start, checked: { pkg, workflow: { time_zone: timeZone } }, services: { writtenFiles, content, record } } = run
  const name = run.text(step, frame, 'name')
  const from = step.rows !== undefined ? 'rows' : step.value !== undefined ? 'value' : 'with'
  const data: Read<Json> = from === 'rows' ? run.expression(step, frame, 'rows') : from === 'value' ? run.given(step, frame, 'value', step.shape) : run.input(work)
  const input: Read<Json> = 'problem' in name ? name : 'problem' in data ? data : { value: { name: name.value, [from]: data.value }, rests: together(name.rests, data.rests) }
  /** It is in the record at once: a file stays when what comes after it fails. */
  const written = async (result: FileWritten | NotWritten, signal: AbortSignal): Promise<FileRow> => {
    if (result.kind === 'refused' && result.unfit) {
      const { file, name: called, misfits } = result.unfit
      await record.append({ scope, eventKey: `file.not_written:${key}:${file}`, actor: run.actor, event: { type: 'file.not_written', v: 1, step: key, file, name: called, misfits } })
      // the true values stand in what does not fit, and the message can name one of them
      throw new StepProblem(result.code, String(await run.looked(work, 'from_outside', result.message, signal)))
    }
    if (result.kind === 'refused') throw new StepProblem(result.code, result.message, result.again)
    const { id, name: called, type: mediaType, size, digest, lookedBy, version, template, madeFrom } = result.file
    await record.append({
      scope, eventKey: `file.written:${key}:${id}`, actor: run.actor,
      event: { type: 'file.written', v: 2, step: key, file: id, name: called, mediaType, size, digest: digest!, lookedBy, version: version!, isNew: result.isNew, template, madeFrom, drawn: null },
    })
    return result.file
  }
  const done = await run.first(work, input, async signal => {
    const { value, rests } = data as Extract<typeof data, { value: Json }>
    const title = (name as Extract<typeof name, { value: string }>).value
    const as = kindToWrite(step)
    if (!writtenFiles) throw new StepProblem('files_not_here', 'Files cannot be written on this server.')
    const { value: known, unknown } = await content.reveal({ areaId: scope.areaId, caseId: scope.caseId, value, kinds: KINDS_FOR_WORK })
    if (unknown[0]) throw new StepProblem('content_refused', notPutBack(unknown[0].sign))
    const type = from === 'rows' ? run.checked.partOf('expression', step, 'rows')!.checked.type : run.checked.partOf('value', step, from)?.type
    const by = { scope, by: { kind: 'workflow', id: start.workflow }, step: key } as const
    const own = await writtenFiles.write(by, {
      name: title, as: as === 'pdf' ? printedFrom(step) : as, template: step.template ?? null, ...withMark(value), ...(run.holdsAiText(step, frame, from === 'rows' ? 'expression' : 'value', from) && { words: 'part' }),
      order: { source: sourceOf(step, pkg, title, start.trial !== undefined), data: known, type: type ?? { kind: 'object', fields: {} }, ...(step.language !== undefined && { language: step.language }), timeZone },
    }, signal)
    let file = await written(own, signal)
    if (as === 'pdf') file = await written(await writtenFiles.print(by, { file, bytes: (own as Extract<typeof own, { bytes: Uint8Array }>).bytes, isTrial: start.trial !== undefined }, signal), signal)
    const output = { file: file.id, name: file.name, version: file.version!, ...(as === 'pdf' && { madeFrom: file.madeFrom! }) }
    return run.writeDone(work, output, together((name as Extract<typeof name, { value: string }>).rests, rests))
  }, triesOf(step.retry, ATTEMPT_MS))
  return done === null ? OVERDUE : { kind: 'done', ...done.value }
}

/** Only the work itself, and people with the right, get what a step has opened: also out of a file that was written with it. */
const withMark = (data: Json) => {
  const opened = markOf(data)
  return opened && { opened }
}

/** Of which kind the file is that a PDF is made of. */
const printedFrom = (step: WriteFileStep): TemplateKind => (step.template === undefined ? 'docx' : kindOfTemplate(step.template)!)

function sourceOf(step: WriteFileStep, pkg: AgentPackage, name: string, isTrial: boolean): FileSource {
  const as = kindToWrite(step)
  const html = step.html && { html: rulesOfPage(step.html, isTrial) }
  // whoever wrote the package wrote these words too
  const text = { as: as === 'pdf' ? 'docx' : (as as 'docx' | 'pptx' | 'md' | 'txt' | 'html'), name, isOurs: true, ...html }
  switch (wayOfWriting(step)!) {
    case 'template':
      return { way: 'template', kind: kindOfTemplate(step.template!)!, words: pkg.templates[step.template!]!, name, ...html }
    case 'content':
      return { way: 'content', text: step.content!, ...text }
    case 'blocks':
      return { way: 'blocks', blocks: step.blocks!, ...text }
    case 'rows':
      return { way: 'rows', as: as as 'xlsx' | 'csv' | 'html', name, ...(step.columns && { columns: step.columns }) }
    case 'value':
      return { way: 'value', as: as as 'json' | 'jsonl', shape: step.shape!, how: { ...(step.amounts && { amounts: step.amounts }), ...(step.layout && { layout: step.layout }) } }
  }
}

/** What a function says about its failure stands in the record and on pages, so it is looked at as everything from outside. */
async function wordsOfFunction(run: WorkflowRun, message: string, sent: Json, signal: AbortSignal): Promise<string> {
  const { areaId, caseId } = run.scope
  const { verdict, value } = await run.services.content.check({ areaId, caseId, place: 'from_outside', value: message, sent, about: { run: run.scope.runId, workflow: run.start.workflow } }, signal)
  return verdict === 'refuse' ? 'The words of the function are left out.' : value
}

/** An agent works on its task until it has an answer. Its models and its tools are durable steps of their own. */
async function agent(run: WorkflowRun, work: Work<AgentStep>): Promise<Done> {
  const turn = chatTurnOf(run.start)
  const reader = turn ? chatsOf(run).reader?.(run.scope) : undefined
  try {
    return await agentUntilDone(run, work, turn, reader)
  } finally {
    reader?.leaves()
  }
}

/** `turn`: in a conversation it works on what the person says, and nobody gives it an input. */
async function agentUntilDone(run: WorkflowRun, work: Work<AgentStep>, turn: ChatTurn | null, reader: AnswerReader | undefined): Promise<Done> {
  const { step, name, frame } = work
  const { ctx, services, scope, start } = run
  const { input: takes, chat } = run.checked.pkg.agents[step.agent]!
  const history = historyOf(chat)
  const input = turn ? { value: {}, rests: [] } : run.input(work, takes)
  const begun = await run.first(work, input, async (): Promise<{ retries: number; waitsForRepair: ToRepair[]; before: ChatBefore | null } & AskedByRules> => {
    if (turn) return { retries: ctx.retries, waitsForRepair: [], before: await withWriter(run, turn, history), ...(await askedByRules(run)) }
    await mustFit(run, input, takes, `the agent "${step.agent}"`)
    const problem = memoryProblem(run.checked.pkg, step.agent, (input as Extract<typeof input, { value: unknown }>).value)
    if (problem) throw new StepProblem('input', problem)
    return { retries: ctx.retries, waitsForRepair: [...TO_REPAIR], before: null, ...(await askedByRules(run, (input as Extract<typeof input, { value: unknown }>).value)) }
  })
  if (begun === null) return OVERDUE
  const { before } = begun.value
  const held = turn ? heldHarms(start.content) : []
  if (turn && held.length > 0) return { kind: 'done', ...(await run.durable(`${name.key}@area`, async () => run.writeDone(work, await answerOfArea(run, turn, held, 0), []))) }
  const { value } = input as Extract<typeof input, { value: unknown }>
  const rests = before?.observationIds ?? (input as Extract<typeof input, { value: unknown }>).rests
  const words = turn && before ? await readAgain(services.clock, () => chatsOf(run).words(scope, turn, before, { history, key: `${name.key}/older` })) : undefined
  if (words === null) return run.fails(`${name.key}@words`, new StepProblem('data_deleted', 'What was said in this conversation is deleted.'))
  const budgets = sharedBudgets(budgetsOver(start, run.checked.pkg, ctx.retries), run.checked.pkg, services.agents)
  // whoever tries the agent of a draft by talking to it sees what it was told
  const onAsked = turn && start.trial && services.tries ? (given: Parameters<TrySupport['keepTold']>[1]) => services.tries!.keepTold(scope, given) : undefined
  // the person hears that there is no answer, and says when to try again
  const waitsForModel = start.waitsForModels === true && !turn && !run.checked.answersFailureOf(step)
  // As it was when the step began: one that has failed for something under an older version does not wait for it now, because its run went on
  // after that. Nothing: it waited for no repair. `true`: a version that knew the first two
  const { waitsForRepair: toRepair } = begun.value as unknown as { waitsForRepair?: ToRepair[] | true }
  const waitsForRepair = !waitsForModel || !toRepair ? [] : toRepair === true ? TO_REPAIR.slice(0, 2) : toRepair
  let { retries, ...asks }: { retries: number } & AskedByRules = begun.value
  for (let attempt = 1, failures = 0; ; attempt++) {
    const key = attempt === 1 ? name.key : `${name.key}/attempt-${attempt}`
    const request = await withDeeds(run, work, agentRequest(run, step, key, value, rests, asks), turn)
    const { limits } = request.agent
    const activeMs = step.timeout === undefined ? limits.activeMs : Math.min(limits.activeMs, lengthOf(step.timeout))
    const asked: AgentStepRequest = { ...request, ...(!turn && sentLater(run, work, request)), asksOther: asksOther(run, work), ...(words && { chat: words.message, files: words.files, isWatched: true }), ...(reader && { reader }), ...(onAsked && { onAsked }), budgets, until: frame.deadline, allowed: run.allowed, waitsForModel, waitsForRepair, agent: { ...request.agent, limits: { ...limits, activeMs } } }
    const result = await runAgentStep(asked, { ctx, ...services })
    run.hasWritten(result)
    if (result.receipts.length > 0 || (result.kind === 'failed' && result.code === 'action_unknown')) hasActed(step.id, frame.stretch)
    if (result.kind === 'failed' && result.code === 'overdue') return OVERDUE
    if (result.kind === 'failed') failures++
    if (result.kind === 'failed' && result.code === 'not_wanted') {
      await run.durable(`${key}@stopped`, async () => {
        await chatsOf(run).answer(scope, turn!, { answer: null, tokens: result.use.tokens })
        await chatsOf(run).stopped?.(scope)
        return null
      })
    }
    const seen = retries
    const kept = await run.durable(`${key}@end`, async () => {
      // whoever has written it hears where help is, and not that something has failed. What a document or a system brought is not theirs
      const theirs = turn && result.kind === 'failed' ? (result.harms ?? []).filter(({ harm }) => start.content?.harms?.some((one) => one.harm === harm)) : []
      if (turn && theirs.length > 0) return run.writeDone(work, await answerOfArea(run, turn, theirs, result.use.tokens), [])
      // so does whoever has written about something else, or nothing that anybody understands (GRD-5): what the agent is there for
      if (turn && result.kind === 'failed' && result.says !== undefined)
        return run.writeDone(work, await chatsOf(run).answer(scope, turn, { answer: { text: result.says, sources: [], by: 'area', why: result.code as 'off_topic' | 'no_sense' }, tokens: result.use.tokens }), [])
      const said = turn && (await chatsOf(run).answer(scope, turn, { answer: result.kind === 'done' ? (result.output as unknown as ChatAnswer) : null, tokens: result.use.tokens }))
      if (result.kind === 'done') return run.writeDone(work, turn ? said! : result.output, result.observationIds)
      const isWorthIt = failures < (step.retry?.attempts ?? 1) && mayGoAgain(step.retry, result)
      // A person let this step go again: the agent begins anew, because its last answer would only fail again
      if (isWorthIt || ctx.retries > seen) return { again: true, retries: ctx.retries, by: isWorthIt ? 'package' : 'person', ...(await askedByRules(run, turn ? undefined : value)) }
      throw new StepProblem(result.code, result.attemptId === null ? result.message : `${result.message} (attempt ${result.attemptId})`)
    })
    if ('output' in kept) {
      // the answer stands and the person has it: what is worth keeping of the case is looked for afterwards
      if (result.kind === 'done') await proposeAfter(asked, result, { ctx, ...services })
      return { kind: 'done', ...kept }
    }
    ;({ retries, ...asks } = kept)
    if (kept.by === 'person') failures = 0
    else await ctx.sleepUntil(later(ctx.now(), lengthOf(step.retry!.wait) * 2 ** (failures - 1)))
  }
}

/** What was said before, and who writes when the agent may know that. An area that lets no name through leaves it out, and the answer goes on. */
async function withWriter(run: WorkflowRun, turn: ChatTurn, history: ChatHistory): Promise<ChatBefore> {
  const { services: { content }, scope } = run
  const { writer, ...before } = await chatsOf(run).before(scope, turn, history)
  if (!writer) return before
  const { value, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value: writer })
  await writeNote(run.start, run.services, run.actor, null, 'from_outside', note)
  return note.verdict === 'refuse' ? before : { ...before, writer: value as typeof writer }
}

/** The answer that the area has written, for whoever sent a text that can hurt somebody or got one (SAF-4). No model has seen the message then. */
async function answerOfArea(run: WorkflowRun, turn: ChatTurn, harms: readonly HarmFinding[], tokens: number): Promise<Json> {
  const { services: { harm = harmDesk() }, scope } = run
  // nothing of what was said before
  const said = await chatsOf(run).words(scope, turn, { turns: [], isCut: false, observationIds: [] }, { history: historyOf(undefined), key: `${turn.turn}/area` })
  if (said === null) throw new StepProblem('data_deleted', 'What was said in this conversation is deleted.')
  return chatsOf(run).answer(scope, turn, { answer: { text: harm.answer(scope.areaId, harms, said.message.text), sources: [], by: 'area' }, tokens })
}

function chatsOf({ services: { chats } }: WorkflowRun): ChatTurns {
  if (!chats) throw new StepProblem('cannot_run', 'Nobody can talk with an agent here.')
  return chats
}

/** A run of its own in the same case: with the same release, or with that of another package. */
async function workflow(run: WorkflowRun, work: Work<WorkflowStep>): Promise<Done> {
  const { step, name, frame } = work
  const { ctx, services, scope, start } = run
  const called = `"${nameOfCalled(step)}"`
  const takes = isOther(step) ? step.expects.input : run.checked.pkg.workflows[step.workflow]!.input
  const given = run.input(work, takes)
  const input: Read<JsonObject> = start.level >= MOST_LEVELS ? { problem: tooDeep(start) } : given
  const act = async (signal: AbortSignal): Promise<string> => {
    await mustFit(run, input, takes, `the workflow ${called}`)
    const { value } = input as Extract<typeof input, { value: unknown }>
    const budgets = budgetsOver(start, run.checked.pkg, ctx.retries)
    const parent = { ...start, budgets }
    // Its failure has an answer here, which must not come hours later
    if (run.checked.answersFailureOf(step)) delete parent.waitsForModels
    const words = Object.keys(step.with ?? {}).filter((field) => run.holdsAiText(step, frame, 'value', 'with', field))
    const asked = { key: name.key, workflow: step.workflow, ...(step.connections && { connections: step.connections }), rests: { input: [...restsOf(input)], because: [...frame.because], ...run.seen(together(restsOf(input), frame.because)), ...(words.length > 0 && { words }) } }
    let runId: string
    if (isOther(step)) {
      const { pkg, ...other } = await otherFor(run, { ...step, kind: 'workflow', id: step.workflow })
      const looked = await lookedAtByOther(run, work, { digest: other.digest, pkg }, { workflow: step.workflow, input: value }, signal)
      runId = await services.runs.start({
        ...asked, parent: { ...aboveOther(parent), budgets: sharedBudgets(budgets, run.checked.pkg, services.agents) }, input: looked.input, content: looked.content, other: { ...other, calledBy: run.checked.pkg.manifest.name },
        subject: await shownSubject(run, { pkg, digest: other.digest }, step.workflow, looked.input),
      })
    } else runId = await services.runs.start({ ...asked, parent, input: value, subject: await shownSubject(run, { pkg: run.checked.pkg }, step.workflow, value) })
    await services.journal.stepWaits(scope, name)
    return runId
  }
  const runId = await whenThereIsRoom<string>(run, work, async (again, asks) => (await (again === null ? run.first(work, input, signal => asks(() => act(signal))) : run.begin(work, again, signal => asks(() => act(signal)))))?.value ?? null, name.key)
  if (runId === null) return OVERDUE
  if (run.checked.acts(step)) hasActed(step.id, frame.stretch)
  work.innerRun = runId
  if ((await ctx.waitFor(runSignal(runId), untilOf(frame.deadline))).kind === 'deadline') return OVERDUE
  const done = await run.last(work, async (signal) => {
    // Read here and not taken from the signal: a person may have repaired that run since, and then lets this step go again
    const end = await services.runs.resultOf(scope.areaId, runId)
    if (end === null) throw new Error('The run has said that it is over, and it is open')
    if (end.result !== 'done') throw isOther(step) ? failedThere(called, runId, end) : new StepProblem(`run_${end.result}`, `The run ${runId} of ${called} ended as ${end.result}${end.problem ? `: ${end.problem.message}` : '.'}`)
    const output = isOther(step) ? await broughtByOther(run, work, step.expects.output, end.output, called, signal) : end.output
    return { output, rests: together(restsOf(input), end.observationIds) }
  })
  return done.kind === 'done' && run.checked.canStop(step) ? { ...done, passed: done.rests } : done
}

/** Lists and searches show it to people who may not see the values of a run, so there is none when it would show something that the area hides. */
async function shownSubject({ scope: { areaId, caseId }, services }: WorkflowRun, { pkg, digest }: { pkg: AgentPackage; /** Of another package, whose rules hold then. */ digest?: string }, workflow: string, input: JsonObject): Promise<string | null> {
  const subject = subjectOf(pkg, workflow, input)
  if (subject === null || holdsSigns(subject)) return null
  try {
    const { verdict, value } = await services.content.check({ areaId, caseId, ...(digest !== undefined && { release: digest }), place: 'input', value: subject, onlyHere: true })
    return verdict === 'pass' && value === subject ? subject : null
  } catch {
    // a check of the area that is away stops what it has to look at, and not a run for the sake of its name
    return null
  }
}

// --- What people decide -------------------------------------------------------------------------------------------------------------------

function ask(run: WorkflowRun, work: Work<AskStep>): Promise<Done> {
  const { step, frame } = work
  const deadlineMs = lengthOf(step.deadline)
  const question = run.text(step, frame, 'question')
  const words = 'problem' in question ? null : run.asking(step, frame, question.value)
  const never = run.never(step, frame)
  const text = 'problem' in question || words === null ? question : 'problem' in words ? words : 'problem' in never ? never : { value: question.value, rests: together(question.rests, words.rests, never.rests) }
  return askPerson(run, work, {
    text, words: words !== null && 'value' in words ? words.value : undefined, ...(step.outside?.enough !== undefined && { counted: { yes: step.outside.yes } }), form: formShape(step.form), details: formDetails(step.form), to: step.to, standIn: step.stand_in ?? null, ...('value' in never && never.value.length > 0 && { never: never.value }), deadlineMs, endMs: step.give_up === undefined ? 2 * deadlineMs : lengthOf(step.give_up), ...(step.clock !== undefined && { clock: step.clock }),
  })
}

/** Decides with the rules of the business map. A rule that nobody could write down exactly is a question to a person. */
async function rule(run: WorkflowRun, work: Work<RuleStep>): Promise<Done> {
  const { step } = work
  const { pkg } = run.checked
  const checked = run.checked.rule(step.rule)
  const input = run.input(work, checked.rule.input)
  /** Asked in the durable step that begins the work: a run can wait for days before it comes here, and after a restart the answer stays the same. */
  const mayDecide = async () => {
    const why = await run.services.rules.whyNot(run.scope, pkg.rules[step.rule]!)
    if (why !== null) throw new StepProblem('rule_not_in_use', `The rule "${step.rule}" cannot be used. ${why}`)
  }
  if (checked.way.by === 'person') {
    const { title, description } = pkg.rules[step.rule]!
    const problem = formProblem(checked.rule.output)
    const asks = (value: JsonObject) => [description ?? title, ...Object.entries(value).map(([field, is]) => `${field}: ${typeof is === 'string' ? is : JSON.stringify(is)}`)].join('\n')
    const text: Read<string> = problem !== null ? { problem: new StepProblem('needs_person', problem) } : 'problem' in input ? input : { value: asks(input.value), rests: input.rests }
    const mayAsk = async () => {
      await mayDecide()
      await mustFit(run, input, checked.rule.input, `the rule "${step.rule}"`)
    }
    const decided = (output: Json, person: string | null) => ruleDecided(run, work, personDecided({ step: work.name.key, rule: step.rule }, person, (input as { value: JsonObject }).value, output as JsonObject))
    return askPerson(run, work, { text, form: checked.rule.output, to: checked.way.role, standIn: null, deadlineMs: RULE_ANSWER_MS, endMs: 2 * RULE_ANSWER_MS, ours: true }, { mayAsk, decided })
  }
  const done = await run.first(work, input, async () => {
    await mayDecide()
    const { value, rests } = input as Extract<typeof input, { value: unknown }>
    const known = await run.forRule(value)
    const result = evaluateRule(checked, known.value, known.run, known.hides)
    const whyNot = await whyNotVariant(run.services.rules, run.scope, checked, result)
    if (whyNot !== null) throw new StepProblem('rule_not_in_use', whyNot)
    if (!result.ok) throw new StepProblem(result.code, result.message)
    const output = known.hide(result.output)
    await ruleDecided(run, work, ruleDecidedBy(checked, { step: work.name.key, rule: step.rule }, value, result, known.hide))
    return run.writeDone(work, output, rests)
  })
  return done === null ? OVERDUE : { kind: 'done', ...done.value }
}

/**
 * Reshapes what is there: joins lists, groups them, writes days and numbers in another form. It reads and changes nothing outside, so doing
 * it twice gives the same. It calculates with the true values of what the area hides, and hands on their signs.
 */
async function data(run: WorkflowRun, work: Work<DataStep>): Promise<Done> {
  const { step, frame } = work
  const places = resultPlaces(step)
  const { values, signs, rests } = run.taken(step, frame, places)
  const checkedAt = (path: ResultPath) => run.checked.partOf('expression', step, ...path)!.checked
  const behind = behindResult(step)
  /** The results that hold something out of an opened text or a file, also those that use such a one. */
  if (resultsOfFiles(step).length > 0 && (await waitsForPassword(run, work, values)) === 'overdue') return OVERDUE
  const fromOpened = new Set([...places.filter(path => opensText(checkedAt(path).expr)).map(([, name]) => name!), ...resultsOfFiles(step)].flatMap(name => [...behind(name)]))
  const done = await run.first(work, { value: null, rests }, async signal => {
    const files = new Map<string, OpenedMark>()
    const known = signs && (await knownValues(run.services.content, run.scope, signs, KINDS_FOR_WORK))
    const keys = await hashKeysOf(run, places.flatMap(path => hashKeysIn(checkedAt(path).expr)))
    const all = { ...values, ...known?.value, ...(known?.hides && { hides: known.hides }), hashKey: (name: string) => keys.get(name) }
    const outcome = await inTurns(calculateResults(step, checkedAt, all), signal, wanted => rowsOf(run, work, wanted, files, signal))
    if (!outcome.ok) throw notReadable(outcome.problem.path, outcome.problem)
    const those = (areOpened: boolean): JsonObject => Object.fromEntries(Object.entries(outcome.value).filter(([name]) => fromOpened.has(name) === areOpened))
    // Nobody has looked at what stood in an opened text. It is looked at with the true values: a sign that stands in it is somebody else's.
    const looked = fromOpened.size > 0 ? ((await run.looked(work, 'from_outside', those(true), signal)) as JsonObject) : {}
    // the names in it are not those of the package
    const shown: JsonObject = known ? { ...known.hideOthers(those(false)), ...known.hideOthers(looked, 'names too') } : { ...those(false), ...looked }
    const output = Object.fromEntries(Object.keys(outcome.value).map(name => [name, shown[name]!]))
    // what comes out of a value that a step has opened is one too, also when it was calculated
    return run.writeDone(work, await signOpened(run.services.content, run.scope, outcome.value, openedByValues({ step, type: run.checked.outputType(step.id), places, checkedAt, values, files }), output), rests)
  })
  return done === null ? OVERDUE : { kind: 'done', ...done.value }
}

/** A table can lie in a file that opens only with a password. Then the run waits for whoever types it in, before the step begins to calculate. */
async function waitsForPassword(run: WorkflowRun, { name, frame }: Work<DataStep>, values: unknown): Promise<'overdue' | 'goes_on'> {
  const { services: { files, journal }, ctx, scope } = run
  const ids = files.askForPassword ? fileIdsIn(values) : []
  if (ids.length === 0) return 'goes_on'
  const asked = await run.durable(`${name.key}@password`, async () => {
    const question = await files.askForPassword!(scope, ids)
    if (question !== null) {
      await journal.stepBegins(scope, { ...name, input: null })
      await journal.stepWaits(scope, name)
    }
    return question
  })
  if (asked === null) return 'goes_on'
  if ((await ctx.waitFor(questionSignal(asked), untilOf(frame.deadline))).kind === 'deadline') return 'overdue'
  await run.durable(`${name.key}@opened`, async () => (await journal.stepWorks(scope, name), null))
  return 'goes_on'
}

/** The rows of a file of this case. The record says that they were taken, and what they are is in what the step gives. */
async function rowsOf(run: WorkflowRun, { name }: Work<DataStep>, { result, file, table, only }: RowsWanted, opened: Map<string, OpenedMark>, signal: AbortSignal): Promise<RowsRead> {
  const { files, record } = run.services
  const read = await files.rows(run.scope, file, { table, timeZone: run.checked.workflow.time_zone, ...(only && { only }) }, signal)
  if (read === null) return { ok: false, code: 'wrong_value', message: 'Nobody has given this case such a file.' }
  if (read.ok) {
    if (read.opened) opened.set(result, read.opened)
    const sheet = table.sheet === undefined ? null : String(table.sheet)
    await record.append({ scope: run.scope, eventKey: `file.rows:${name.key}:${name.retries}:${result}`, actor: run.actor, event: { type: 'file.rows', v: 1, step: name.key, file, result, sheet, rows: read.rows.length } })
  }
  return read
}

/** Does a calculation in pieces, so that a long list holds up no other run, and a run that is canceled ends. */
async function inTurns(work: Calculation, signal: AbortSignal, rowsOf: (wanted: RowsWanted) => Promise<RowsRead>): Promise<Calculated> {
  let rows: RowsRead | undefined
  for (let began = performance.now(); ;) {
    const next = work.next(rows)
    rows = undefined
    if (next.done) return next.value
    if (next.value) {
      rows = await rowsOf(next.value)
      began = performance.now()
      continue
    }
    if (performance.now() - began < TURN_MS) continue
    await new Promise<void>(done => setImmediate(done))
    signal.throwIfAborted()
    began = performance.now()
  }
}

/** Whoever tries a draft gets a made-up key: what a real one has signed would be right for the partner of the area too. */
async function hashKeysOf({ start, scope, services: { hashKeys } }: WorkflowRun, names: readonly string[]): Promise<Map<string, Uint8Array>> {
  const keys = new Map<string, Uint8Array>()
  for (const name of new Set(names)) {
    const key = start.trial ? madeUpHashKey(name) : await hashKeys?.read(scope.areaId, name)
    if (key) keys.set(name, key)
  }
  return keys
}
/** The key that a hash has in tests and in tries: `test:partner`. A test can say with it which signature it expects. */
export const madeUpHashKey = (name: string): Uint8Array => new TextEncoder().encode(`test:${name}`)

/** Which rule decided, by which row and with what, so that a person can see later why something was allowed. */
async function ruleDecided(run: WorkflowRun, { name }: Work<RuleStep>, event: Extract<RunEvent, { type: 'rule.decided' }>): Promise<void> {
  await run.services.record.append({ scope: run.scope, eventKey: `rule.decided:${name.key}:${name.retries}`, actor: run.actor, event })
}

async function askPerson(
  run: WorkflowRun,
  work: Work,
  asks: { text: Read<string>; words?: (askedAt: Date) => AskedWords; form: ObjectData; details?: Record<string, QuestionFieldDetails>; /** So many people outside have to say yes, and the output says whether they have. */ counted?: { yes?: { field: string; is: string } }; to: string; standIn: string | null; /** Who must not answer it (`AskedPeople.never`). */ never?: string[]; /** The package names no time. */ ours?: true } & AnswerLengths,
  { mayAsk, decided }: { mayAsk?: () => Promise<void>; decided?: (output: Json, person: string | null) => Promise<void> } = {},
): Promise<Done> {
  const { name, frame, step } = work
  const { ctx, services, scope } = run
  const ask = (requestKey: string) => async (signal: AbortSignal) => {
    if (mayAsk) {
      await mayAsk()
      // canceled in the meantime: nobody is asked for a run that is over
      signal.throwIfAborted()
    }
    const now = services.clock.now()
    const { questionId } = await services.questions.ask({
      scope, requestKey, title: step.title, text: (asks.text as { value: string }).value, form: asks.form as unknown as JsonObject, ...(asks.details && { details: asks.details }),
      people: { role: asks.to, standInRole: asks.standIn, ...answerUntil(services.questions, scope.areaId, now, asks), ...(asks.ours && { ours: true }), ...(asks.never && { never: asks.never }) }, ...asks.words?.(now),
    })
    await services.journal.stepWaits(scope, name)
    return { questionId, retries: ctx.retries }
  }
  for (let round = 1; ; round++) {
    const again = `${name.key}/again-${round}`
    const begun = round === 1 ? await run.first(work, asks.text, ask(name.key)) : { value: await run.durable(again, ask(again)) }
    if (begun === null) return OVERDUE
    const { questionId, retries } = begun.value
    const signal = await ctx.waitFor(questionSignal(questionId), untilOf(frame.deadline))
    if (signal.kind === 'deadline') return OVERDUE
    const { state, answer, answeredBy, isLookedAt, outside } = signal.value as unknown as Pick<Question, 'state' | 'answer' | 'answeredBy' | 'isLookedAt' | 'outside'>
    const kept = await run.lastOrAnew(retries, `${round === 1 ? name.key : again}@end`, async stopped => {
      if (state !== 'answered') throw new StepProblem('no_answer', 'Nobody answered in time.')
      const output = isLookedAt ? answer : await run.looked(work, 'input', answer, stopped)
      await decided?.(output, answeredBy)
      // where nobody outside may be asked, whoever answers here answers for all of them
      const counted = asks.counted && (outside ?? { reached: isYes(asks.counted.yes, answer), answers: [] })
      return run.writeDone(work, counted ? { ...(output as JsonObject), ...(counted as unknown as JsonObject) } : output, restsOf(asks.text))
    })
    if (kept !== null) return { kind: 'done', ...kept }
  }
}

// --- Waiting ------------------------------------------------------------------------------------------------------------------------------

async function wait(run: WorkflowRun, work: Work<WaitStep>): Promise<Done> {
  const { step, frame, name } = work
  const { ctx, services, scope } = run
  if (step.event !== undefined) return waitForEvent(run, work, step.event)
  let until: Read<string | null> = { value: null, rests: [] }
  if (step.until !== undefined) {
    const read = run.expression(step, frame, 'until')
    until = 'problem' in read ? read : { value: momentOf(read.value as string, read.type === 'date' ? run.checked.workflow.time_zone : null), rests: read.rests }
  }
  const endOf = (now: Date): Date => {
    const { value } = until as { value: string | null }
    return value === null ? later(now, lengthOf(step.for!)) : new Date(value)
  }
  const begun = await run.first(work, until, async () => {
    await services.journal.stepWaits(scope, name, earlier(frame.deadline, endOf(services.clock.now())))
    return null
  })
  if (begun === null) return OVERDUE
  const time = endOf(ctx.now())
  const isShort = frame.deadline !== null && frame.deadline < time
  const end = isShort ? frame.deadline! : time
  if (run.start.trial) {
    // whoever tries a draft does not wait for two days
    if ((await ctx.waitFor(goOnSignal(name.key), { until: end })).kind === 'deadline' && isShort) return OVERDUE
  } else {
    await ctx.sleepUntil(end)
    if (isShort) return OVERDUE
  }
  return withPassed(await run.last(work, async () => ({ output: {}, rests: restsOf(until) })), restsOf(until))
}

/** What a step takes from an event when its file names nothing. */
const NOTHING = { type: 'object', properties: {} } as const satisfies DataSchema

async function waitForEvent(run: WorkflowRun, work: Work<WaitStep>, event: string): Promise<Done> {
  const { step, frame, name } = work
  const { ctx, services, scope } = run
  const read = run.expression(step, frame, 'key')
  // Every case without a number would hear the event of every other one
  const key: Read<Json> = 'value' in read && (read.value === null || (typeof read.value === 'string' && spelled(read.value) === '')) ? { problem: new StepProblem('empty_key', 'The key of the event is empty, so nobody could say which event belongs to this case.') } : read
  const longestMs = lengthOf(step.deadline!)
  const takes = step.output ?? NOTHING
  const expect = async () => {
    const { value: said } = key as { value: Json }
    const { value } = await knownValues(services.content, scope, said, KINDS_FOR_WORK)
    await services.events.expect({ scope, step: name.key, event, key: typeof value === 'string' ? value : JSON.stringify(value), isHidden: value !== said, takes, until: earlier(frame.deadline, later(services.clock.now(), longestMs)) })
    await services.journal.stepWaits(scope, name)
    return { retries: ctx.retries }
  }
  for (let round = 1; ; round++) {
    const again = `${name.key}/again-${round}`
    const begun = round === 1 ? await run.first(work, key, expect) : { value: await run.durable(again, expect) }
    if (begun === null) return OVERDUE
    const own = later(ctx.now(), longestMs)
    const isShort = frame.deadline !== null && frame.deadline < own
    const signal = await ctx.waitFor(eventSignal(name.key), { until: isShort ? frame.deadline! : own })
    if (signal.kind === 'deadline' && isShort) {
      await run.durable(`${name.key}@forget`, async () => {
        await services.events.forget({ scope, step: name.key })
        return null
      })
      return OVERDUE
    }
    const kept = await run.lastOrAnew(begun.value.retries, `${round === 1 ? name.key : again}@end`, async stopped => {
      await services.events.forget({ scope, step: name.key })
      if (signal.kind === 'deadline') throw new StepProblem('no_event', `The event "${event}" did not come in time.`)
      const wrong = (place: string) => new StepProblem('output', `The event "${event}" brought something else than the step says${place}`)
      const told = lookedAtEvent(signal.value)
      if (told && 'problem' in told) throw wrong(told.problem)
      if (told) return run.writeDone(work, await run.noted(work, 'from_outside', told.value, told.note), restsOf(key))
      const brought = fitAnswer(takes, signal.value)
      if (!brought.ok) throw wrong(placeOf(brought.problems[0]!))
      return run.writeDone(work, await run.looked(work, 'from_outside', brought.value, stopped), restsOf(key))
    })
    if (kept !== null) return { kind: 'done', ...kept, passed: restsOf(key) }
  }
}

/** A day begins at midnight in the time zone of the workflow. */
function momentOf(value: string, timeZone: string | null): string {
  if (timeZone === null) return new Date(value).toISOString()
  const [year, month, day] = value.split('-').map(Number)
  return startOfDay(year!, month!, day!, timeZone).toISOString()
}

// --- Steps inside steps -------------------------------------------------------------------------------------------------------------------

async function choose(run: WorkflowRun, work: Work<ChooseStep>): Promise<Done> {
  const { step, frame } = work
  let conditions: readonly string[] = []
  let taken: { id: string; steps: readonly Step[] } | { problem: StepProblem } | null = step.otherwise ? { id: 'otherwise', steps: step.otherwise.steps } : null
  for (const [index, branch] of step.branches.entries()) {
    const when = await run.condition(`${work.name.key}@branch-${index + 1}`, step, frame, 'branches', index, 'when')
    if ('problem' in when) taken = when
    else {
      conditions = together(conditions, when.rests)
      if (!when.value) continue
      taken = branch
    }
    break
  }
  taken ??= { problem: new StepProblem('no_branch', 'No branch of this step fits, and it does not say what happens then.') }
  if ('problem' in taken) return run.refuse(work, taken.problem)
  const { id, steps } = taken
  if ((await run.first(work, { value: { branch: id }, rests: [] }, async () => null)) === null) return OVERDUE
  const inside: Frame = { ...frame, because: together(frame.because, conditions) }
  for (const other of [...step.branches, ...(step.otherwise ? [step.otherwise] : [])]) if (other.steps !== steps) leftOut(other.steps, frame, inside.because)
  const done = await withInside(run, work, await run.list(steps, inside), () => ({ branch: id }), conditions)
  return withPassed(done, run.checked.canStop(step) ? conditions : [], passedIn(steps, frame))
}

async function parallel(run: WorkflowRun, work: Work<ParallelStep>): Promise<Done> {
  const { step, frame } = work
  if ((await run.first(work, { value: null, rests: [] }, async () => null)) === null) return OVERDUE
  const ends = await run.ctx.all(step.branches.map(({ steps }) => () => run.list(steps, frame)), { atOnce: step.at_once ?? step.branches.length })
  const done = await withInside(run, work, stopThatCounts(ends) ?? { kind: 'finished' }, () => null)
  return withPassed(done, ...step.branches.map(({ steps }) => passedIn(steps, frame)))
}

/** The end of a step whose steps inside are over. */
async function withInside(run: WorkflowRun, work: Work, end: ListEnd | Back, output: () => Json, rests: readonly string[] = []): Promise<Done> {
  if (end.kind === 'overdue') return OVERDUE
  if (end.kind === 'back') return end
  if (end.kind === 'failed') throw new InsideFailed(end, { code: 'inside_failed', message: `The step "${end.step}" inside it failed.`, details: { step: end.step, code: end.problem.code } })
  const done = await run.last(work, async () => ({ output: output(), rests }))
  return end.kind === 'ended' ? end : done
}

const withPassed = (done: Done, ...passed: Array<readonly string[]>): Done => (done.kind === 'done' ? { ...done, passed: together(...passed) } : done)

type ItemEnd = { kind: 'done'; output: JsonObject; rests: readonly string[] } | Exclude<ListEnd, { kind: 'finished' }>

async function each(run: WorkflowRun, work: Work<EachStep>): Promise<Done> {
  const { step, frame, name } = work
  const read = run.expression(step, frame, 'items')
  const items = 'value' in read && Array.isArray(read.value) ? read.value : []
  const tooMany = items.length > step.max ? new StepProblem('too_many_items', `The list has ${items.length} items, and the step takes at most ${step.max}. None of them was begun.`) : null
  const count: Read<Json> = tooMany ? { problem: tooMany } : 'problem' in read ? read : { value: { items: items.length }, rests: read.rests }
  if ((await run.first(work, count, async () => null)) === null) return OVERDUE
  const rests = restsOf(count)
  const passed: Array<readonly string[]> = items.map(() => [])
  let size = 0
  const ends = await run.ctx.all(
    items.map((item, index) => async (): Promise<ItemEnd> => {
      const place = index + 1
      const inside = insideLoop(step, frame, place, { item, index, rests })
      const end = await run.stretch(inside)
      passed[index] = passedIn(step.steps, inside)
      if (end.kind !== 'finished') return end
      const output = run.value(run.checked.partOf('value', step, 'output'), inside)
      if ('problem' in output) return run.failing(`${name.key}/${place}@output`, output.problem, run.restsOfAll(step, inside))
      // whether all of them together are too large does not depend on which one was faster
      size += sizeOf(output.value, VALUE_LIMIT)
      return { kind: 'done', output: size > VALUE_LIMIT ? {} : output.value, rests: output.rests }
    }),
    { atOnce: step.at_once },
  )
  // also when one has failed, it is over only when all of them are
  work.why = together(...passed)
  const stop = stopThatCounts(ends)
  if (stop?.kind === 'failed') throw failedItems(name.key, ends, stop)
  const outputs = (): Json => {
    if (size > VALUE_LIMIT) throw tooLarge(`What the step gives for its ${items.length} items`)
    return ends.map(end => (end.kind === 'done' ? end.output : null))
  }
  // how many there are, and that there are none, follows from the list alone
  const done = await withInside(run, work, stop ?? { kind: 'finished' }, outputs, together(rests, ...ends.map(end => (end.kind === 'done' ? end.rests : []))))
  return withPassed(done, run.checked.canStop(step) ? rests : [], ...passed)
}

/** One failed item does not hide the others: the output says for each what happened, and the problem names the first places. */
function failedItems(step: string, ends: readonly ItemEnd[], first: Failed): InsideFailed {
  const places = ends.flatMap((end, index) => (end.kind === 'failed' ? [index + 1] : []))
  const named = `${places.slice(0, NAMED_ITEMS).join(', ')}${places.length > NAMED_ITEMS ? ' and more' : ''}`
  const problem: Problem = {
    code: 'items_failed',
    message: `${places.length} of ${ends.length} items failed: ${named}. The first one: ${first.problem.message}`,
    details: { failed: places.length, items: ends.length, first: first.step, code: first.problem.code },
  }
  const report = ends.map((end): Json => (end.kind === 'done' ? { result: 'done', output: end.output } : end.kind === 'failed' ? { result: 'failed', step: end.step, problem: { ...end.problem } } : { result: end.kind }))
  return new InsideFailed({ ...first, problem, step }, problem, report)
}

async function repeat(run: WorkflowRun, work: Work<RepeatStep>): Promise<Done> {
  const { step, frame, name } = work
  if ((await run.first(work, { value: null, rests: [] }, async () => null)) === null) return OVERDUE
  // a round is done because the one before it was not the last
  let before: readonly string[] = []
  for (let round = 1; round <= step.max; round++) {
    const inside = insideLoop(step, { ...frame, because: together(frame.because, before) }, round)
    const end = await run.stretch(inside)
    if (end.kind !== 'finished') return withInside(run, work, end, () => null)
    work.why = together(passedIn(step.steps, inside), run.restsOfAll(step, inside))
    const until = await run.condition(`${name.key}/${round}@is-over`, step, inside, 'until')
    if ('problem' in until) return run.fails(`${name.key}/${round}@until`, until.problem)
    const went = together(until.rests, passedIn(step.steps, inside))
    if (!until.value) {
      before = went
      // for the rounds after it this was read outside: they cannot read it again
      broughtBy(step.id, went, frame.stretch)
      continue
    }
    const output = run.value(run.checked.partOf('value', step, 'output'), { ...inside, because: together(inside.because, until.rests) })
    if ('problem' in output) return run.fails(`${name.key}/${round}@output`, output.problem)
    return withPassed(await run.last(work, async () => ({ output: output.value, rests: output.rests })), went)
  }
  return run.fails(`${name.key}@max`, new StepProblem('max_reached', `After ${step.max} ${step.max === 1 ? 'round' : 'rounds'}, "until" is still not true.`))
}

/** Each item and each round sees the steps outside, and its own steps for itself. An item is done because it stands in the list. */
function insideLoop({ id, steps }: EachStep | RepeatStep, frame: Frame, place: number, item?: { item: Json; index: number; rests: readonly string[] }): Frame {
  const rests = new Map(frame.rests)
  if (item) rests.set(ITEM, item.rests)
  return { ...frame, loops: [...frame.loops, place], ...(item && { items: [...frame.items, place], because: together(frame.because, item.rests) }), steps: { ...frame.steps }, rests, passed: new Map(frame.passed), endedAt: new Map(), stretch: newStretch(steps, { stretch: frame.stretch, holder: id }), ...(item && { item: item.item, index: item.index }) }
}

async function end(run: WorkflowRun, work: Work<EndStep>): Promise<Done> {
  const { step, name, frame } = work
  // The case is decided. A sentence about it that cannot be filled in does not change that
  const text = step.message === undefined ? null : run.text(step, frame, 'message')
  const message = text !== null && 'value' in text ? text.value : null
  const done = await run.first(work, { value: null, rests: [] }, () => run.writeDone(work, { result: step.result, message }, text === null ? [] : restsOf(text)))
  return done === null ? OVERDUE : { kind: 'ended', state: step.state ?? 'done', result: step.result, message, step: name.key, rests: frame.because }
}

// --- Small things -------------------------------------------------------------------------------------------------------------------------

const restsOf = (read: Read<unknown>): readonly string[] => ('rests' in read ? read.rests : [])
