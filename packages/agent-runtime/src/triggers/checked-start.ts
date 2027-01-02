/** What a release says about the start of a workflow, ready to use: the keys of the cases and the inputs of the schedules. */
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { appOf, inputFrom, startOf } from '@nexgile/agent-spec/apps'
import { type CheckedExpression, type CheckedValue, evaluate, evaluateValue, type ExprValues } from '@nexgile/agent-spec/expr'
import { checkPlace, placesOfWorkflow } from '@nexgile/agent-spec/places'
import type { AgentPackage, AppTrigger, Trigger, Workflow } from '@nexgile/agent-spec/schema'
import type { ClassDesk } from '../classes/index.ts'
import type { Json, JsonObject } from '../contracts/index.ts'
import { CannotRun, checkedWorkflow, lengthOf } from '../interpreter/index.ts'
import { inputOfCall, inputOfSchedule } from '../schedules/index.ts'
import type { AreaTx, TriggerRow } from '../store/index.ts'
import { areaPartOf, isOwn, nameInFile, scheduleOf } from './rows.ts'

/** For this time, the same key gives the run that is there, when the workflow does not say how long. */
const KEEP = '30d'

export interface CheckedTrigger {
  trigger: Trigger
  /** Gives the key of the case from the input. */
  key: CheckedExpression
  /** Who has sent what begins the run, as the package says it. Null: it does not. */
  from: CheckedExpression | null
  /** What the start is about, as the package says it. Null: it does not. */
  about: CheckedExpression | null
  /** The input of a schedule, or what the workflow gets of something that has happened in a ready connection. Null for a start that somebody gives one. */
  input: CheckedValue | null
}

export interface CheckedStart {
  workflow: Workflow
  deadlineMs: number
  keepMs: number
  /** By the name in the file. */
  triggers: ReadonlyMap<string, CheckedTrigger>
  /** The key of the case as the workflow says it, for a start that names none. */
  key: CheckedExpression
  /** What the workflow says of the class of its cases (GRD-3): one, or how it is found in the input. Null: nothing. */
  class: string | CheckedExpression | null
}

/** The class that the workflow says for a case with this input. Undefined: it says nothing. */
export function classOfCase({ class: said }: Pick<CheckedStart, 'class'>, input: Json, run: NonNullable<ExprValues['run']>): Json | undefined {
  if (said === null || typeof said === 'string') return said ?? undefined
  const found = evaluate(said, { input: input as JsonObject, run })
  return found.ok ? (found.value as Json) : null
}

/** Gives the case what the workflow says of its class, when a run of it is written that nobody started from outside: one that a step starts, a repeat or a try. In the transaction that writes the run. */
export async function classByWorkflow(tx: AreaTx, classes: Pick<ClassDesk, 'stateIn'> | undefined, pkg: AgentPackage, { runId, caseId, workflow, input, at }: { runId: string; caseId: string; workflow: string; input: Json; at: Date }): Promise<void> {
  const start = classes && checkedStart(pkg, workflow)
  if (start) await classes.stateIn(tx, { caseId, runId }, classOfCase(start, input, { id: runId, caseId, startedAt: at.toISOString(), timeZone: start.workflow.time_zone }), 'workflow')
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
      trigger.id, { trigger, key: keys.get(`triggers.${index}.case_key`) ?? keys.get('case.key')!, about: keys.get(`triggers.${index}.about`) ?? null, from: keys.get(`triggers.${index}.from`) ?? null, input: inputs.get(`triggers.${index}.input`) ?? null },
    ]),
  )
  return { workflow, deadlineMs, keepMs: lengthOf(workflow.case.keep ?? KEEP), triggers: byName, key: keys.get('case.key')!, class: keys.get('case.class') ?? workflow.case.class ?? null }
}

/** The start that belongs to a row. One that the area has made is in no file: it has the case of the workflow, and its input comes from the area. */
export function triggerOf(start: CheckedStart, row: Pick<TriggerRow, 'id' | 'kind' | 'settings' | 'byArea'>): CheckedTrigger | undefined {
  if (!isOwn(row)) return start.triggers.get(nameInFile(row))
  if (row.kind === 'event') return { trigger: { id: nameInFile(row), kind: 'event', proof: 'signature', ...(areaPartOf(row)?.title !== undefined && { title: areaPartOf(row)!.title! }) }, key: start.key, about: null, from: null, input: null }
  const { cron, timeZone } = scheduleOf(row)
  const title = areaPartOf(row)?.title
  return { trigger: { id: nameInFile(row), kind: 'schedule', cron: String(cron), time_zone: timeZone, ...(title !== undefined && { title }) }, key: start.key, about: null, from: null, input: null }
}

/** The input of a planned start: what the package makes of it, and the fields that the area has given a value. Of a call: what it sends and what it expects. */
export function inputOfPlanned({ input }: CheckedTrigger, row: Pick<TriggerRow, 'settings' | 'byArea'>, run: NonNullable<ExprValues['run']>, plannedAt: Date): ReturnType<typeof evaluateValue> {
  const made: ReturnType<typeof evaluateValue> = input ? evaluateValue(input, { run }) : { ok: true, value: null }
  const own = areaPartOf(row)
  if (own?.call) return { ok: true, value: inputOfCall(own.call, plannedAt, scheduleOf(row).timeZone) }
  return made.ok && own ? { ok: true, value: inputOfSchedule((made.value ?? {}) as Json, own.input, plannedAt, scheduleOf(row).timeZone) } : made
}

/** The key of a schedule of the area whose every start is a case of its own. Null: an expression says it. All calls have one workflow, so theirs begins with the title: a list of runs says it. */
export function caseOfPlanned(row: Pick<TriggerRow, 'id' | 'byArea'>, plannedAt: Date): string | null {
  const own = areaPartOf(row)
  const key = `${nameInFile(row).slice(1)} ${plannedAt.toISOString()}`
  return own?.call ? `${own.title} · ${key}` : own?.case === 'each_time' ? key : null
}

/** What the catalogue says that such a start gives. */
function givenBy(pkg: AgentPackage, id: string, trigger: AppTrigger): string[] {
  const facts = startOf(appOf(ALL_FACTS, pkg.connections?.connections[trigger.connection]?.app), trigger)
  if (!facts) throw new CannotRun(`workflows/${id}.yaml: this version of the Runtime does not know the start "${trigger.start}" in the version ${trigger.version}`)
  return Object.keys(facts.output.properties)
}
