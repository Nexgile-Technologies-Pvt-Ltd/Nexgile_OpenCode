/** What a release says about the start of a workflow, ready to use: the keys of the cases and the inputs of the schedules. */
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { appOf, inputFrom, startOf } from '@nexgile/agent-spec/apps'
import type { CheckedExpression, CheckedValue } from '@nexgile/agent-spec/expr'
import { checkPlace, placesOfWorkflow } from '@nexgile/agent-spec/places'
import type { AgentPackage, AppTrigger, Trigger, Workflow } from '@nexgile/agent-spec/schema'
import { CannotRun, checkedWorkflow, lengthOf } from '../interpreter/index.ts'

/** For this time, the same key gives the run that is there, when the workflow does not say how long. */
const KEEP = '30d'

export interface CheckedTrigger {
  trigger: Trigger
  /** Gives the key of the case from the input. */
  key: CheckedExpression
  /** The input of a schedule, or what the workflow gets of something that has happened in a ready connection. Null for a start that somebody gives one. */
  input: CheckedValue | null
}

export interface CheckedStart {
  workflow: Workflow
  deadlineMs: number
  keepMs: number
  /** By the name in the file. */
  triggers: ReadonlyMap<string, CheckedTrigger>
}

const checked = new WeakMap<AgentPackage, Map<string, CheckedStart>>()

/** Throws `CannotRun` when the release has no such workflow, or when a part of it cannot be read. */
export function checkedStart(pkg: AgentPackage, id: string): CheckedStart {
  let all = checked.get(pkg)
  if (!all) checked.set(pkg, (all = new Map()))
  let found = all.get(id)
  if (!found) all.set(id, (found = read(pkg, id)))
  return found
}

function read(pkg: AgentPackage, id: string): CheckedStart {
  const { workflow: written, deadlineMs } = checkedWorkflow(pkg, id)
  // what has the same name goes in by itself
  const triggers = written.triggers.map((trigger): Trigger => (trigger.kind === 'app' ? { ...trigger, input: inputFrom(trigger, Object.keys(written.input.properties), givenBy(pkg, id, trigger)) } : trigger))
  const workflow = triggers.some(({ kind }) => kind === 'app') ? { ...written, triggers } : written
  const keys = new Map<string, CheckedExpression>()
  const inputs = new Map<string, CheckedValue>()
  for (const place of placesOfWorkflow(workflow, { ...pkg, apps: ALL_FACTS })) {
    if (place.path[0] !== 'case' && place.path[0] !== 'triggers') continue
    const { checked: part, errors } = checkPlace(place)
    const name = place.path.join('.')
    if (part?.form === 'expression') keys.set(name, part.checked)
    else if (part?.form === 'value') inputs.set(name, part.checked)
    else throw new CannotRun(`workflows/${id}.yaml, ${name}: ${errors[0]?.message ?? 'this cannot be read'}`)
  }
  const byName = new Map(
    workflow.triggers.map((trigger, index): [string, CheckedTrigger] => [
      trigger.id, { trigger, key: keys.get(`triggers.${index}.case_key`) ?? keys.get('case.key')!, input: inputs.get(`triggers.${index}.input`) ?? null },
    ]),
  )
  return { workflow, deadlineMs, keepMs: lengthOf(workflow.case.keep ?? KEEP), triggers: byName }
}

/** What the catalogue says that such a start gives. */
function givenBy(pkg: AgentPackage, id: string, trigger: AppTrigger): string[] {
  const facts = startOf(appOf(ALL_FACTS, pkg.connections?.connections[trigger.connection]?.app), trigger)
  if (!facts) throw new CannotRun(`workflows/${id}.yaml: this version of the Runtime does not know the start "${trigger.start}" in the version ${trigger.version}`)
  return Object.keys(facts.output.properties)
}
