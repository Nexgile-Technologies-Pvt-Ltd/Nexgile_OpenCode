/** Agents that search in documents: what the Runtime makes of their answer and of their actions, said before the release (docs/agents/knowledge.md). */
import { type Agent, comparablePaths, filePath, type Step, toolOf, useOf } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known, PlacedStep } from './known.ts'

export function checkDocuments(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) {
    checkAgent(known, agent, add)
    checkTeam(known, agent, add)
  }
  for (const workflow of Object.values(known.pkg.workflows)) checkSteps(known, filePath('workflows', workflow.id), known.stepsOf(workflow), add)
}

function checkAgent(known: Known, agent: Agent, add: Add): void {
  const file = filePath('agents', agent.id)
  const searches = searchesOf(known, agent)
  const decides = searches.find(({ use }) => use === 'decide')
  if (decides && comparablePaths(agent.output).length === 0) {
    add({
      code: 'DECISION_NOT_COMPARED', file, path: ['output'],
      message: `The agent "${agent.id}" decides by documents (${decides.ref}), and its answer has only free texts. Nobody can say whether a free text agrees with a document.`,
      fix: `Add a field for what is decided to "output" ${HERE}: a number, an amount, a day, a choice (enum) or yes and no. Or let the read say "use: explain", when a person reads the answer.`,
    })
  }
  if (searches.length === 0) return
  const refs = aloneOf(known, agent)
  if (refs.length === 0) return
  add({
    code: 'ACTS_ON_DOCUMENTS', file, path: ['tools', agent.tools.findIndex((ref) => refs.includes(ref))],
    message: `The agent "${agent.id}" searches in documents (${listed(searches.map(({ ref }) => ref), 5)}) and acts itself (${listed(refs, 5)}). Its answer is held to the documents only at its end, so what it does before waits for a person.`,
    fix: `Take ${listed(refs, 5)} out of "tools" ${HERE}, and let the next step of the workflow act by the answer of the agent. Or leave it so, when a person shall look each time.`,
  })
}

function searchesOf(known: Known, agent: Agent): Array<{ ref: string; use: 'explain' | 'decide' }> {
  return agent.tools.flatMap((ref) => {
    const { kind, id } = toolOf(ref)
    const read = kind === 'read' ? known.read(id) : undefined
    const use = read ? useOf(read) : null
    return use === null ? [] : [{ ref, use }]
  })
}

/** Its answer is held to what approved documents say. */
const decidesItself = (known: Known, agent: Agent): boolean => comparablePaths(agent.output).length > 0 && searchesOf(known, agent).some(({ use }) => use === 'decide')

/** The actions that need no person by themselves. At the others somebody looks anyway. */
const isAlone = (known: Known, id: string): boolean => known.action(id) !== undefined && known.action(id)!.approval.when !== 'always'
const aloneOf = (known: Known, agent: Agent): string[] => known.actionsOf(agent).filter((id) => isAlone(known, id)).map((id) => `action:${id}`)

/** One of the team decides by documents, and it or another one acts after it has heard of the decision. */
function checkTeam(known: Known, agent: Agent, add: Add): void {
  const [, ...helpers] = known.teamOf(agent)
  const decides = helpers.find((helper) => decidesItself(known, helper))
  if (!decides) return
  const refs = [...new Set(known.teamOf(agent).flatMap((one) => (one === decides || searchesOf(known, one).length > 0 ? [] : aloneOf(known, one))))]
  if (refs.length === 0) return
  add({
    code: 'DECISION_PASSED_ON', file: filePath('agents', agent.id), path: ['team'],
    message: `The helper "${decides.id}" of the agent "${agent.id}" decides by documents, and the team acts itself (${listed(refs, 5)}). When it does so after the decision, a person is asked every time.`,
    fix: `Take ${listed(refs, 5)} out of the team ${HERE}, and let a step of the workflow act by the answer. Or leave it so, when a person shall look each time.`,
  })
}

/** Agents of a workflow that are told of a decision, by their input or by a helper, and actions that go by what they say or that they do themselves. */
function checkSteps(known: Known, file: string, steps: readonly PlacedStep[], add: Add): void {
  const agents = steps.flatMap(({ step, path }) => {
    const agent = step.kind === 'agent' ? known.agent(step.agent) : undefined
    return agent ? [{ id: step.id, step, path, agent }] : []
  })
  const deciding = agents.filter(({ agent }) => decidesItself(known, agent) || helperBehind(known, agent) !== null)
  for (const { id, step, path, agent } of agents) {
    if (decidesItself(known, agent) || helperBehind(known, agent) !== null) continue
    const from = deciding.find((other) => other.id !== id && uses(step, new Set([other.id])))
    const helper = known.teamOf(agent).slice(1).find((one) => decidesItself(known, one))
    if (!from && !helper) continue
    const heard = from ? `is told what the step "${from.id}" has decided by documents` : `asks "${helper!.id}", which decides by documents`
    const rightPlace = from ? `\${steps.${from.id}.output…}` : `the answer of a step that asks "${helper!.id}" itself`
    const acts = from ? aloneOf(known, agent) : []
    if (acts.length > 0) {
      add({
        code: 'DECISION_PASSED_ON', file, path,
        message: `The agent "${agent.id}" of the step "${id}" ${heard}, and acts itself (${listed(acts, 5)}). A person is asked every time.`,
        fix: `Let a step of the kind "action" do it, with values from ${rightPlace}, in place of the agent ${HERE}. Or leave it so, when a person shall look each time.`,
      })
      continue
    }
    const after = actionsAfter(id, steps).filter((other) => isAlone(known, other.action)).map((other) => other.id)
    if (after.length === 0) continue
    add({
      code: 'DECISION_PASSED_ON', file, path,
      message: `The agent "${agent.id}" of the step "${id}" ${heard}, and then says something itself. ${listed(after, 5)} ${after.length === 1 ? 'goes' : 'go'} by that, so a person is asked every time.`,
      fix: from
        ? `Take the values for ${listed(after, 5)} from ${rightPlace} and not from the step "${id}" ${HERE}. Or leave it so, when a person shall look each time.`
        : `Give the answer in ${filePath('agents', agent.id)} the same fields as the one in ${filePath('agents', helper!.id)}, and no other number, day or choice, for the step "${id}" ${HERE}. Or leave it so, when a person shall look each time.`,
    })
  }
}

/** The helper whose decision this answer can only repeat: each of its fields that can be compared has the name of one that the helper decides. */
function helperBehind(known: Known, agent: Agent): Agent | null {
  const own = comparablePaths(agent.output)
  const deciding = known.teamOf(agent).slice(1).filter((helper) => decidesItself(known, helper))
  const decided = new Set(deciding.flatMap(({ output }) => comparablePaths(output)))
  return own.length > 0 && own.every((path) => decided.has(path)) ? (deciding[0] ?? null) : null
}

/** The actions that take something from the answer of this step, also through a rule, a person or the way that the workflow goes by it. */
function actionsAfter(id: string, steps: readonly PlacedStep[]): Array<Extract<Step, { kind: 'action' }>> {
  const reached = new Set([id])
  const isReached = ({ step, path }: PlacedStep): boolean =>
    uses(step, reached) || steps.some((outer) => outer.path.length < path.length && outer.path.every((part, index) => part === path[index]) && uses(outer.step, reached))
  for (let before = 0; before !== reached.size; ) {
    before = reached.size
    // a read asks its system, and what the next agent says is its own
    for (const one of steps) if (one.step.kind !== 'read' && one.step.kind !== 'agent' && isReached(one)) reached.add(one.step.id)
  }
  return steps.flatMap((one) => (one.step.kind === 'action' && isReached(one) ? [one.step] : []))
}

/** Whether a step itself takes something from one of these, and not only a step inside of it. */
function uses(step: Step, ids: ReadonlySet<string>): boolean {
  const own = JSON.stringify(step, (key, value: unknown) => (key === 'steps' && Array.isArray(value) ? undefined : value))
  return [...own.matchAll(/\$\{\s*steps\s*\.\s*([a-z0-9-]+)/g)].some(([, one]) => ids.has(one!))
}
