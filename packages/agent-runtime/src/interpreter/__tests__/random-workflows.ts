/**
 * Made-up workflows of every kind of step, inside each other, and what has to come out of them. `expected` says it in the plainest way: it goes
 * through the steps one after the other, without an engine, a clock or anything side by side. The interpreter has to come to the same.
 */
import { checkExpressions } from '@nexgile/agent-spec/places'
import { type AgentPackage, type Step, type Workflow, walkSteps, WorkflowSchema } from '@nexgile/agent-spec/schema'
import { MadeUpBoxes } from '../../box/testing/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { NotKept } from '../../knowledge-bases/from-runs.ts'
import { type MadeUpPlans, MemoryBases, MemoryComputers, MemoryGateway, MemoryWorkbenches, MemoryWorkflows, planReply, scoreReply, ScriptedModel, SystemSays } from '../../testing/index.ts'
import type { Functions } from '../services.ts'
import { packageWith, workflowFile } from './made-up.ts'
import { type Random, randomFrom } from '../../testing/random.ts'

export const INPUT = { yes: true, no: false, none: [], some: ['A', 'B', 'A'], many: ['1', '2', '3', '4', '5', '6', '7'] }
const INPUT_SCHEMA = {
  type: 'object',
  properties: { yes: { type: 'boolean' }, no: { type: 'boolean' }, absent: { type: 'string' }, ...Object.fromEntries(['none', 'some', 'many'].map(name => [name, { type: 'array', maxItems: 9, items: { type: 'string' } }])) },
  required: ['yes', 'no', 'none', 'some', 'many'],
}
const base = packageWith(workflowFile('inner', '- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: R-1 } }'), ['scripts/count.py', 'def run(input):\n    return 1\n'], ['judges/right.yaml', 'id: right\ntitle: Is it right?\nquestion: Is it right?\nscale: yes_no\nown_model: allowed\n'])

/** What the world outside does. It follows from the name of the step alone, so a step that is done again meets the same. */
export type Fate = 'done' | 'refused' | 'not_sent'
/** The fate of the step with this name. A test can give another one, for a world that somebody has repaired meanwhile. */
export type FateOf = (name: string, key?: string) => Fate
export function fateOf(seed: number, key: string): Fate {
  const luck = randomFrom(seed ^ Bun.hash.crc32(key)).below(20)
  return luck < 17 ? 'done' : luck < 19 ? 'refused' : 'not_sent'
}
/** `ask/2` for `ask/2/again-2` and `ask/2/back-1`: what a step meets outside does not depend on how often it is done. */
export const placeOf = (key: string): string => key.replace(/\/(?:again|back)-\d+/g, '')
/** `run-flow>s5` for `run-flow~~>s5`: a run that repeats another one meets outside what that one has met. */
export const nameOfRun = (runId: string): string => placeOf(runId).replaceAll('~', '')
/** Whether the invoice is paid that the step with this place reads: this ends a `repeat`. */
export type PaidOf = (seed: number, place: string) => boolean
export const isPaid: PaidOf = (seed, key) => randomFrom(seed ^ Bun.hash.crc32(`paid ${key}`)).below(2) === 0

export interface MadeUp {
  seed: number
  pkg: AgentPackage
  workflow: Workflow
}

/** A result with this name fails: letters are no number. */
const NO_NUMBER = 'no_number'
/** A value that no run has: a file that needs it is not written. */
const NOT_THERE = '${input.absent}'
/** What the workflow keeps: `ROUNDS` counts, and into `FEW` nothing of a step here fits. */
const ROUNDS = 'rounds'
const FEW = 'few'
const KEPT = { [ROUNDS]: { schema: { type: 'integer' }, begin: 0, keep: '30d' }, [FEW]: { schema: { type: 'integer', maximum: 3 }, keep: '30d' } }

class Maker {
  private count = 0
  /** Steps that are done once for each item of a list. */
  private items = 0
  constructor(
    private readonly random: Random,
    private left: number,
    private readonly doesMore = false,
  ) {}

  list(depth: number, most: number): JsonObject[] {
    const { random } = this
    const steps: JsonObject[] = []
    const isSequence = random.below(2) === 0
    for (let length = 1 + random.below(most); length > 0 && (this.left > 0 || steps.length === 0); length--) {
      const before = isSequence ? steps.slice(-1) : steps.filter(() => random.below(3) === 0)
      const step = this.step(depth, before.map(({ id }) => id as string))
      if (!isSequence) step.after = before.map(({ id }) => id!)
      steps.push(step)
    }
    // The order of the file says nothing when every step names what comes before it
    return isSequence ? steps : random.shuffle(steps)
  }

  private step(depth: number, before: readonly string[]): JsonObject {
    const { random } = this
    this.left--
    const id = `s${++this.count}`
    const kinds = ['read', 'read', 'action', 'rule', 'ask', 'code', 'data', 'remember', 'wait', 'event', 'workflow', ...(depth < 3 ? ['choose', 'parallel', 'each', 'repeat', 'choose', 'parallel', 'each', 'repeat'] : []), ...(random.below(5) < 2 ? ['end'] : [])]
    if (this.doesMore) kinds.push('read', 'read', 'action', 'action', 'action', 'action')
    const step: JsonObject = { id, title: id, ...this.kind(random.pick(kinds), depth, id) }
    const luck = random.below(10)
    if (luck === 0) step.when = '${input.no}'
    else if (luck === 1) step.when = '${input.yes}'
    else if (luck < 5 && before.length > 0) step.when = `${random.pick(['', 'not '])}is_missing(\${steps.${random.pick(before)}.output})`
    else if (this.doesMore && step.kind !== 'end' && before.length > 0) step.when = `not is_missing(\${steps.${random.pick(before)}.output})`
    if (step.kind !== 'end' && random.below(3) > 0) {
      step.on_failure = random.pick([() => 'continue', () => 'stop', () => ({ steps: this.list(3, 2), then: random.pick(['stop', 'continue']) })])()
    }
    return step
  }

  private kind(kind: string, depth: number, id = ''): JsonObject {
    const { random } = this
    const inside = () => this.list(depth + 1, 3)
    switch (kind) {
      case 'read': return { kind, read: 'get-invoice', with: { invoiceId: 'R-1' }, ...(random.below(3) === 0 && { retry: { attempts: 2, wait: '1s' } }) }
      // The same action happens once in a case, so each step has its own
      case 'action': return { kind, action: 'book-refund', with: { invoiceId: id, amount: '40.00' } }
      case 'rule':
        if (this.count % 2 === 0) return this.scored(id)
        return { kind, rule: 'refund-allowed', with: { amount: '40.00', status: 'paid' } }
      // every second one is a script, so the seeds give what they gave before there were scripts
      case 'code':
        if (this.count % 2 === 0) return { kind, connection: 'own', function: 'f', version: '1', output: { type: 'integer' } }
        return { kind: 'script', language: 'python', script: 'count', input: { type: 'object', properties: { id: { type: 'string' }, run: { type: 'string' } } }, with: { id, run: '${run.id}' }, output: { type: 'integer' }, ...(this.count % 3 === 0 && { retry: { attempts: 2, wait: '1s' } }) }
      // both do nothing outside, so what they find in their lists decides how they go. Every third one writes a file, and the seeds give what they gave before
      case 'data': {
        const [list, fails] = [random.pick(['none', 'some', 'many']), random.below(8) === 0]
        if (this.count % 3 === 0) return { kind: 'write-file', name: id, as: 'md', content: '{{who}} {{#list}}{{.}} {{/list}}', with: { who: fails ? NOT_THERE : id, list: `\${input.${list}}` } }
        // and every third one signs, or opens a text that nobody has locked
        if (this.count % 3 === 1) return { kind: 'protect', key: 'bank-box', value: `"It is ${id}."`, ...(fails ? { do: 'decrypt', way: 'aes-256-gcm' } : { do: 'sign', way: 'hmac-sha256' }) }
        return { kind, results: { twice: `\${steps.${id}.output.count} * 2`, count: `len(\${input.${list}})`, ...(fails && { [NO_NUMBER]: 'parse_number(join(${input.some}, ""), "en")' }) } }
      }
      // every third one lets an agent plan its work, and the seeds give what they gave before
      case 'remember': {
        const doesNotFit = random.below(8) === 0
        if (this.count % 3 === 0) return { kind: 'plan', agent: 'letter-reader', goal: 'Say what both letters want.', with: { invoiceId: id, letter: 'Please.' }, tools: [], at_once: 2, max: 4, rounds: 2, budget: { money: { amount: '9.00', currency: 'EUR' } } }
        // and some others keep documents in a knowledge base, for which a part of them waits
        if (this.count % 3 === 1) return this.keeps(id)
        return { kind, ...(doesNotFit ? { name: FEW, set: 5000 } : { name: ROUNDS, add: 1 }) }
      }
      case 'workflow': return { kind, workflow: 'inner' }
      case 'ask': return { kind, to: 'role:finance-lead', question: 'Why?', form: [{ id: 'why', label: 'Why', kind: 'text' }], deadline: '1h' }
      case 'wait': {
        const wait = { kind, for: random.pick(['1m', '30m', '3h']) }
        return this.count % 5 === 0 ? wait : this.scored(id)
      }
      // some work on a computer or on a workbench instead, and the seeds give what they gave before
      case 'event':
        if (this.count % 3 === 2) return { kind: 'workbench', agent: 'letter-reader', goal: 'Read the files.', with: { invoiceId: id, letter: 'Please.' }, workbench: { image: 'python', commands: 9, keep: '1d' }, timeout: '30m', budget: { money: { amount: '9.00', currency: 'EUR' } } }
        if (this.count % 2 === 1) return { kind: 'computer', agent: 'letter-reader', goal: 'Read the prices.', with: { invoiceId: id, letter: 'Please.' }, browser: { connection: 'portal', sites: ['portal.example.com'], start: 'https://portal.example.com/' }, timeout: '30m', budget: { money: { amount: '9.00', currency: 'EUR' } } }
        return { kind: 'wait', event: 'paid', key: "'R-1'", deadline: '2h' }
      case 'end': return { kind, result: random.pick(['closed', 'refused']), state: random.pick(['done', 'done', 'failed']) }
      case 'choose': {
        const whens = random.pick([['${input.yes}', '${input.yes}'], ['${input.no}', '${input.yes}'], ['${input.no}', '${input.no}'], ['${input.no}']])
        return { kind, branches: whens.map(when => ({ ...this.branch(inside()), when })), ...(random.below(2) === 0 && { otherwise: { steps: inside() } }) }
      }
      case 'parallel': return { kind, branches: Array.from({ length: 1 + random.below(3) }, () => this.branch(inside())), ...(random.below(3) === 0 && { at_once: 1 }) }
      case 'each': {
        this.items++
        const each = { kind, items: `\${input.${random.pick(['none', 'some', 'some', 'many'])}}`, at_once: 1 + random.below(3), max: 5, steps: inside() }
        this.items--
        return each
      }
      default: {
        // Its result is always there after it, or the round has failed
        const look = { id: `s${++this.count}`, title: 'Look', ...this.kind('read', 3) }
        const others = random.below(2) === 0 ? inside().map(step => (Array.isArray(step.after) ? { ...step, after: [look.id, ...step.after] } : step)) : []
        return { kind: 'repeat', max: 1 + random.below(3), until: `\${steps.${look.id}.output.status} == 'paid'`, steps: [look, ...others] }
      }
    }
  }

  /** A step that asks a model for a score. The question names the step, so what the model says follows from it. It stands in the place of others, and the seeds give what they gave before. */
  private scored(id: string): JsonObject {
    const asks = { model: 'small', budget: { money: { amount: '9.00', currency: 'EUR' } } }
    switch (this.count % 3) {
      case 0: return { kind: 'classify', question: id, of: '${input.some}', classes: ['a', 'b', 'c'].map(one => ({ id: one, title: one, description: one })), ...asks }
      case 2: return { kind: 'rank', items: `\${input.${this.count % 2 === 0 ? 'none' : 'many'}}`, by: id, max: 9, ...asks }
      default: return { kind: 'improve', agent: 'letter-reader', with: { invoiceId: id, letter: 'Please.' }, score: { judges: ['right'] }, good_from: '1', at_once: 1 + (this.count % 2), max: 2, budget: asks.budget }
    }
  }

  /** One document or several, in every way in which a step can bring them. What happens to them follows from the name of the step. */
  private keeps(id: string): JsonObject {
    const [isList, look] = [this.items === 0 && this.count % 2 === 0, this.count % 5 === 0]
    const key: JsonObject = isList ? { items: '${input.many}', key: `${id}-\${item}` } : { key: `${id}${this.items > 0 ? '-${index}' : ''}` }
    const then: JsonObject = this.count % 4 < 2 ? { then: 'wait', deadline: '2h' } : { then: 'go_on' }
    return { kind: 'keep-in-knowledge', connection: 'solved', ...key, ...(look ? { look } : { text: `It is ${id}.`, ...then }) }
  }

  private branch(steps: JsonObject[]): JsonObject {
    return { id: `b${++this.count}`, title: 'Branch', steps }
  }
}

export interface MakeOptions {
  /** About the most steps. */
  most?: number
  deadline?: string
  /** More reads and actions, and most steps only if one before them has a result. So many actions rest on what was read. */
  doesMore?: boolean
}

/** One workflow that the check of packages finds right, the same for the same seed. */
export function madeUpWorkflow(seed: number, options: MakeOptions = {}): MadeUp {
  for (let from = seed; ; from += 1_000_000) {
    const made = tried(from, options)
    // Such as a condition about a step behind an `end`, which is never finished
    if (!checkExpressions(made.pkg).some(({ severity }) => severity === 'error')) return made
  }
}

function tried(seed: number, { most = 25, deadline = '30d', doesMore }: MakeOptions): MadeUp {
  const maker = new Maker(randomFrom(seed), most, doesMore)
  const steps = maker.list(0, 6)
  const file = { id: 'flow', title: 'Flow', time_zone: 'Europe/Berlin', case: { key: '${run.id}' }, triggers: [], input: INPUT_SCHEMA, kept: KEPT, deadline, steps, ...(seed % 3 === 0 && { on_failure: { steps: maker.list(3, 2) } }) }
  const read = WorkflowSchema.safeParse(file)
  if (!read.success) throw new Error(`The seed ${seed} gives no workflow: ${JSON.stringify(read.error.issues.slice(0, 2))}`)
  return { seed, workflow: read.data, pkg: { ...base, workflows: { ...base.workflows, flow: read.data } } }
}

/** A plan with two workers side by side, and a third one that needs what they have found. */
const PLANS: MadeUpPlans = {
  plan: () => ({ why: 'There are two.', jobs: [{ id: 'letters', title: 'Letters', what: 'Read it.', parts: ['A', 'B'] }] }),
  look: ({ came }) => (came.length > 1 ? { why: 'All is there.', enough: true, jobs: [] } : { why: 'It has to be put in order.', enough: false, jobs: [{ id: 'order', title: 'Order', what: 'Put it in order.', needs: ['letters'] }] }),
  job: () => ({ result: 'It is late.' }),
  whole: () => ({ amount: '40.00', reason: 'late' }),
}

/** The systems outside for this workflow. `nameOf` gives a run the name by which its fate is known: `run-flow`, and `run-flow>s5` for one that its step s5 started. */
export function outsideOf({ seed }: MadeUp, nameOf: (runId: string) => string = nameOfRun, of: FateOf = name => fateOf(seed, name), onBooked: (invoice: string) => void = () => {}): { models: ScriptedModel; bases: MemoryBases; computers: MemoryComputers; workbenches: MemoryWorkbenches; gateway: MemoryGateway; functions: Functions['call']; boxes: MadeUpBoxes } {
  const act = (runId: string, key: string) => {
    const fate = of(nameOf(runId) + key)
    if (fate !== 'done') throw new SystemSays(fate, fate)
  }
  return {
    models: new ScriptedModel(async request => {
      const id = /^(?:The question|What counts): (s\d+)\n|"invoiceId": "(s\d+)"/.exec(request.messages[0]!.text)
      if (id && of(nameOf(request.runId!) + (id[1] ?? id[2])) !== 'done') return { fails: 'filtered' }
      return (await planReply(request, PLANS)) ?? scoreReply(request, { classOf: (_given, titles) => ({ [titles[0]!]: 50, b: 50 }), pointsOf: entry => entry.length }) ?? '{"amount":"40.00","reason":"late"}'
    }),
    computers: new MemoryComputers(),
    bases: new MemoryBases({
      waits: () => true,
      onAsked: ({ scope, id }) => {
        const fate = of(nameOf(scope.runId) + id)
        if (fate !== 'done') throw new NotKept(fate, 'No.', fate === 'not_sent')
      },
    }),
    workbenches: new MemoryWorkbenches(),
    gateway: new MemoryGateway({
      reads: { 'get-invoice': { run: (_input, { scope, requestKey }) => (act(scope.runId, placeOf(requestKey)), { invoiceId: 'R-1', amount: '40.00', status: isPaid(seed, placeOf(requestKey)) ? 'paid' : 'open' }) } },
      actions: { 'book-refund': { key: ['invoiceId'], run: ({ invoiceId }, { scope }) => (act(scope.runId, String(invoiceId)), onBooked(String(invoiceId)), { refundId: 'G-1' }) } },
    }),
    functions: async ({ scope, requestKey }) => (of(nameOf(scope.runId) + placeOf(requestKey)) === 'done' ? { kind: 'done', output: 1 } : { kind: 'failed', code: 'refused', message: 'No.', again: false }),
    boxes: new MadeUpBoxes(({ id, run }) => (of(nameOf(run as string) + (id as string)) === 'done' ? { result: 1 } : { kind: 'broke_off', limit: 'time', output: '', errors: '', times: { waitedMs: 0, startMs: 0, tookMs: 0 } })),
  }
}

/** The world outside for this workflow, with everything in memory. */
export const worldOf = (made: MadeUp): MemoryWorkflows => new MemoryWorkflows(made.pkg, outsideOf(made))

/** What people and other systems do, whenever nothing is at work. */
export const reactOf = ({ seed }: MadeUp, of: FateOf = name => fateOf(seed, name)) => async (workflows: MemoryWorkflows): Promise<boolean> => {
  const [question] = workflows.questions.open
  if (question) {
    if (of(RUN + placeOf(question.request.requestKey)) !== 'done') await workflows.questions.giveUp(question.questionId)
    else await workflows.questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { why: 'So.' } })
    return true
  }
  if (await workflows.bases?.bring()) return true
  const wait = workflows.waits.find(({ scope, step }) => of(nameOfRun(scope.runId) + placeOf(step)) === 'done')
  if (!wait) return false
  // It is heard once: until the step has gone on, another one of these waits may be told
  workflows.waits.splice(workflows.waits.indexOf(wait), 1)
  await workflows.engine.signal({ runId: wait.scope.runId, name: `event:${wait.step}`, signalId: wait.step, value: {} })
  return true
}

export const RUN = 'run-flow'
export const start = (workflows: MemoryWorkflows, more: Parameters<MemoryWorkflows['start']>[2] = {}): Promise<string> => workflows.start('flow', INPUT as unknown as JsonObject, more)

/** How often steps that came to this end have counted: so much more stands there afterwards. */
export function countedIn({ workflow }: Pick<MadeUp, 'workflow'>, steps: Record<string, string>): number {
  const counting = new Set<string>()
  walkSteps(workflow, step => void (step.kind === 'remember' && step.name === ROUNDS && counting.add(step.id)))
  return Object.entries(steps).filter(([key, state]) => state === 'done' && counting.has(key.split('/')[0]!)).length
}
export const roundsOf = ({ kept }: MemoryWorkflows): number => Number([...kept.values].find(([name]) => name.endsWith(`/flow/${ROUNDS}`))?.[1] ?? 0)

// --- What has to come out -----------------------------------------------------------------------------------------------------------------

type State = 'done' | 'failed' | 'skipped'
type End = 'finished' | 'failed' | { ended: 'done' | 'failed' }
export interface Expected {
  result: 'done' | 'failed'
  /** How each step ends that begins or is skipped, by its key. */
  steps: Record<string, State>
}

const STOPS = (ends: readonly End[]): End => (ends.includes('failed') ? 'failed' : (ends.find(end => typeof end === 'object') ?? 'finished'))

export function expected({ seed, workflow }: MadeUp, of: FateOf = name => fateOf(seed, name), paidOf: PaidOf = isPaid): Expected {
  const states: Record<string, State> = {}

  /** `known`: the steps outside whose results can be seen, true for one that has a result. */
  const list = (steps: readonly Step[], loops: readonly number[]): End => {
    const ends = new Map<string, End>()
    const known = new Map<string, boolean>()
    const before = (step: Step, index: number) => step.after ?? (index === 0 ? [] : [steps[index - 1]!.id])
    for (let left = steps.length; left > 0; left--) {
      const next = steps.findIndex((step, index) => !ends.has(step.id) && before(step, index).every(id => ends.get(id) === 'finished'))
      if (next < 0) break
      const step = steps[next]!
      const key = [step.id, ...loops].join('/')
      const mustBe = step.when?.includes('is_missing')
        ? known.get(/steps\.(\w+)\./.exec(step.when)![1]!) === step.when.startsWith('not ')
        : step.when !== '${input.no}'
      if (!mustBe) {
        states[key] = 'skipped'
        ends.set(step.id, 'finished')
        known.set(step.id, false)
        continue
      }
      let end = kind(step, key, loops)
      known.set(step.id, end === 'finished')
      states[key] = end === 'failed' ? 'failed' : 'done'
      if (end === 'failed' && step.kind !== 'end' && step.on_failure && step.on_failure !== 'stop') {
        if (step.on_failure === 'continue') end = 'finished'
        else {
          const after = list(step.on_failure.steps, loops)
          end = after === 'finished' ? (step.on_failure.then === 'continue' ? 'finished' : 'failed') : after
        }
      }
      ends.set(step.id, end)
    }
    // Of several stops the first in the file counts
    return STOPS(steps.flatMap(({ id }) => ends.get(id) ?? []))
  }

  const kind = (step: Step, key: string, loops: readonly number[]): End => {
    const outside = (name = RUN + key): End => (of(name, key) === 'done' ? 'finished' : 'failed')
    switch (step.kind) {
      case 'read': case 'code': case 'ask': return outside()
      case 'action': case 'script': case 'classify': case 'improve': case 'plan': case 'computer': case 'keep-in-knowledge': case 'workbench': return outside(RUN + step.id)
      // nobody is asked about an empty list
      case 'rank': return step.items.includes('none') ? 'finished' : outside(RUN + step.id)
      case 'data': return NO_NUMBER in step.results ? 'failed' : 'finished'
      case 'write-file': return step.with?.who === NOT_THERE ? 'failed' : 'finished'
      case 'protect': return step.do === 'decrypt' ? 'failed' : 'finished'
      case 'remember': return step.name === FEW ? 'failed' : 'finished'
      case 'wait': return step.event ? outside() : 'finished'
      case 'workflow': return outside(`${RUN}>${key}look`)
      case 'end': return { ended: step.state ?? 'done' }
      case 'choose': {
        const branch = step.branches.find(({ when }) => when === '${input.yes}') ?? step.otherwise
        return branch ? list(branch.steps, loops) : 'failed'
      }
      case 'parallel': return STOPS(step.branches.map(({ steps }) => list(steps, loops)))
      case 'each': {
        const items = INPUT[/input\.(\w+)/.exec(step.items)![1] as 'some']
        return items.length > step.max ? 'failed' : STOPS(items.map((_, index) => list(step.steps, [...loops, index + 1])))
      }
      case 'repeat': {
        for (let round = 1; round <= step.max; round++) {
          const end = list(step.steps, [...loops, round])
          if (end !== 'finished') return end
          if (paidOf(seed, [step.steps[0]!.id, ...loops, round].join('/'))) return 'finished'
        }
        return 'failed'
      }
      default: return 'finished'
    }
  }

  const end = list(workflow.steps, [])
  if (end === 'failed' && workflow.on_failure) list(workflow.on_failure.steps, [])
  return { result: end === 'failed' || (typeof end === 'object' && end.ended === 'failed') ? 'failed' : 'done', steps: states }
}
