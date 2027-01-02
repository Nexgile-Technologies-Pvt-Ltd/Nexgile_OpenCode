/** Goes once through the events of a run and keeps what belongs together: the steps with their starts and ends, and the requests with their answers. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { nameIn, type RunEventView, type RunNames } from './types.ts'
import { everyTime, placeOf, stepOfKey } from './words.ts'

type EventOf<T extends RunEvent['type']> = Extract<RunEvent, { type: T }>
type Result = EventOf<'step.finished'>['result']

export interface StepState {
  key: string
  kind: string
  /** The number of its first event. */
  first: number
  startedAt: string
  endedAt: string | null
  /** Null while it is under way. */
  result: Result | null
  /** The run went back from here to read again, or it did this step once more at the same place. So its end says nothing any more. */
  isPast: boolean
  /** The run before has done it, and this one, which repeats that one, has only its result. */
  isTaken: boolean
  /** How often a person let it go again. */
  retries: number
  /** The number of its own end, for the link to it. */
  last: number | null
  /** The key of the step that holds it, or null at the top. */
  holder: string | null
  modelCalls: number
  /** As `unitsOf` counts, so that nothing is lost by adding. */
  costUnits: bigint
}

export interface RunIndex {
  /** In the order in which they began. */
  steps: ReadonlyMap<string, StepState>
  action(requestKey: string): EventOf<'action.asked'> | undefined
  /** Whether at first nobody knew if it had happened. */
  wasUnknown(requestKey: string): boolean
  /** The step that an event belongs to, or null for one of the run itself. */
  stepOf(event: RunEventView['event']): string | null
  /** What an agent wanted to press on its computer, when an approval was asked for that (SBX-4). Null: this person may not read it. Undefined: it was for something else. */
  pressOf(requestKey: string): string | null | undefined
  /** Whether the request is for a package that an agent wants on its workbench (TOL-4). */
  isPackage(requestKey: string): boolean
  /** The title of a job in the plan of a step. Undefined: this person may not read it. */
  titleOfJob(planKey: string, job: string): string | undefined
  /** The action that got this receipt. Undefined: the event is not among these. */
  actionOf(receipt: string): EventOf<'action.asked'> | undefined
  /** What a file of this run is called. Undefined: it came from somewhere else, or this person may not read its name. */
  nameOfFile(id: string): string | undefined
  /** Whether a request has its answer. */
  isAnswered(id: string): boolean
  /** Whether an approval ended with this yes or no: what comes next in the record tells it. Before that, and after one that was taken back, it stands for itself. */
  isEnding(event: RunEvent): boolean
  /** The chat programs in which people said yes or no to this approval, each once. */
  channelsOf(approvalId: string): readonly string[]
  /** The request with which a question was asked, and its title. Undefined: the event is not among these. */
  questionOf(questionId: string): { step: string; title: string } | undefined
  /** Whether another model of the list answers from this call on, or the first one again. A run of many calls says that once. */
  isOtherModel(event: RunEvent): boolean
  /** This run repeats another one: who wanted it, and from where. It is the first event of its record. */
  repeats: EventOf<'run.repeated'> | EventOf<'run.tried_again'> | null
  /** Null also after a person let a failed run go on. */
  finished: EventOf<'run.finished'> | null
  /** A person paused it and nobody has let it go on. */
  isPaused: boolean
  /** False: a newer version of the Runtime wrote some of the events. So nobody can say here what the run waits for. */
  isKnown: boolean
}

/** Steps that hold others. Which steps they hold says the package; without it, only the loops can be found again. */
const LOOPS = new Set(['each', 'repeat'])

/** Digits after the point. A price for a million tokens with six of them needs twelve for one token. */
const PLACES = 18

/** An amount as a whole number of the smallest unit, so that adding a thousand small calls gives what the record adds up to. */
export function unitsOf(amount: string): bigint {
  const [whole = '0', rest = ''] = amount.split('.')
  return BigInt(whole + rest.slice(0, PLACES).padEnd(PLACES, '0'))
}

export function decimalOf(value: bigint): string {
  const text = value.toString().padStart(PLACES + 1, '0')
  return `${text.slice(0, -PLACES)}.${text.slice(-PLACES)}`.replace(/(\.\d\d\d*?)0+$/, '$1')
}

/** A model for easy or hard requests was asked. When it gives no answer, the one of the role does the work. */
export const hasLevel = (event: EventOf<'model.called'>): boolean => 'level' in event && event.level !== undefined

/** Whether the run left this step because it had to read something again. */
export const goesBack = ({ result, problem }: EventOf<'step.finished'>): boolean => result === 'canceled' && problem?.code === 'data_changed'

export function indexRun(events: readonly RunEventView[], names: RunNames): RunIndex {
  const steps = new Map<string, StepState>()
  /** Of a step that is done several times, the last one. */
  const newest = new Map<string, StepState>()
  const actions = new Map<string, EventOf<'action.asked'>>()
  const questions = new Map<string, { step: string; title: string }>()
  const approvals = new Map<string, string>()
  /** What somebody outside the company was asked about: the step, or the request of the action. */
  const outside = new Map<string, { step: string | undefined } | { requestKey: string | undefined }>()
  /** Where people said yes or no to an approval, when it was not in the Console. */
  const channels = new Map<string, Set<string>>()
  /** By the approval, what each person has said last and not taken back. */
  const standing = new Map<string, Map<string, RunEvent>>()
  const ending = new Set<RunEvent>()
  const answered = new Set<string>()
  const unknown = new Set<string>()
  const openLoops: StepState[] = []
  /** By the approval that was asked for it. */
  const presses = new Map<string, { step: string; on: string | null; isPackage: boolean }>()
  /** By the request that an approval is for. */
  const asked = new Map<string, string>()
  /** By the step that plans and the id of the job. */
  const jobs = new Map<string, string>()
  /** By their numbers. */
  const files = new Map<string, string>()
  /** The request of each receipt. */
  const receipts = new Map<string, string>()
  /** For each role, the model that answers in the place of the first one. */
  const inPlace = new Map<string, string>()
  const otherModel = new Set<RunEvent>()
  let finished: RunIndex['finished'] = null
  let isPaused = false
  const [first] = events
  const repeats = first?.number === 1 && (first.event.type === 'run.repeated' || first.event.type === 'run.tried_again') ? first.event : null

  function holderOf(key: string): string | null {
    const { id, places, callerKey } = placeOf(key)
    if (callerKey !== null) return callerKey
    // the keys of the package: a step inside has the places of the one around it, and one more in a loop
    for (let parent = nameIn(names.steps, id)?.parent ?? null; parent !== null; parent = nameIn(names.steps, parent)?.parent ?? null) {
      const isLoop = LOOPS.has(nameIn(names.steps, parent)!.kind)
      const holder = newest.get([parent, ...(isLoop ? places.slice(0, -1) : places)].join('/'))
      if (holder) return holder.key
    }
    if (nameIn(names.steps, id) !== undefined || places.length === 0) return null
    // the release is gone: the newest loop that is going on, one level further out
    const around = places.slice(0, -1).join('/')
    return openLoops.findLast((loop) => placeOf(loop.key).places.join('/') === around)?.key ?? null
  }

  function begin(key: string, kind: string, at: RunEventView): StepState {
    const there = steps.get(key)
    if (there) return there
    const step: StepState = { key, kind, first: at.number, startedAt: at.at, endedAt: null, result: null, isPast: false, isTaken: false, retries: 0, last: null, holder: holderOf(key), modelCalls: 0, costUnits: 0n }
    steps.set(key, step)
    const before = newest.get(everyTime(key))
    if (before?.holder === step.holder) before!.isPast = true
    newest.set(everyTime(key), step)
    if (LOOPS.has(kind)) openLoops.push(step)
    return step
  }

  for (const view of events) {
    const { event } = view
    switch (event.type) {
      case 'file.given':
      case 'file.came':
      case 'file.made':
      case 'file.written':
      case 'file.not_written':
        // without the right to it, the name is empty
        if (event.name !== '') files.set(event.file, event.name)
        break
      case 'helper.asked':
        begin(event.step, 'helper', view)
        break
      case 'plan.made':
        // without the right to it, the list is empty
        for (const { id, title } of event.jobs) jobs.set(`${event.step} ${id}`, title)
        break
      case 'job.asked':
        begin(event.step, 'worker', view)
        break
      case 'step.started': {
        const step = begin(event.step, event.kind, view)
        // a step that goes again after its end is under way
        if (step.result !== null) {
          Object.assign(step, { result: null, endedAt: null, last: null })
          if (LOOPS.has(event.kind) && !openLoops.includes(step)) openLoops.push(step)
        }
        break
      }
      case 'steps.taken':
        for (const { step: key, kind, result } of event.steps) Object.assign(begin(key, kind, view), { result, endedAt: view.at, last: view.number, isTaken: true })
        openLoops.length = 0
        break
      case 'step.finished': {
        const step = begin(event.step, nameIn(names.steps, placeOf(event.step).id)?.kind ?? '', view)
        Object.assign(step, { result: event.result, endedAt: view.at, last: view.number })
        if (goesBack(event)) step.isPast = true
        if (openLoops.includes(step)) openLoops.splice(openLoops.indexOf(step), 1)
        break
      }
      case 'step.retried': {
        const step = steps.get(stepOfKey(event.step))
        if (step) Object.assign(step, { result: null, isPast: false, endedAt: null, last: null, retries: step.retries + 1 })
        finished = null
        break
      }
      case 'model.called': {
        const step = steps.get(stepOfKey(event.step))
        const answers = 'passedOver' in event && (event.passedOver ?? []).length > 0 && event.model ? `${event.model.connection}/${event.model.model}` : undefined
        // the model of a level is another one on purpose, and `model.level` says why
        if (!hasLevel(event) && event.failure === null && answers !== inPlace.get(event.role)) {
          otherModel.add(event)
          if (answers) inPlace.set(event.role, answers)
          else inPlace.delete(event.role)
        }
        if (step) {
          step.modelCalls++
          if (event.costUsd !== null) step.costUnits += unitsOf(event.costUsd)
        }
        break
      }
      case 'action.asked':
        actions.set(event.requestKey, event)
        break
      case 'action.done':
      case 'action.refused':
      case 'action.failed':
      case 'action.unknown':
        answered.add(event.requestKey)
        if (event.type === 'action.unknown') unknown.add(event.requestKey)
        if (event.type === 'action.done') receipts.set(event.receipt, event.requestKey)
        break
      case 'approval.decided': {
        answered.add(event.approvalId)
        for (const said of standing.get(event.approvalId)?.values() ?? []) ending.add(said)
        break
      }
      case 'approval.taken_back':
        standing.get(event.approvalId)?.delete(event.person)
        break
      case 'question.asked':
        questions.set(event.questionId, { step: event.step, title: event.title })
        break
      case 'approval.said':
        standing.set(event.approvalId, new Map(standing.get(event.approvalId)).set(event.person, event))
        if (event.v !== 1 && event.channel !== null) channels.set(event.approvalId, new Set(channels.get(event.approvalId)).add(event.channel))
        break
      case 'approval.asked':
        approvals.set(event.approvalId, event.requestKey)
        asked.set(event.requestKey, event.approvalId)
        break
      case 'computer.acted':
      case 'workbench.did':
        if (event.approvalId !== null) presses.set(event.approvalId, { step: event.step, on: event.on, isPackage: event.type === 'workbench.did' })
        break
      case 'outside.asked':
        outside.set(event.outsideId, event.about === 'question' ? { step: questions.get(event.askedId)?.step } : { requestKey: approvals.get(event.askedId) })
        break
      case 'question.answered':
        answered.add(event.questionId)
        break
      case 'run.stopped':
        isPaused = event.form === 'pause'
        break
      case 'run.continued':
        isPaused = false
        break
      case 'run.finished':
        finished = event
        isPaused = false
        break
    }
  }

  const pressOf = (requestKey: string) => presses.get(asked.get(requestKey) ?? '')
  const stepOfOutside = (about: NonNullable<ReturnType<typeof outside.get>>): string | null => {
    const key = 'step' in about ? about.step : actions.get(about.requestKey ?? '')?.step ?? pressOf(about.requestKey ?? '')?.step
    return key === undefined ? null : stepOfKey(key)
  }
  return {
    steps,
    action: (requestKey) => actions.get(requestKey),
    wasUnknown: (requestKey) => unknown.has(requestKey),
    isAnswered: (id) => answered.has(id),
    isEnding: (event) => ending.has(event),
    pressOf: (requestKey) => pressOf(requestKey)?.on,
    isPackage: (requestKey) => pressOf(requestKey)?.isPackage === true,
    titleOfJob: (planKey, job) => jobs.get(`${planKey} ${job}`),
    nameOfFile: (id) => files.get(id),
    actionOf: (receipt) => actions.get(receipts.get(receipt) ?? ''),
    channelsOf: (approvalId) => [...(channels.get(approvalId) ?? [])],
    questionOf: (questionId) => questions.get(questionId),
    isOtherModel: (event) => otherModel.has(event),
    repeats,
    finished,
    isPaused,
    isKnown: events.every(({ event }) => event.type !== 'newer'),
    stepOf(event) {
      if (event.type === 'newer') return null
      const about = 'outsideId' in event ? outside.get(event.outsideId) : undefined
      if (about) return stepOfOutside(about)
      const key = 'step' in event && event.step !== null ? event.step : 'questionId' in event && event.questionId !== null ? questions.get(event.questionId)?.step : 'requestKey' in event && event.requestKey !== null ? (actions.get(event.requestKey)?.step ?? pressOf(event.requestKey)?.step) : undefined
      return key === undefined ? null : stepOfKey(key)
    },
  }
}
