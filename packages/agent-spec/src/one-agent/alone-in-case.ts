/**
 * One agent that does the whole case of a workflow. It gets the steps as they stand in the file, the instructions of every agent, and a tool
 * for each read, rule, action and question. The workflow around it only ends the case as the agent says. What holds everybody back holds this
 * agent too: approvals, limits, the ledger and the policies.
 */
import { stringify } from 'yaml'
import { checkValue, dataOfType } from '../expr/index.ts'
import { add, multiply, parseExact, wholeNumber, writeExact } from '../expr/number.ts'
import { placesOfWorkflow } from '../places/index.ts'
import { policyHeads, type PolicyScope } from '../policy/index.ts'
import { type Agent, type AgentPackage, type AskStep, type DataSchema, formShape, listsInside, type Money, type ObjectData, type Rule, type Step, type Workflow } from '../schema/index.ts'
import { helpersOf } from './at-work.ts'
import { Impossible } from './impossible.ts'
import { labelsOf, limitsOf, modelOf, notesOnModel, partFor, type Share, toolsOf, words } from './join.ts'

/** When no `end` was reached, and when something failed for good. */
const NO_END = 'no-end'
const CANNOT = 'cannot-go-on'

export interface Alone {
  /** The step of the one agent. */
  step: string
  /** The steps that it does itself now. */
  steps: Set<string>
  notes: string[]
  into(pkg: AgentPackage): AgentPackage
}

export function aloneInCase(pkg: AgentPackage, workflow: Workflow): Alone {
  const work = new Work(pkg, workflow)
  const id = freeName(`one-agent-${workflow.id}`, { ...pkg.agents, ...pkg.policies })
  const helpers = work.shares.flatMap(({ agent, times }) => helpersOf(pkg, agent).map((helper) => ({ agent: helper, times })))
  const shares = [...work.shares, ...helpers.filter((one, index) => helpers.findIndex(({ agent }) => agent === one.agent) === index)]
  const agents = [...new Set(shares.map(({ agent }) => agent))]
  const ends = [...work.ends.keys()]
  const says = [...work.ends.values()].some(({ message }) => message !== undefined) || workflow.decides_about !== undefined
  const output = outputOf(pkg, workflow)
  const model = modelOf(agents)
  const agent: Agent = {
    id,
    title: workflow.title,
    ...words('You do a whole case of a company alone, from its start to its end. You are exact, and you never say that something is done when no tool has done it.', instructionsOf(workflow, work, agents)),
    ...model,
    ...labelsOf(agents),
    ...toolsOf(agents, [...work.tools]),
    input: workflow.input,
    output: {
      type: 'object',
      properties: {
        result: { type: 'string', enum: [...new Set([...ends, ...(alwaysEnds(workflow.steps) ? [] : [NO_END]), CANNOT])], description: 'The "result" of the step "end" at which the case is over.' },
        ...(says && { message: { type: 'string', maxLength: 10_000, description: 'What stands in "message" of this step, with its values. An empty text when it has none.' } }),
        output,
      },
      required: ['result', ...(says ? ['message'] : []), 'output'],
    },
    budget: { money: budgetOf(workflow, work.shares) },
    ...limitsOf(shares, work.calls),
  }
  const step = 'one-agent'
  const message = says ? { message: `\${steps.${step}.output.message}` } : {}
  const isReached = (result: string) => `\${steps.${step}.output.result} == '${result}'`
  const steps: Step[] = [
    { id: step, title: workflow.title, kind: 'agent', agent: id, with: Object.fromEntries(Object.keys(workflow.input.properties).map((field) => [field, `\${input.${field}}`])) },
    {
      id: 'how-it-ends',
      title: 'How it ends',
      kind: 'choose',
      branches: [
        ...[...work.ends].map(([result, { state }]) => ({ id: result, title: result, when: isReached(result), steps: [{ id: `end-${result}`.slice(0, 64), title: result, kind: 'end' as const, result, ...(state && { state }), ...message }] })),
        ...(work.ends.has(CANNOT) ? [] : [{ id: CANNOT, title: 'It cannot go on', when: isReached(CANNOT), steps: [{ id: `end-${CANNOT}`, title: 'It cannot go on', kind: 'end' as const, result: CANNOT, state: 'failed' as const, ...message }] }]),
      ],
      otherwise: { steps: [] },
    },
  ]
  const { on_failure: _, ...head } = workflow
  const one: Workflow = { ...head, steps, ...(workflow.output && { output: Object.fromEntries(Object.keys(workflow.output).map((field) => [field, `\${steps.${step}.output.output.${field}}`])) }) }
  return {
    step,
    steps: work.steps,
    notes: [...notesOnModel(model.model, agents), ...work.notes],
    into: (into) => ({
      ...into,
      agents: { ...into.agents, [id]: agent },
      rules: { ...into.rules, ...work.questions },
      workflows: { ...into.workflows, [workflow.id]: one },
      policies: { ...into.policies, [id]: policiesFor(id, pkg, workflow.id, agents) },
    }),
  }
}

/** What the steps of a workflow do, in one list. */
class Work {
  readonly steps = new Set<string>()
  readonly tools = new Set<string>()
  readonly shares: Share[] = []
  /** By their result. */
  readonly ends = new Map<string, { state?: 'done' | 'failed'; message?: string }>()
  /** A person is asked with the tool of a rule that a person decides. */
  readonly questions: Record<string, Rule> = {}
  /** From the step that asks to the tool. */
  readonly asked = new Map<string, string>()
  readonly notes: string[] = []
  /** The most calls of tools that the steps make in one case. */
  calls = 0
  /** A step reshapes data, which one agent has to calculate by itself. */
  calculates = false
  private readonly pkg: AgentPackage

  constructor(pkg: AgentPackage, workflow: Workflow) {
    this.pkg = pkg
    this.go(workflow.steps, 1)
    if (workflow.on_failure) this.go(workflow.on_failure.steps, 1)
  }

  private go(list: readonly Step[], times: number): void {
    for (const step of list) {
      this.steps.add(step.id)
      this.take(step, times)
      const rounds = step.kind === 'each' || step.kind === 'repeat' ? step.max : 1
      for (const inside of listsInside(step)) this.go(inside.steps, times * (inside.path[0] === 'steps' ? rounds : 1))
    }
  }

  private take(step: Step, times: number): void {
    const { pkg } = this
    const use = (ref: string) => {
      this.tools.add(ref)
      this.calls += times
    }
    switch (step.kind) {
      case 'agent': {
        const agent = pkg.agents[step.agent]!
        const share = this.shares.find((one) => one.agent === agent)
        if (share) share.times += times
        else this.shares.push({ agent, times })
        return
      }
      case 'read': return use(`read:${step.read}`)
      case 'rule': return use(`rule:${step.rule}`)
      case 'action': return use(`action:${step.action}`)
      case 'ask': return use(`rule:${this.question(step)}`)
      // it takes what is there into another form, and an agent does that by itself
      case 'data':
        this.calculates = true
        return
      case 'end':
        if (!this.ends.has(step.result)) this.ends.set(step.result, { ...(step.state && { state: step.state }), ...(step.message !== undefined && { message: step.message }) })
        return
      case 'remember': throw new Impossible('keeps', `The step "${step.id}" uses what the workflow keeps for its next run, and an agent has no tool for that.`)
      case 'keep-in-knowledge': throw new Impossible('keeps', `The step "${step.id}" ${step.look ? 'looks for a document in' : step.take_out ? 'takes a document out of' : 'puts a document into'} a knowledge base, and an agent has no tool for that.`)
      case 'protect': throw new Impossible('own_code', `The step "${step.id}" ${step.do === 'check' ? 'checks a signature' : `${step.do}s something`} with a key of the area, and no agent ever gets a key.`)
      case 'classify':
      case 'rank':
      case 'improve': throw new Impossible('scores', `The step "${step.id}" gives a score, and what one agent says about itself is none.`)
      case 'computer': throw new Impossible('computer', `In the step "${step.id}" an agent works on a computer, and one agent alone has none.`)
      case 'workbench': throw new Impossible('computer', `In the step "${step.id}" an agent works on a workbench of this step, and one agent alone has none.`)
      case 'plan': throw new Impossible('plans', `The step "${step.id}" plans its own work and sends several workers, and one agent has none.`)
      case 'wait': throw new Impossible('waits', `The step "${step.id}" waits for a time or for an event, and an agent has no tool for that.`)
      case 'script': throw new Impossible('own_code', `The step "${step.id}" runs the script "${step.script}", and an agent has no tool for that.`)
      case 'write-file': throw new Impossible('own_code', `The step "${step.id}" writes a file from what the steps before it have given, and an agent has no tool for that.`)
      case 'code': throw new Impossible('own_code', `The step "${step.id}" calls the function "${step.function}" of the company, and an agent has no tool for that.`)
      case 'workflow':
        if (step.package !== undefined) throw new Impossible('other_package', `The step "${step.id}" starts "${step.workflow}" of the package "${step.package}", and what that does stands in that package.`)
        throw new Impossible('own_code', `The step "${step.id}" starts the workflow "${step.workflow}", and an agent has no tool for that.`)
    }
  }

  private question({ id: step, title, form, to }: AskStep): string {
    const id = freeName(step, this.pkg.rules)
    this.questions[id] = {
      id, title, description: 'A question to a person. Write it so that somebody who knows nothing about this case can answer it.',
      input: { type: 'object', properties: { question: { type: 'string', maxLength: 10_000 } }, required: ['question'] },
      output: formShape(form), decided_by: to,
      state: 'approved', source: { kind: 'code', ref: `The step "${step}"` }, owner: this.pkg.manifest.owner, valid: { from: '2000-01-01', until: null },
    }
    this.asked.set(step, id)
    return id
  }
}

function freeName(name: string, taken: Readonly<Record<string, unknown>>): string {
  let id = name.slice(0, 64)
  while (Object.hasOwn(taken, id)) id = `${id.slice(0, 62)}-x`
  return id
}

/** Fields of a step, and of what it asks a person, that say how a program does it, and nothing about the work. */
const OF_THE_PROGRAM = new Set(['retry', 'timeout', 'at_once', 'deadline', 'clock', 'stand_in', 'give_up'])
/** What a step gives on and gets has names of the package: a delivery can have a `deadline` of its own. */
const NAMED_BY_THE_PACKAGE = new Set(['with', 'input', 'output', 'answer'])
const aboutTheWork = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(aboutTheWork)
    : typeof value === 'object' && value !== null
      ? Object.fromEntries(Object.entries(value).flatMap(([field, inner]) => (OF_THE_PROGRAM.has(field) ? [] : [[field, NAMED_BY_THE_PACKAGE.has(field) ? inner : aboutTheWork(inner)]])))
      : value

function instructionsOf({ title, description, steps, output }: Workflow, work: Work, agents: readonly Agent[]): string {
  const file = (value: object) => stringify(JSON.parse(JSON.stringify(aboutTheWork(value))), { lineWidth: 0 }).trimEnd()
  return `${[
    `Your work: ${title}.${description === undefined ? '' : ` ${description}`}`,
    `This is how it is done, step after step, from top to bottom:\n\n\`\`\`yaml\n${file({ steps, ...(output && { output }) })}\n\`\`\``,
    [
      'How to read it:',
      '- `${input.x}` is a field of your input. `${steps.a.output.x}` is what came out of the step "a". Inside "each", `${item}` is one item of the list, and you do the steps for every item.',
      '- "read", "rule" and "action" are tools of yours, with the names that stand there. Fill in their input as "with" says.',
      '- "agent" is work that you do yourself. How it is done stands below, under the name of the agent.',
      ...(work.asked.size > 0 ? [`- "ask" is a question to a person. Ask it with a tool: ${[...work.asked].map(([step, tool]) => `rule:${tool} for the step "${step}"`).join(', ')}.`] : []),
      ...(work.calculates ? ['- "data" is a calculation that you do yourself. Each of its results is what the expression beside its name says, and you use it as `${steps.a.output.<name>}`.'] : []),
      '- "choose" takes the first branch whose "when" is true, and otherwise "otherwise". A step whose "when" is false is left out. "repeat" does its steps again until "until" is true.',
      '- When a tool says no or fails, do what stands under "on_failure" of its step.',
      `- At "end" the case is over: write its "result" into "result". When something failed and nothing under "on_failure" says what to do, write "${CANNOT}".`,
      ...(output ? ['- Write into "output" what stands under "output" at the end of the file. Leave a field out when it has no value.'] : []),
      'Do not decide what a rule decides: ask the rule. Do not say that something was done when its tool did not do it.',
    ].join('\n'),
    ...agents.map(partFor),
  ].join('\n\n')}\n`
}

/** Whether a list of steps always comes to an "end". */
export function alwaysEnds(list: readonly Step[]): boolean {
  return list.some((step) => {
    if (step.when !== undefined) return false
    if (step.kind === 'end') return true
    if (step.kind === 'choose') return step.otherwise !== undefined && [...step.branches, step.otherwise].every(({ steps }) => alwaysEnds(steps))
    return step.kind === 'parallel' && step.branches.some(({ steps }) => alwaysEnds(steps))
  })
}

/** What the agents of a case may spend together. */
function budgetOf({ budget }: Workflow, shares: readonly Share[]): Money {
  if (budget) return budget.money
  const { currency } = shares[0]!.agent.budget.money
  if (shares.some(({ agent }) => agent.budget.money.currency !== currency)) throw new Impossible('budgets_differ', 'Its agents have budgets in several currencies. Write a "budget" for the whole workflow.')
  const all = shares.map(({ agent, times }) => multiply(parseExact(agent.budget.money.amount)!, wholeNumber(times))).reduce(add)
  const written = writeExact(all)
  // money has two digits, also where nobody needs them
  return { amount: 'text' in written ? written.text.replace(/^(\d+)$/, '$1.00').replace(/^(\d+\.\d)$/, '$10') : shares[0]!.agent.budget.money.amount, currency }
}

// --- The output -----------------------------------------------------------------------------------------------------------------------------

function outputOf(pkg: AgentPackage, workflow: Workflow): ObjectData {
  const place = placesOfWorkflow(workflow, pkg).find(({ path }) => path.length === 1 && path[0] === 'output')
  if (place?.form !== 'value') return { type: 'object', properties: {} }
  const { type } = checkValue(place.value, place.types)
  const shape = type.kind === 'object' ? dataOfType(type, { type: 'string' }) : null
  // the case can end before a value is there
  return { type: 'object', properties: shape?.type === 'object' ? shape.properties : {} }
}

// --- The policies ---------------------------------------------------------------------------------------------------------------------------

/**
 * The one agent may do what the workflow and its agents may do, on the same conditions. What a policy forbids to one of them alone is not
 * taken over: the one agent stands for all of them. What is forbidden to everybody is forbidden to it too.
 */
function policiesFor(id: string, pkg: AgentPackage, workflow: string, agents: readonly Agent[]): string {
  const isOneOfThem = (scope: PolicyScope): boolean => {
    if (scope.kind === 'is') return scope.type === 'Workflow'
    if (scope.kind !== 'one') return false
    const { type, id: name } = scope.entity
    return (type === 'Workflow' && name === workflow) || (type === 'Agent' && agents.some((agent) => agent.id === name))
  }
  const permits = Object.values(pkg.policies).flatMap((text) => {
    const heads = policyHeads(text)
    if (!heads.ok) return []
    return heads.policies
      .filter(({ effect, principal }) => effect === 'permit' && isOneOfThem(principal))
      // everything behind the first comma is about the action, the object and the conditions
      .map(({ offset, end }) => `permit (principal == Agent::"${id}"${text.slice(text.indexOf(',', offset), end)}`)
  })
  return `// Made for a comparison: what the workflow "${workflow}" and its agents may do, one agent may do alone.\n${[...new Set(permits)].join('\n\n')}\n`
}
