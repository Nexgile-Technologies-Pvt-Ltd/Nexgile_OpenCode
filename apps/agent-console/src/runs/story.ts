/**
 * The first depth of a run: what happened, in sentences, for somebody who does not know the product. It is made from the events alone, and
 * the same events give the same story.
 *
 * It leaves out what says nothing new, such as the start of a step that has ended; the second depth has every step, and the third every
 * event. The items of an `each`, the rounds of a `repeat`, branches side by side and the helpers of an agent stand together, so that 500
 * items are one line that can be opened.
 */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { goneDrafts, madeBy } from './made.ts'
import type { TextKey } from '../i18n/index.ts'
import { goesBack, indexRun, type RunIndex, type StepState } from './run-index.ts'
import { sentenceOf, startedRun, type Tone } from './sentence.ts'
import { nameIn, type RunEventView, type ValueState } from './types.ts'
import { type Fact, placeOf, type Words } from './words.ts'

export interface StoryLine {
  kind: 'line'
  /** The number of its event. */
  number: number
  /** Said beside the sentence of the same event: the branch that was taken with it, or that its step is under way. */
  beside?: 'chosen' | 'open'
  at: string
  text: string
  tone: Tone
  facts: Fact[]
  values: ValueState
  /** How large they are, when they are `too_large`. */
  bytes?: number
  /** The receipt of an action that can be taken back, and that nobody has taken back yet. */
  receipt?: string
  /** A file that an agent has made or the workflow has written, by its number. */
  file?: string
  /** A program that an agent has written, by the number of the event that says what came out: it can run once more. */
  program?: number
}

export interface StoryGroup {
  kind: 'group'
  /** The same for ever, so that an open group stays open when more comes. */
  key: string
  number: number
  at: string
  text: string
  tone: Tone
  items: StoryItem[]
}

export type StoryItem = StoryLine | StoryGroup

/** No other item of the list has it, and it stays the same when more comes. */
export const keyOf = (item: StoryItem): string => (item.kind === 'group' ? `group ${item.key}` : `line ${item.number} ${item.beside ?? ''}`)

/**
 * The line of the story that tells what the event with this number is about, with the groups around it, the outer one first: a judge names the event with which a
 * call was asked, and the story tells the one with which it came back. Null: the story has no line for it, and every event has one on the third depth.
 */
export function lineAbout(items: readonly StoryItem[], events: readonly RunEventView[], number: number): { line: StoryLine; inside: StoryGroup[] } | null {
  const event = events.find((one) => one.number === number)?.event
  if (event === undefined) return null
  const key = event.type !== 'newer' && 'requestKey' in event ? event.requestKey : null
  const same = new Set(key === null ? [number] : events.flatMap(({ number: other, event: one }) => (one.type !== 'newer' && 'requestKey' in one && one.requestKey === key ? [other] : [])))
  let found: { line: StoryLine; inside: StoryGroup[] } | null = null
  const look = (some: readonly StoryItem[], inside: StoryGroup[]): void => {
    for (const item of some) {
      if (item.kind === 'group') look(item.items, [...inside, item])
      // the last word about a call is what came of it
      else if (item.beside === undefined && same.has(item.number) && (found === null || item.number === number || (found.line.number !== number && item.number > found.line.number))) found = { line: item, inside }
    }
  }
  look(items, [])
  return found
}

const isLoop = (step: StepState): boolean => step.kind === 'each' || step.kind === 'repeat'
/** Whether a step holds others in the story. A `choose` does not: what was chosen is told as if it stood there. */
const isHolder = (step: StepState): boolean => isLoop(step) || step.kind === 'parallel'
/** Steps whose good end says nothing, because another event has told already how it went. */
const TOLD_BY_OTHERS = new Set(['rule', 'action', 'read', 'ask', 'choose', 'each', 'repeat', 'parallel', 'write-file', 'protect'])

/** Whether an event belongs to the first depth. */
function isTold(event: RunEvent, index: RunIndex): boolean {
  switch (event.type) {
    case 'step.started':
    // that what a program gave is kept says nothing to somebody who has just read what it was
    case 'code.kept':
      return false
    case 'model.called':
      return index.isOtherModel(event)
    // it stands beside the call, where somebody looks for it
    case 'model.thought':
      return false
    // how the lists for the model were written is for whoever looks at what it costs
    case 'lists.sent':
    case 'lists.read':
      return false
    // that an answer had to be written twice changes nothing for whoever reads the story
    case 'model.level':
      return event.by !== 'again'
    case 'step.finished':
      // that the run goes back is told once, by the action that found out
      if (goesBack(event)) return index.steps.get(event.step)?.kind === 'action'
      return event.result === 'failed' || event.result === 'canceled' || (event.result === 'done' && !TOLD_BY_OTHERS.has(index.steps.get(event.step)?.kind ?? ''))
    case 'action.asked':
      return !index.isAnswered(event.requestKey)
    // how far somebody outside has come stands on the page of what they were asked; what they said is told by the approval or the question
    case 'outside.sent':
    case 'outside.opened':
      return false
    // the word of one of several stands nowhere else
    case 'outside.answered':
      return event.v === 2
    // the page about its computer has every act. Here stands what a person had a hand in, what did not go well, and that pages lay outside of the network
    case 'computer.opened':
      return event.times > 1 || event.place !== undefined
    case 'computer.acted':
      return event.end !== 'done' || event.asks !== null || event.act === 'sign_in'
    // the page about its workbench has every command. Here stands what came in from outside, what went out, and what was not allowed
    case 'workbench.opened':
      return event.times > 1
    case 'workbench.did':
      return event.end === 'refused' || event.end === 'asks' || event.end === 'gone' || event.act === 'hand_out' || event.act === 'ask_for_package'
    case 'approval.said':
      // the word that ends an approval is told by `approval.decided`, which comes next. After a yes for a later time that is much later, and nothing ends with one that was taken back
      return event.moreNeeded > 0 || (event.v === 3 && event.goesAt !== null) || !index.isEnding(event)
    default:
      return true
  }
}

/** Whether somebody still has to answer what this event asked. Undefined: it asks nothing. */
function isWaiting(event: RunEvent, index: RunIndex): boolean | undefined {
  const id = event.type === 'approval.asked' ? event.approvalId : event.type === 'question.asked' ? event.questionId : event.type === 'action.asked' ? event.requestKey : null
  return id === null ? undefined : index.isKnown && !index.finished && !index.isAnswered(id)
}

/** The actions of the run that a person could still take back, as far as the package and the record say. */
function receiptsOf(events: readonly RunEventView[], index: RunIndex, words: Words): (event: RunEvent) => { receipt: string } | null {
  const undone = new Set(events.map(({ event }) => (event.type === 'action.done' ? (index.action(event.requestKey)?.undoes ?? null) : null)))
  return (event) => {
    if (event.type !== 'action.done' || undone.has(event.receipt)) return null
    const asked = index.action(event.requestKey)
    return asked?.tool.kind === 'action' && asked.undoes === null && words.names.undo.includes(asked.tool.id) ? { receipt: event.receipt } : null
  }
}

export function storyOf(events: readonly RunEventView[], words: Words): StoryItem[] {
  const index = indexRun(events, words.names)
  const top: StoryItem[] = []
  /** The groups by their key: of a holder, of one item, of a branch and of a helper. */
  const groups = new Map<string, StoryGroup>()

  function groupIn(list: () => StoryItem[], key: string, step: StepState, text: string): StoryGroup {
    let group = groups.get(key)
    if (!group) {
      group = { kind: 'group', key, number: step.first, at: step.startedAt, text, tone: 'plain', items: [] }
      groups.set(key, group)
      list().push(group)
    }
    return group
  }

  /** The group of a step that holds others. Its text comes at the end, when it is known how many there were. `first`: an agent can have worked for long before it asked somebody. */
  const groupOf = (holder: StepState, first = holder): StoryGroup => groupIn(() => listFor(holder), holder.key, first, '')

  /** The list in which the lines of a step stand. */
  function listFor(step: StepState): StoryItem[] {
    const { callerKey, id } = placeOf(step.key)
    const caller = callerKey === null ? undefined : index.steps.get(callerKey)
    if (caller) return groupIn(() => groupOf(caller, step).items, `helper ${step.key}`, step, step.kind === 'worker' ? words.step(step.key) : words.sentence('runs.story.helper', { helper: words.step(step.key) })).items

    let inner = id
    let holder = step.holder === null ? undefined : index.steps.get(step.holder)
    while (holder && !isHolder(holder)) {
      inner = placeOf(holder.key).id
      // a helper's own `choose`, and so on: they stand where the step around them stands
      if (placeOf(holder.key).callerKey !== null) return listFor(holder)
      holder = holder.holder === null ? undefined : index.steps.get(holder.holder)
    }
    if (!holder) return top
    const around = holder
    if (isLoop(around)) {
      const place = placeIn(step, around)
      const text = words.sentence(around.kind === 'each' ? 'runs.story.item' : 'runs.story.round', { place })
      return groupIn(() => groupOf(around).items, itemKey(around, place), step, text).items
    }
    const branch = nameIn(words.names.steps, inner)?.branch
    return branch === undefined ? groupOf(around).items : groupIn(() => groupOf(around).items, `${around.key} branch ${branch}`, step, words.sentence('runs.quoted', { text: branch })).items
  }

  const seen = new Set<string>()
  /** What a step shows of the way to it: its group, and which branch was taken. */
  function arrive(step: StepState, view: RunEventView): void {
    if (seen.has(step.key)) return
    seen.add(step.key)
    // an item stands there also when nothing in it is worth a sentence, and a list also when it is empty
    if (isHolder(step)) groupOf(step)
    const list = listFor(step)
    const holder = step.holder === null ? undefined : index.steps.get(step.holder)
    const branch = nameIn(words.names.steps, placeOf(step.key).id)?.branch
    if (holder?.kind !== 'choose' || branch === undefined || seen.has(`branch ${holder.key}`)) return
    seen.add(`branch ${holder.key}`)
    list.push({ kind: 'line', number: view.number, beside: 'chosen', at: view.at, text: words.sentence('runs.story.chosen', { step: words.stepTitle(holder.key), branch }), tone: 'plain', facts: [], values: 'shown' })
  }

  const waitingSteps = new Set<string>()
  const receiptOf = receiptsOf(events, index, words)
  const gone = goneDrafts(events)
  for (const view of events) {
    const { event } = view
    if (event.type === 'newer') {
      top.push({ kind: 'line', number: view.number, at: view.at, ...sentenceOf(view, index, words), values: view.values })
      continue
    }
    const stepKey = index.stepOf(event)
    const step = stepKey === null ? undefined : index.steps.get(stepKey)
    if (step) arrive(step, view)
    if (!isTold(event, index)) continue
    const sentence = sentenceOf(view, index, words)
    const waits = isWaiting(event, index)
    if (waits && step) waitingSteps.add(step.key)
    const tone = waits === undefined ? sentence.tone : waits ? 'waiting' : 'plain'
    ;(step ? listFor(step) : top).push({ kind: 'line', number: view.number, at: view.at, ...sentence, tone, values: view.values, ...(view.bytes !== undefined && { bytes: view.bytes }), ...receiptOf(event), ...madeBy(view, gone) })
  }

  // what is going on now stands at the end of its place, unless it is told already what it waits for
  if (index.isKnown && !index.finished && !index.isPaused) {
    for (const step of index.steps.values()) {
      if (step.result !== null || isHolder(step) || step.kind === 'choose' || waitingSteps.has(step.key)) continue
      listFor(step).push({ kind: 'line', number: step.first, beside: 'open', at: step.startedAt, text: words.sentence('runs.story.stepOpen', { step: words.step(step.key) }), tone: 'waiting', facts: [startedRun(step.key, words)].filter((fact) => fact !== null), values: 'shown' })
    }
  }

  headlines(index, groups, words)
  return top
}

const itemKey = (loop: StepState, place: number): string => `${loop.key} item ${place}`

/** The item or the round of the loop in which a step stands, from 1. */
const placeIn = (step: StepState, loop: StepState): number => placeOf(step.key).places[placeOf(loop.key).places.length] ?? 0

type ItemState = 'done' | 'failed' | 'open' | 'broken'
const WORKERS = [['done', 'runs.story.workersDone'], ['failed', 'runs.story.workersFailed'], ['broken', 'runs.story.workersBroken'], ['open', 'runs.story.workersOpen']] as const satisfies ReadonlyArray<readonly [ItemState, TextKey]>
const TONES: Record<ItemState, Tone> = { done: 'good', failed: 'bad', open: 'waiting', broken: 'plain' }

/** As bad as the worst step in it. */
function together(steps: readonly StepState[], index: RunIndex): ItemState {
  if (steps.some((step) => step.result === null)) return index.finished ? 'broken' : 'open'
  if (steps.some((step) => step.result === 'failed')) return 'failed'
  return steps.some((step) => step.result === 'canceled') ? 'broken' : 'done'
}

/** The texts and the tones of the groups, when everything in them is known. */
function headlines(index: RunIndex, groups: ReadonlyMap<string, StoryGroup>, words: Words): void {
  /** For each loop the steps of each of its items that count, however deep they stand, and the one that ended or began last. */
  const loops = new Map<string, Map<number, { steps: StepState[]; latest: StepState }>>()
  const lastOf = (step: StepState): number => step.last ?? step.first
  for (const step of index.steps.values()) {
    let { isPast } = step
    for (let holder = step.holder; holder !== null; ) {
      const around = index.steps.get(holder)
      if (!around) break
      if (isLoop(around)) {
        const items = loops.get(holder) ?? new Map<number, { steps: StepState[]; latest: StepState }>()
        loops.set(holder, items)
        const place = placeIn(step, around)
        const item = items.get(place) ?? { steps: [], latest: step }
        items.set(place, item)
        if (!isPast) item.steps.push(step)
        if (lastOf(step) > lastOf(item.latest)) item.latest = step
      }
      isPast ||= around.isPast
      holder = around.holder
    }
  }

  /** By the step that plans: those who do its work. */
  const workers = Map.groupBy([...index.steps.values()].filter(({ kind }) => kind === 'worker'), ({ holder }) => holder)
  for (const step of index.steps.values()) {
    const helper = groups.get(`helper ${step.key}`)
    if (helper) helper.tone = TONES[together([step], index)]
    const group = groups.get(step.key)
    if (!group) continue
    const name = words.step(step.key)
    const team = workers.get(step.key)
    if (team) {
      const count = (state: ItemState): number => team.filter((one) => together([one], index) === state).length
      const said = WORKERS.flatMap(([state, text]) => (count(state) > 0 ? [words.t(text, { count: count(state) })] : []))
      group.text = words.sentence('runs.story.loop', { step: name, counts: said.join(', ') })
      group.tone = count('open') > 0 ? 'waiting' : count('failed') > 0 ? 'bad' : 'plain'
      // they begin side by side, and any of them can be the first in the record
      const numbers = new Map(team.map(({ key }) => [`helper ${key}`, words.workerOf(key) ?? 0]))
      const placeIn = (item: StoryItem): number => (item.kind === 'group' ? (numbers.get(item.key) ?? 0) : 0)
      group.items.sort((a, b) => placeIn(a) - placeIn(b))
      continue
    }
    if (!isLoop(step)) {
      group.text = words.sentence(step.kind === 'parallel' ? 'runs.story.branches' : 'runs.story.helpers', { step: name })
      group.tone = step.result === 'done' ? 'plain' : TONES[together([step], index)]
      continue
    }
    const counts: Record<ItemState, number> = { done: 0, failed: 0, open: 0, broken: 0 }
    for (const [place, { steps, latest }] of loops.get(step.key) ?? []) {
      // the run went back and has not begun anew yet
      const isBetween = latest.isPast && latest.result === 'canceled'
      const state = isBetween ? (index.finished ? 'broken' : 'open') : together(steps, index)
      counts[state]++
      const item = groups.get(itemKey(step, place))
      if (item) item.tone = TONES[state]
    }
    const count = counts.done + counts.failed + counts.open + counts.broken
    const said =
      step.kind === 'repeat'
        ? [words.t('runs.story.rounds', { count })]
        : [
            ...(counts.done > 0 ? [words.t('runs.story.itemsDone', { count: counts.done })] : []),
            ...(counts.failed > 0 ? [words.t('runs.story.itemsFailed', { count: counts.failed })] : []),
            ...(counts.broken > 0 ? [words.t('runs.story.itemsBroken', { count: counts.broken })] : []),
            ...(counts.open > 0 ? [words.t('runs.story.itemsOpen', { count: counts.open })] : []),
          ]
    if (count > 0) group.text = words.sentence('runs.story.loop', { step: name, counts: said.join(', ') })
    else group.text = words.sentence(step.result === null ? 'runs.story.stepOpen' : 'runs.story.loopEmpty', { step: name })
    group.tone = step.result === null && !index.finished ? 'waiting' : step.result === 'failed' || counts.failed > 0 ? 'bad' : 'plain'
  }
}
