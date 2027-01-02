/**
 * Makes spans out of the record (CNS-5): one trace for a case, in it one span for each run, and in that one for each step, model call,
 * action, approval and question. A span is made from the event that ends it; what began it is looked up in the record. So no part of the
 * Runtime has to think of traces, nothing is kept in memory for a run that takes ten days, and the same event always makes the same span.
 *
 * A span holds ids, counts, times, cost and codes, and names that stand in the package. What goes in and out, the key of the case, the
 * words of an error and the names of people are not in it, unless `content` is given.
 */
import { createHmac } from 'node:crypto'
import type { Json, ReadUse, RunEvent, RunEventType } from '../contracts/index.ts'
import { personIn } from '../people/who.ts'
import type { RunEventRow, RunOfEvent } from '../store/index.ts'
import { AI, AI_OPERATIONS, ERROR_TYPE, OUR } from './names.ts'
import type { Attributes, Span } from './otlp.ts'

/** What an event says without its personal part. */
type Said<T extends RunEventType> = Partial<Omit<Extract<RunEvent, { type: T }>, 'type' | 'v'>>

/** The run as it was before an event. */
export interface Past {
  /** The last event before `number` for which `holds`, or null. */
  last(number: number, holds: (event: RunEventRow) => boolean): Promise<RunEventRow | null>
  first(): Promise<RunEventRow | null>
}

export interface SpanOptions {
  areaId: string
  /** Of this installation: nobody else can find out from an id in a trace what it was made of. */
  salt: Uint8Array
  past: Past
  /** Reads what goes in and out, with the key of the case; for events of the time for which an administrator allowed it. */
  content: ((event: RunEventRow) => Promise<Partial<Record<'input' | 'output', Json>>>) | null
}

/** So much of what goes in or out stands in a span. */
const MOST_CONTENT = 8_000

const isType = <T extends RunEventType>(event: RunEventRow, ...types: T[]): boolean => (types as string[]).includes(event.type)
const saidOf = <T extends RunEventType>(event: RunEventRow | null): Said<T> => (event?.details && 'inline' in event.details ? (event.details.inline as Said<T>) : {})
/** The times that a person let the run go on after it had failed: the end of the names of the events of steps and runs. */
const retriesOf = (key: string): string => /:(\d+)$/.exec(key)?.[1] ?? '0'
/** Codes and names come from packages and connectors. One that looks like a sentence or an address is not sent. */
const plain = (text: unknown): string | null => (typeof text !== 'string' ? null : /^[A-Za-z0-9_.:/#-]{1,200}$/.test(text) ? text : '_OTHER')
/** Who is asked: a role, or that it is one person, and not which. */
const whoAnswers = (role: string | undefined): string | null => (role !== undefined && personIn(role) !== null ? 'person' : plain(role))
/** A step without its places in loops: a name that few spans have in common is of no use in a list. */
const nameOf = (step: string): string => plain(step.split('/')[0]) ?? '_OTHER'

const inSeconds = (ms: number | null | undefined): number | null => (typeof ms === 'number' ? Math.round(ms * 10) / 10_000 : null)

export function idsOf(salt: Uint8Array, areaId: string) {
  const digest = (...parts: string[]) => createHmac('sha256', salt).update(JSON.stringify([areaId, ...parts])).digest('hex')
  return {
    trace: (caseId: string) => digest('case', caseId).slice(0, 32),
    run: (runId: string, retries: string) => digest('run', runId, retries).slice(0, 16),
    part: (runId: string, kind: string, id: string) => digest(kind, runId, id).slice(0, 16),
  }
}

/** Null: this event ends nothing. */
export async function spanOf(run: RunOfEvent, end: RunEventRow, { areaId, salt, past, content }: SpanOptions): Promise<Span | null> {
  const ids = idsOf(salt, areaId)
  const { runId } = run
  const before = (holds: (event: RunEventRow) => boolean) => past.last(end.number, holds)
  const stepStart = async (step: string | undefined): Promise<RunEventRow | null> => {
    if (step === undefined) return null
    // An agent that begins anew after an error has a name of its own within the step, and so has one that writes a plan or puts its results together
    const own = step.replace(/\/attempt-\d+$/, '')
    const names = [step, own, own.replace(/\/(plan|together)-\d+$/, '')]
    return before((event) => (isType(event, 'step.started') && names.includes(saidOf<'step.started'>(event).step ?? '')) || (isType(event, 'job.asked') && saidOf<'job.asked'>(event).step === own))
  }
  /** Who asked the agent of an event, when it works as a helper. */
  const calledBy = ({ actor }: RunEventRow): string | null => (actor.kind === 'agent' ? plain(actor.calledBy) : null)
  const stepSpan = (start: RunEventRow | null): string | null => (start ? ids.part(runId, 'step', start.key.replace(/^(step\.started|job\.asked):/, '')) : null)
  const inRun = async (): Promise<string> => {
    const step = await before((event) => isType(event, 'step.started', 'step.retried'))
    return ids.run(runId, step && isType(step, 'step.started') ? retriesOf(step.key) : '0')
  }
  /** A span with what all have in common. */
  const make = async (of: { id: string; parent: string | null; name: string; kind?: Span['kind']; start: RunEventRow | null; /** Measured: when it began, and how many milliseconds it took. */ began?: Date; took?: number; attributes: Attributes; error?: string | null; isError?: boolean; inputOf?: RunEventRow | null; hasOutput?: boolean }): Promise<Span> => {
    const error = of.error ?? null
    const { input } = content && of.inputOf ? await content(of.inputOf) : {}
    const { output } = content && of.hasOutput ? await content(end) : {}
    const isTool = AI.tool in of.attributes
    const start = of.began ?? of.start?.at ?? end.at
    // the event is written after the answer, and after a restart much later
    const over = of.began && of.took !== undefined ? new Date(Math.min(end.at.getTime(), of.began.getTime() + Math.round(of.took))) : end.at
    return {
      traceId: ids.trace(run.caseId),
      spanId: of.id,
      parentSpanId: of.parent,
      name: of.name,
      kind: of.kind ?? 'internal',
      // A clock that was set back must not make a span that ends before it begins
      start: start < over ? start : over,
      end: over,
      attributes: {
        [OUR.area]: areaId,
        [OUR.package]: plain(run.package),
        [OUR.workflow]: plain(run.workflow),
        [OUR.case]: run.caseId,
        [OUR.run]: runId,
        ...(run.isTest ? { [OUR.isTest]: true } : {}),
        [OUR.event]: end.number,
        ...of.attributes,
        [ERROR_TYPE]: plain(error),
        [isTool ? AI.toolInput : OUR.input]: contentText(input),
        [isTool ? AI.toolOutput : OUR.output]: contentText(output),
      },
      isError: of.isError ?? error !== null,
    }
  }

  switch (end.type as RunEventType) {
    case 'run.finished': {
      const { result, problem, costUsd } = saidOf<'run.finished'>(end)
      // A cancel does not say after how many times it came
      const retries = end.key === 'run.finished:canceled' ? await before((event) => isType(event, 'step.started', 'run.started')).then((event) => (event ? retriesOf(event.key) : '0')) : retriesOf(end.key)
      const start = retries === '0' ? await past.first() : await before((event) => isType(event, 'step.retried'))
      return make({
        id: ids.run(runId, retries),
        parent: run.parentRunId === null ? null : ids.run(run.parentRunId, '0'),
        name: `run ${plain(run.workflow)}`,
        kind: 'server',
        start,
        error: problem?.code ?? null,
        attributes: { [OUR.result]: result, [OUR.release]: end.releaseDigest, [OUR.parentRun]: run.parentRunId, [OUR.startedBy]: start && saidOf<'run.started'>(start).startedBy?.kind, [OUR.costUsd]: costUsd === undefined ? null : Number(costUsd) },
        inputOf: start && isType(start, 'run.started') ? start : null,
        hasOutput: true,
      })
    }
    case 'step.finished': {
      const { step = '', result, problem } = saidOf<'step.finished'>(end)
      const id = end.key.replace(/^step\.finished:/, '')
      const start = result === 'skipped' ? null : await before((event) => event.key === `step.started:${id}`)
      if (calledBy(end) !== null) {
        // a helper is a step within the step of the agent that asked it: `assess/clerk/1` within `assess`
        const helper = plain('id' in end.actor ? end.actor.id : null)
        return make({
          id: ids.part(runId, 'step', id),
          parent: stepSpan(await stepStart(step.split('/').slice(0, -2).join('/'))) ?? (await inRun()),
          name: `${AI_OPERATIONS.helper} ${helper ?? ''}`.trim(),
          start,
          error: problem?.code ?? null,
          attributes: { [AI.operation]: AI_OPERATIONS.helper, [AI.agent]: helper, [OUR.calledBy]: calledBy(end), [OUR.step]: plain(step), [OUR.stepKind]: 'helper', [OUR.result]: result },
          hasOutput: true,
        })
      }
      const job = /\/workers\/\d+$/.test(id) ? await before((event) => event.key === `job.asked:${id}`) : null
      if (job) {
        // a worker of a plan is a step within the step that plans: `offer/workers/12` within `offer`
        const worker = plain('id' in end.actor ? end.actor.id : null)
        return make({
          id: ids.part(runId, 'step', id),
          parent: stepSpan(await stepStart(saidOf<'job.asked'>(job).plan)) ?? (await inRun()),
          name: `${AI_OPERATIONS.helper} ${worker ?? ''}`.trim(),
          start: job,
          error: problem?.code ?? null,
          attributes: { [AI.operation]: AI_OPERATIONS.helper, [AI.agent]: worker, [OUR.step]: plain(step), [OUR.stepKind]: 'worker', [OUR.result]: result },
          hasOutput: true,
        })
      }
      return make({
        id: ids.part(runId, 'step', id),
        parent: ids.run(runId, retriesOf(end.key)),
        name: `step ${nameOf(step)}`,
        start,
        error: problem?.code ?? null,
        attributes: { [OUR.step]: plain(step), [OUR.stepKind]: plain(saidOf<'step.started'>(start).kind), [OUR.result]: result },
        hasOutput: true,
      })
    }
    case 'model.called': {
      const { step = '', role, model, usage, costUsd, failure, passedOver = [], level, measured }: Said<'model.called'> & Partial<Pick<Extract<RunEvent, { type: 'model.called'; v: 5 }>, 'passedOver' | 'level' | 'measured'>> = saidOf<'model.called'>(end)
      const own = await stepStart(step)
      // The record knows when the answer was there. When nobody has measured it, the question went out after the last thing that happened in the step
      const start = await before((event) => {
        const { step: of, requestKey } = saidOf<'action.asked'>(event)
        return of === step || requestKey?.startsWith(`${step}/`) === true || event.number === own?.number
      })
      return make({
        id: ids.part(runId, 'model', String(end.number)),
        parent: stepSpan(own) ?? (await inRun()),
        name: `${AI_OPERATIONS.model} ${plain(model?.model) ?? ''}`.trim(),
        kind: 'client',
        start,
        ...(measured && { began: new Date(Math.max(Date.parse(measured.beganAt), start?.at.getTime() ?? 0)), took: measured.ms }),
        error: failure ?? null,
        attributes: {
          [AI.operation]: AI_OPERATIONS.model,
          [AI.provider]: plain(model?.connection) ?? '_OTHER',
          [AI.requestModel]: plain(model?.model),
          [AI.responseModel]: plain(model?.version),
          [AI.inputTokens]: usage && usage.input + usage.cacheRead + usage.cacheWrite,
          [AI.outputTokens]: usage?.output,
          [AI.cacheReadTokens]: measured ? measured.cached : usage?.cacheRead,
          [AI.cacheWriteTokens]: usage?.cacheWrite,
          [AI.thinkingTokens]: measured?.thinking,
          [AI.firstPiece]: inSeconds(measured?.firstPieceMs),
          [AI.finishReasons]: measured?.stopped ? [plain(measured.stopped)!] : null,
          [AI.agent]: end.actor.kind === 'agent' ? plain(end.actor.id) : null,
          [OUR.calledBy]: calledBy(end),
          [OUR.step]: plain(step),
          [OUR.role]: plain(role),
          [OUR.firstWord]: inSeconds(measured?.firstWordMs),
          [OUR.wordsInSecond]: measured?.writingMs ? Math.round((measured.words / measured.writingMs) * 10_000) / 10 : null,
          [OUR.tries]: measured?.tries.length || null,
          [OUR.passedOver]: passedOver.length === 0 ? null : passedOver.map((one) => `${plain(one.connection)}/${plain(one.model)}:${plain(one.reason)}`).join(' '),
          [OUR.level]: plain(level),
          [OUR.costUsd]: costUsd === null || costUsd === undefined ? null : Number(costUsd),
        },
      })
    }
    case 'action.done':
    case 'action.refused':
    case 'action.failed':
    case 'action.unknown': {
      const { requestKey = '', problem } = saidOf<'action.refused'>(end)
      const { used } = saidOf<'action.done'>(end) as { used?: ReadUse | null }
      const isOf = (event: RunEventRow, ...types: RunEventType[]) => isType(event, ...types) && saidOf<'action.asked'>(event).requestKey === requestKey
      let waitedMs = 0
      let decided: RunEventRow | null = null
      const earlier = await before((event) => {
        if (isOf(event, 'approval.decided')) decided = event
        if (isOf(event, 'approval.asked')) {
          waitedMs += Math.max(0, (decided ?? end).at.getTime() - event.at.getTime())
          decided = null
        }
        return isOf(event, 'action.asked', 'action.unknown', 'action.failed')
      })
      const unclear = earlier && isType(earlier, 'action.unknown') ? earlier : null
      // Its step let it try again: each try has a span, which begins where the one before it failed
      const again = earlier && isType(earlier, 'action.failed') ? earlier : null
      const asked = unclear || again ? await before((event) => isOf(event, 'action.asked')) : earlier
      const { step, tool, agentId } = saidOf<'action.asked'>(asked)
      const result = end.type.slice('action.'.length)
      const code = problem?.code ?? null
      // A tool that is not in the package has the name that the model made up, with whatever it put into it
      const toolName = code === 'not_named' ? '_OTHER' : (plain(tool?.id) ?? '_OTHER')
      return make({
        id: again ? ids.part(runId, 'try', String(end.number)) : ids.part(runId, unclear ? 'settled' : 'action', requestKey),
        // An attempt whose end nobody knew has its span already. What became of it is a span below it
        parent: unclear ? ids.part(runId, 'action', requestKey) : (stepSpan(await stepStart(step)) ?? (await inRun())),
        name: unclear ? 'settled' : `${AI_OPERATIONS.tool} ${toolName}`,
        kind: unclear ? 'internal' : 'client',
        start: earlier,
        error: code,
        attributes: { ...(unclear ? {} : { [AI.operation]: AI_OPERATIONS.tool, [AI.tool]: toolName }), [OUR.toolKind]: plain(tool?.kind), [AI.agent]: plain(agentId), [OUR.calledBy]: calledBy(end), [OUR.step]: plain(step), [OUR.result]: result, [OUR.waited]: waitedMs > 0 ? waitedMs / 1000 : null,
          ...(used && { [OUR.databaseTook]: used.ms / 1000, [OUR.databaseStated]: used.statedBytes, [OUR.databaseRead]: used.readBytes }) },
        inputOf: unclear ? null : asked,
        hasOutput: true,
      })
    }
    case 'code.ended': {
      const { step, requestKey = '', result, limit, refusal, times } = saidOf<'code.ended'>(end)
      const asked = await before((event) => isType(event, 'code.asked') && saidOf<'code.asked'>(event).requestKey === requestKey)
      const language = plain(saidOf<'code.asked'>(asked).language) ?? '_OTHER'
      const seconds = (ms: number | undefined) => (ms === undefined ? null : ms / 1000)
      return make({
        id: ids.part(runId, 'code', requestKey),
        parent: stepSpan(await stepStart(step)) ?? (await inRun()),
        name: `code ${language}`,
        kind: 'client',
        start: asked,
        error: limit ?? refusal ?? null,
        isError: result !== 'done',
        attributes: { [OUR.codeLanguage]: language, [AI.agent]: end.actor.kind === 'agent' ? plain(end.actor.id) : null, [OUR.calledBy]: calledBy(end), [OUR.step]: plain(step), [OUR.result]: result, [OUR.codeWaited]: seconds(times?.waitedMs), [OUR.codeStarted]: seconds(times?.startMs), [OUR.codeTook]: seconds(times?.tookMs) },
        inputOf: asked,
        hasOutput: true,
      })
    }
    case 'database.put_together': {
      const { requestKey = '', sources = [], ms = 0, together, code = null } = saidOf<'database.put_together'>(end)
      return make({
        id: ids.part(runId, 'across', `${requestKey}:${end.number}`),
        parent: ids.part(runId, 'action', requestKey),
        name: 'question over sources',
        kind: 'client',
        start: null,
        began: new Date(end.at.getTime() - ms),
        took: ms,
        error: code,
        // a source that had nothing to be asked for was not asked
        attributes: { [OUR.result]: code === null ? 'done' : 'no_answer', [OUR.acrossSources]: new Set(sources.flatMap(({ connection, times }) => (times > 0 ? [connection] : []))).size, [OUR.acrossTogether]: inSeconds(together?.ms) },
      })
    }
    case 'approval.decided': {
      const { approvalId = '', requestKey = '', result } = saidOf<'approval.decided'>(end)
      const start = await before((event) => isType(event, 'approval.asked') && saidOf<'approval.asked'>(event).approvalId === approvalId)
      const asked = await before((event) => isType(event, 'action.asked') && saidOf<'action.asked'>(event).requestKey === requestKey)
      return make({
        id: ids.part(runId, 'approval', approvalId),
        parent: asked ? ids.part(runId, 'action', requestKey) : (stepSpan(await stepStart(requestKey)) ?? (await inRun())),
        name: 'approval',
        start,
        attributes: { [OUR.result]: result, [OUR.role]: whoAnswers(saidOf<'approval.asked'>(start).role) },
      })
    }
    case 'question.answered': {
      const { questionId = '', result } = saidOf<'question.answered'>(end)
      const start = await before((event) => isType(event, 'question.asked') && saidOf<'question.asked'>(event).questionId === questionId)
      const { step, role } = saidOf<'question.asked'>(start)
      return make({
        id: ids.part(runId, 'question', questionId),
        parent: stepSpan(await stepStart(step)) ?? (await inRun()),
        name: 'question',
        start,
        attributes: { [OUR.result]: result, [OUR.role]: whoAnswers(role), [OUR.step]: plain(step) },
      })
    }
    default:
      return null
  }
}

function contentText(value: Json | undefined): string | null {
  if (value === undefined || value === null) return null
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > MOST_CONTENT ? `${text.slice(0, MOST_CONTENT).toWellFormed()}…` : text
}
