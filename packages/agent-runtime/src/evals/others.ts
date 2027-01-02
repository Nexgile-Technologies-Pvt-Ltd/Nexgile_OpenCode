/**
 * Flows and agents of other packages in a test (FLW-5, docs/agents/other-packages.md#tests). When a test is given the other package, that one runs.
 * Else, or when the test says in `others` what comes back, the test answers itself: a release that has nothing but what is called stands in for the
 * other one. It runs like every release, in runs of its own, so all that the Runtime does around a call is tested too.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { example } from '@nexgile/agent-spec/make-tests'
import { ASKED_STEP, askedAgentOf, askedWorkflowId, callsFrom, firstOf, isInRange, otherCalls, type OtherCall, whyNotTaken } from '@nexgile/agent-spec/others'
import { type Agent, type AgentPackage, type DataSchema, durationMs, NOTHING_EXPECTED, type ObjectData, type OtherAnswer, type PackageTest, type Read, testedBy, walkSteps, type Workflow } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, ToolOutcome } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { NO_ANSWER_THERE } from './no-answer.ts'

/** The connection of the release that stands in. Nothing is ever sent there. */
export const ANSWERS_OF_THE_TEST = 'answers-of-the-test'
/** The fields of an `operation` that say whose answer is wanted, and which part of it. */
const [WHOSE, PART] = ['answer_of', 'part']
const NO_ANSWER = { code: 'no_answer', message: NO_ANSWER_THERE } as const
const LONGEST_NOTE = 200

/** `from`: the package that calls. */
type Call = OtherCall & { from: AgentPackage }
const nameOf = ({ package: name, kind, id }: Pick<OtherCall, 'package' | 'kind' | 'id'>): string => `${name}/${kind === 'agent' ? askedWorkflowId(id) : id}`

/** A release that has to be there before the one that is tested. */
export interface OtherInTest {
  package: string
  version: string
  /** Null: nobody has given it, and the answers of the test are all that it has. */
  real: AgentPackage | null
}

export class OtherAnswers {
  /** In the order in which they become active. */
  readonly releases: readonly OtherInTest[]
  /** What the test answers for, by the names of the flows as they run: `credit-check/check-customer`, `credit-check/ask:expert`. */
  private readonly answered = new Map<string, { calls: Call[]; answers: OtherAnswer[] }>()
  private readonly said = new Set<string>()

  /** `given`: the packages that the test may ask for real, by their names. A test with recorded answers reaches no system, so it asks none of them. */
  constructor(pkg: AgentPackage, test: PackageTest, given: ReadonlyMap<string, AgentPackage>, private readonly now: () => Date) {
    const { kind, id } = testedBy(test)
    const first = kind === 'workflow' || kind === 'agent' ? callsFrom(pkg, { kind, id }) : []
    const real = new Map<string, AgentPackage>()
    const missing = new Map<string, Call[]>()
    const calls: Call[] = first.map((call) => ({ ...call, from: pkg }))
    for (const call of calls) {
      const other = test.recorded ? undefined : given.get(call.package)
      const answers = (test.others ?? []).filter((one) => one.package === call.package && one[call.kind] === call.id)
      if (other && !real.has(call.package)) {
        real.set(call.package, other)
        // what it calls itself is called in this test too
        calls.push(...otherCalls(other).map((one) => ({ ...one, from: other })))
      }
      if (!other) missing.set(call.package, [...(missing.get(call.package) ?? []), call])
      if (other && answers.length === 0) continue
      const there = this.answered.get(nameOf(call))
      if (there) there.calls.push(call)
      else this.answered.set(nameOf(call), { calls: [call], answers })
    }
    this.releases = [
      ...[...missing].flatMap(([name, those]) => [...new Set(those.map(({ release }) => firstOf(release)))].sort().map((version) => ({ package: name, version, real: null }))),
      ...[...real].map(([name, one]) => ({ package: name, version: one.manifest.version, real: one })),
    ]
  }

  /** What nobody has written an answer to, for the result of the test. */
  get notes(): string[] {
    return [...this.said]
  }

  /** What the area of the test runs in place of a release that is installed there: the flows and agents that the test answers for are its own. */
  inTest(installed: AgentPackage): AgentPackage {
    const { name, version } = installed.manifest
    const mine = [...this.answered].flatMap(([key, one]) => (one.calls[0]!.package === name ? [{ key, ...one }] : []))
    if (mine.length === 0) return installed
    const workflows: Record<string, Workflow> = {}
    const agents: Record<string, Agent> = {}
    const reads: Record<string, Read> = {}
    const policies: string[] = []
    for (const [index, { key, calls, answers }] of mine.entries()) {
      const { kind, id } = calls[0]!
      const fitting = calls.filter(({ release }) => isInRange(version, release))
      const expects = (fitting.length > 0 ? fitting : calls).map((call) => call.expects)
      const input = together(expects.map((one) => one.input), 'input')
      const given = expects.flatMap(({ output }) => (output ? [output] : []))
      const output = given.length > 0 ? together(given, 'output') : null
      const open_to = [...new Set(calls.map(({ from }) => from.manifest.name))]
      const read = (part: string, output: ObjectData): string => {
        const name = `${part}-${index}`
        reads[name] = readOf(name, { [WHOSE]: key, [PART]: part }, input, output)
        policies.push(`permit (principal == Workflow::"${kind === 'agent' ? askedWorkflowId(id) : id}", action == Action::"${name}", resource);`)
        return name
      }
      const { flow, agent } = kind === 'workflow' ? { flow: flowLike(id, { input, output, open_to }), agent: null } : askedLike(id, { input, output: output!, open_to }, calls[0]!)
      const withAll = Object.fromEntries(Object.keys(input.properties).map((field) => [field, `\${input.${field}}`]))
      const takesTime = answers.some(({ takes }) => takes !== undefined)
      workflows[flow.id] = {
        ...flow,
        steps: [
          ...(takesTime ? [
            { id: 'begin', title: 'How long the other one takes', kind: 'read', read: read('until', UNTIL), with: withAll },
            { id: 'wait', title: 'The other one is at work', kind: 'wait', until: '${steps.begin.output.until}', when: 'not is_missing(${steps.begin.output.until})' },
          ] as Workflow['steps'] : []),
          { id: ASKED_STEP, title: 'What the other one gives', kind: 'read', read: read('answer', output ?? NOTHING_EXPECTED), with: withAll },
        ],
      }
      // a real one goes on working in the flows of its own package
      if (agent && !Object.hasOwn(installed.agents, id)) agents[id] = agent
    }
    const { connections } = installed
    return {
      ...installed, workflows: { ...withOwnOnes(installed.workflows, workflows), ...workflows }, agents: { ...installed.agents, ...agents }, reads: { ...installed.reads, ...reads },
      policies: { ...installed.policies, [ANSWERS_OF_THE_TEST]: `${policies.join('\n')}\n` },
      connections: { ...connections, connections: { ...connections?.connections, [ANSWERS_OF_THE_TEST]: { kind: 'http', access: 'itself' } } },
    }
  }

  /** Whether this is a call of a release that stands in. */
  static isOne(operation: JsonObject): boolean {
    return Object.hasOwn(operation, WHOSE)
  }

  /** The answer to a call of the gateway. */
  call(operation: JsonObject, input: JsonObject): ToolOutcome {
    const whose = String(operation[WHOSE])
    const one = this.find(whose, input)
    const answer = (output: Json): ToolOutcome => ({ kind: 'done', output, at: this.now().toISOString(), version: null, more: false, notes: [] })
    if (operation[PART] === 'until') return answer(one?.takes === undefined ? {} : { until: new Date(this.now().getTime() + durationMs(one.takes)!).toISOString() })
    if (!one) return { kind: 'refused', ...NO_ANSWER }
    if (one.refused) return { kind: 'refused', ...one.refused }
    const { calls } = this.answered.get(whose)!
    const shape = together(calls.flatMap(({ expects: { output } }) => (output ? [output] : [])), 'output')
    // another step that calls the same flow may expect more than this answer has
    return answer({ ...(example(shape, this.now().toISOString()) as JsonObject), ...(one.gave as JsonObject | undefined) })
  }

  /**
   * Whoever calls hears this in place of an answer, and no run begins. Null: a run begins. One that fails after a while fails in its own run, and
   * the caller hears of that what it hears of every other run.
   */
  refusal(name: string, workflow: string, input: JsonObject): NonNullable<OtherAnswer['refused']> | null {
    const key = `${name}/${workflow}`
    const there = this.answered.get(key)
    if (!there) return null
    const one = this.find(key, input)
    if (one) return one.takes === undefined ? (one.refused ?? null) : null
    const agent = askedAgentOf(workflow)
    this.said.add(`"${name}/${agent ?? workflow}" was asked with ${short(input)}, and the test has no answer to it. Add one to "others" with "package: ${name}" and "${agent === null ? 'workflow' : 'agent'}: ${agent ?? workflow}"${there.answers.length > 0 ? ', or leave out what does not matter in "with" of one that is there' : ', or give the test that package'}.`)
    return NO_ANSWER
  }

  /** The first one that fits counts. */
  private find(whose: string, input: JsonObject): OtherAnswer | null {
    return this.answered.get(whose)?.answers.find(({ with: asked = {} }) => Object.entries(asked).every(([field, value]) => canonicalJson(input[field] ?? null) === canonicalJson(value as Json))) ?? null
  }
}

/** The test answers whoever calls from outside. Where the package starts such a flow of its own itself, the real one runs, under another name. */
function withOwnOnes(own: Readonly<Record<string, Workflow>>, answered: Readonly<Record<string, Workflow>>): Record<string, Workflow> {
  const all = structuredClone(own) as Record<string, Workflow>
  for (const flow of Object.values(all)) {
    walkSteps(flow, (step) => {
      if (step.kind !== 'workflow' || step.package !== undefined || !Object.hasOwn(answered, step.workflow)) return
      const id = `own:${step.workflow}`
      all[id] ??= { ...all[step.workflow]!, id }
      step.workflow = id
    })
  }
  return all
}

const UNTIL: ObjectData = { type: 'object', properties: { until: { type: 'string', format: 'date-time' } } }

type Shape = { input: ObjectData; output: ObjectData | null; open_to: string[] }

const flowLike = (id: string, { input, output, open_to }: Shape): Workflow => ({
  id, title: id, time_zone: 'UTC', case: { key: '${run.id}' }, triggers: [], input, steps: [],
  ...(output && { output: Object.fromEntries(Object.keys(output.properties).map((field) => [field, `\${steps.${ASKED_STEP}.output.${field}}`])) }),
  // as long as a flow may take, with people in it
  deadline: '800d', open_to,
})

/** An agent with nothing but what others see of it. Its flow asks no model, because the test has the answer. */
function askedLike(id: string, { input, output, open_to }: Shape & { output: ObjectData }, { from, by }: Call): { flow: Workflow; agent: Agent } {
  // whoever asks has a model here, so nothing is missing in the area because of this one
  const { model, budget } = from.agents[by.id]!
  return {
    flow: { ...flowLike(askedWorkflowId(id), { input, output, open_to }), output: { [ASKED_STEP]: `\${steps.${ASKED_STEP}.output}` } },
    agent: { id, title: id, role: 'You answer in a test.', instructions: 'Nobody asks you: the test has the answer.', model, mode: 'read', tools: [], input, output, budget, max_model_calls: 1, open_to },
  }
}

const readOf = (id: string, call: JsonObject, input: ObjectData, output: ObjectData): Read => ({
  id, title: id, connection: ANSWERS_OF_THE_TEST, call: { method: 'GET', path: '/', ...call } as unknown as Read['call'], input, output,
  state: 'approved', source: { kind: 'person', ref: 'A test' }, owner: 'role:operator', valid: { from: '2000-01-01', until: null },
})

/**
 * One shape for all places that call the same flow. Each of them names only what it needs, so what is taken has every field that one of them gives,
 * and what is given every field that one of them expects. Of two shapes of a field, the one counts that fits both.
 */
function together(shapes: readonly ObjectData[], side: 'input' | 'output'): ObjectData {
  const [first = NOTHING_EXPECTED, ...others] = shapes
  if (others.length === 0) return first
  const properties: Record<string, DataSchema> = {}
  for (const shape of shapes) {
    for (const [field, schema] of Object.entries(shape.properties)) {
      const there = Object.hasOwn(properties, field) ? properties[field]! : undefined
      const isWider = there !== undefined && whyNotTaken(there, schema, 'refused') === null
      if (there === undefined || (side === 'input' ? isWider : !isWider && whyNotTaken(schema, there, 'left_out') === null)) properties[field] = schema
    }
  }
  const required = Object.keys(properties).filter((field) => (side === 'input' ? shapes.every((shape) => shape.required?.includes(field)) : shapes.some((shape) => shape.required?.includes(field))))
  return { type: 'object', properties, ...(required.length > 0 && { required }) }
}

const short = (input: JsonObject): string => {
  const text = JSON.stringify(input)
  return text.length > LONGEST_NOTE ? `${startOf(text, LONGEST_NOTE)}…` : text
}
