/**
 * A test case out of a try that is over (STU-10): `tests/<id>.yaml` with the same input, the same answers of people, and what came of it as
 * what has to come of it again. What the business systems hold before it, no try can know: the person says it in `start`.
 */
import { writeFile, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import { SaidByOthers } from '@nexgile/agent-spec/make-tests'
import { byPlace, filePath, walkSteps, withTextsAsFiles, type Json, type PackageTest, type TestFile } from '@nexgile/agent-spec/schema'
import type { TryAsk, TryStep } from '@nexgile/agent-spec/studio-link'
import type { StudioTry, StudioTryFile } from '@nexgile/platform-client'
import { asMadeUp, withGiven } from '../given/given'
import { othersOf } from './other-answers'
import { stepIdOf } from './standing'
import { thingOf } from './start'
import type { SeenTry } from './seen'

export interface MadeTest {
  path: string
  /** The file, or why there can be none: a sentence of the package. */
  text: { ok: true; text: string } | { ok: false; problem: string }
  /** A workflow that a step started asked somebody. A test names only the step, and not in which workflow it stands. */
  hasInnerAnswers: boolean
}

const INSIDE = '>'
/** `Lamp arrived broken` as `lamp-arrived-broken`. A title in other letters has no such name, and gets `other`. */
export function idFrom(title: string, taken: (id: string) => boolean, other = 'try'): string {
  const plain = title.normalize('NFKD').replaceAll(/\p{M}/gu, '').toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '')
  const base = plain === '' ? other : plain
  for (let count = 1; ; count++) {
    const id = count === 1 ? base : `${base}-${count}`
    if (!taken(id)) return id
  }
}

/** What a test has in the place of a file that was handed in, by its id: Studio keeps that one for the try, and a package holds only texts. Null: nothing. */
export type KeptAsMadeUp = (id: string) => TestFile | null
/** The files of a try that were handed in, each once, as its input and its answers have them. */
export function handedInOf({ said }: Pick<SeenTry, 'said'>, files: readonly StudioTryFile[]): Array<{ id: string; name: string }> {
  const all = [...files, ...said.flatMap(({ what, problem }) => (problem === null && what.do === 'answer' ? (what.files ?? []) : []))]
  return [...new Map(all.flatMap(({ file, name }) => (file === undefined ? [] : [[file, { id: file, name }] as const]))).values()]
}

type Answer = NonNullable<PackageTest['answers']>[number]
interface Given { step: TryStep; answer: Answer }

/** The answers of the try, by the step that asked, in the order in which a test gives them. Whoever was asked in vain has one too: that nobody answers. */
export function answersOf(steps: readonly TryStep[], { try: { state }, said }: Pick<SeenTry, 'try' | 'said'>, compare: (a: string, b: string) => number, kept: KeptAsMadeUp): { answers: Answer[]; isInner: boolean } {
  const given: Given[] = []
  for (const { what, problem } of said) {
    if (problem !== null || what.do === 'go_on') continue
    const step = steps.find(({ asks }) => asks.some(({ id }) => id === what.ask))
    const ask = step?.asks.find(({ id }) => id === what.ask)
    if (!step || !ask) continue
    given.push({ step, answer: { ...whoOf(step, ask), ...(what.do === 'decide' ? { answer: what.answer, ...(what.reason && { reason: what.reason }) } : { value: { ...what.answer, ...filesOfAnswer(what.files ?? [], kept) } as Record<string, never> }) } })
  }
  for (const step of steps) {
    for (const ask of step.asks) {
      if (!wasInVain(ask, step, steps, state)) continue
      const next = given.findIndex(({ step: other }) => (other.endedAt ?? LAST) > (step.endedAt ?? LAST))
      given.splice(next === -1 ? given.length : next, 0, { step, answer: { ...whoOf(step, ask), answer: 'none' } })
    }
  }
  // only the answers for one step change places among themselves
  const inOrder = new Map([...Map.groupBy(given, ({ answer }) => answer.step)].map(([id, ofStep]) => [id, asTestGives(ofStep, compare).values()]))
  return { answers: given.map(({ answer }) => inOrder.get(answer.step)!.next().value!.answer), isInner: given.some(({ step }) => step.key.includes(INSIDE)) }
}

const whoOf = ({ key }: TryStep, { role }: TryAsk): Pick<Answer, 'step' | 'by'> => ({ step: stepIdOf(key), by: `role:${role.replace(/^role:/, '')}` })

/** After every time that a Runtime writes. */
const LAST = '~'
const ENDS_OF_WAITING: ReadonlySet<TryAsk['state']> = new Set(['given', 'refused', 'answered', 'over'])
/**
 * Whether the run stood still while this was asked, and went on without an answer: because its time was over, or that of the run, or because something
 * else came first. A test stands still there too, and does not pass when it says nothing about it. What was taken back before the run stood still nobody
 * had to answer, and a test does not come to it.
 */
function wasInVain({ state, about }: TryAsk, { key, startedAt }: TryStep, steps: readonly TryStep[], end: StudioTry['state']): boolean {
  if (state !== 'withdrawn') return state === 'over'
  // everybody had said yes, and nothing came of it any more
  if (about.kind === 'approval' && about.given >= about.needed) return false
  const cameFirst = ({ key: other, kind, endedAt, asks }: TryStep) => other !== key && endedAt !== null && startedAt !== null && endedAt > startedAt && (kind === 'wait' || asks.some((one) => ENDS_OF_WAITING.has(one.state)))
  const isRunOver = ({ key: outer, problem }: TryStep) => problem?.code === 'run_overdue' && key.startsWith(`${outer}${INSIDE}`)
  return end === 'overdue' || steps.some((other) => isRunOver(other) || cameFirst(other))
}

const filesOfAnswer = (files: readonly StudioTryFile[], kept: KeptAsMadeUp): Record<string, TestFile> =>
  Object.fromEntries(asMadeUp(files, kept).map(({ path, name, text }) => [String(path[0]), { name, ...(text !== undefined && { text }) }]))

/** A person answers items that wait side by side in any order. A test answers all that wait at one time, in the order of their list. */
function asTestGives(given: readonly Given[], compare: (a: string, b: string) => number): Given[] {
  const [first] = given
  if (!first) return []
  const { endedAt } = first.step
  const isBeside = ({ step }: Given) => step === first.step || endedAt === null || step.startedAt === null || step.startedAt < endedAt
  return [...given.filter(isBeside).sort((a, b) => compare(a.step.key, b.step.key)), ...asTestGives(given.filter((one) => !isBeside(one)), compare)]
}

const STATES = { done: 'done', failed: 'failed', overdue: 'overdue' } as const

/** The end step that was reached, and each action with how often it was done. */
function expectOf(model: PackageModel, one: StudioTry, steps: readonly TryStep[]): PackageTest['expect'] {
  const done = new Map<string, number>()
  for (const { tools } of steps) for (const { kind, id, state } of tools) if (kind === 'action' && state === 'done') done.set(id, (done.get(id) ?? 0) + 1)
  const results = new Map<string, string>()
  if (one.start.kind === 'workflow' && Object.hasOwn(model.workflows, one.start.id)) walkSteps(model.workflows[one.start.id]!, (step) => { if (step.kind === 'end') results.set(step.id, step.result) })
  const end = steps.findLast(({ kind, key, state }) => kind === 'end' && state === 'done' && !key.includes(INSIDE))
  const result = end && results.get(end.id)
  return {
    ...(result !== undefined && { result }), state: STATES[one.state as keyof typeof STATES],
    ...(done.size > 0 && { actions: [...done].map(([action, times]) => ({ action, times })) }),
  }
}

/** `hasSystems`: the package reaches business systems. `asksOthers`: a flow or an agent of another package has answered. */
const noteOn = ({ hasSystems, asksOthers }: { hasSystems: boolean; asksOthers: boolean }): string =>
  [
    '# Made from a try in Studio.', ...(hasSystems ? [' Before it can pass, say in "start" what the business systems hold, such as the invoice of this case.'] : []),
    ...(asksOthers ? ['\n# "others" holds what flows and agents of other packages answered. None of them works in this test.'] : []),
    `\n# ${hasSystems || asksOthers ? 'Then look' : 'Look'} at "expect": it says what came of the try, and only you know whether that was right.\n`,
  ].join('')

/** Everything in a try that no model wrote: what it was given, what systems gave, and what people said. */
function givenIn({ steps, said }: Pick<SeenTry, 'steps' | 'said'>, { input, files }: { input: unknown; files: readonly StudioTryFile[] }): SaidByOthers {
  const given = new SaidByOthers()
  given.add(input as Json)
  for (const { text } of files) if (text) given.add(text)
  for (const { what } of said) given.add(what as unknown as Json)
  for (const { tools } of steps) for (const { output } of tools) if (output && 'value' in output) given.add(output.value as Json)
  return given
}

/** A test of a package begins with a workflow or with an agent. */
export const canBeTest = ({ state, start }: Pick<StudioTry, 'state' | 'start'>): boolean => start.kind !== 'step' && Object.hasOwn(STATES, state)

export function testOf({ model, files }: { model: PackageModel; files: PackageFiles }, seen: SeenTry, given: { input: unknown; files: readonly StudioTryFile[] }, title: string, kept: KeptAsMadeUp): MadeTest {
  const { try: one, steps } = seen
  const id = idFrom(title, (name) => files.has(filePath('tests', name)))
  const { answers, isInner } = answersOf(steps, seen, byPlace(model.workflows, one.start.id), kept)
  const shape = thingOf(model, one.start)?.input
  const others = othersOf(model, one.start, steps, givenIn(seen, given))
  const input = shape ? withTextsAsFiles(shape, withGiven(shape, given.input, asMadeUp(given.files, kept))) : given.input
  const test: PackageTest = {
    id, title, [one.start.kind]: one.start.id, at: one.startedAt.replace(/\.\d+Z$/, 'Z'), input: input as PackageTest['input'], ...(answers.length > 0 && { answers }), ...(others.length > 0 && { others }), expect: expectOf(model, one, steps),
  }
  const written = writeFile('tests', id, test)
  return { path: filePath('tests', id), text: written.ok ? { ok: true, text: noteOn({ hasSystems: Object.keys(model.connections?.connections ?? {}).length > 0, asksOthers: others.length > 0 }) + written.text } : { ok: false, problem: written.problems[0]!.message }, hasInnerAnswers: isInner }
}
