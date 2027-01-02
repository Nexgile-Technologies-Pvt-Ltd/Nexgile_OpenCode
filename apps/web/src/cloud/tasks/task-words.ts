/** The words and small rules of a task's address and of what came in (AUT-1): no React, no window. */
import { TASK_TRIGGER_LIMITS, type TaskMessage, type TaskMessageState, type TaskOverview, type TaskWaitReason } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, invalidPaths, isMaybeOwn, MAYBE_OWN, reasonOf } from '../../shell/errors'
import { agentsProblem, type AgentsProblem } from '../agents/agents-errors'

export type Tone = 'success' | 'warning' | 'destructive' | 'default' | 'accent'

/** What a message's state is called, and its colour. The words say it all: the colour only helps. */
export const STATES: Readonly<Record<TaskMessageState, { key: string; tone: Tone }>> = {
  checking: { key: 'cloud.taskStarts.state.checking', tone: 'accent' },
  asking: { key: 'cloud.taskStarts.state.asking', tone: 'warning' },
  waiting: { key: 'cloud.taskStarts.state.waiting', tone: 'default' },
  queued: { key: 'cloud.taskStarts.state.queued', tone: 'default' },
  working: { key: 'cloud.taskStarts.state.working', tone: 'accent' },
  needs_you: { key: 'cloud.taskStarts.state.needsYou', tone: 'warning' },
  finished: { key: 'cloud.taskStarts.state.finished', tone: 'success' },
  blocked: { key: 'cloud.taskStarts.state.blocked', tone: 'warning' },
  failed: { key: 'cloud.taskStarts.state.failed', tone: 'destructive' },
  stopped: { key: 'cloud.taskStarts.state.stopped', tone: 'default' },
  skipped: { key: 'cloud.taskStarts.state.skipped', tone: 'default' },
  refused: { key: 'cloud.taskStarts.state.refused', tone: 'destructive' },
  expired: { key: 'cloud.taskStarts.state.expired', tone: 'destructive' },
}

export const stateOf = (message: Pick<TaskMessage, 'state' | 'nothingNew'>): { key: string; tone: Tone } =>
  message.state === 'finished' && message.nothingNew ? { key: 'cloud.taskStarts.state.nothingNew', tone: 'default' } : STATES[message.state]

export const REASONS: Readonly<Record<NonNullable<TaskMessage['reason']>, string>> = {
  loop_guard: 'cloud.taskStarts.reason.loopGuard',
  no_write_access: 'cloud.taskStarts.reason.noWriteAccess',
  signature_missing: 'cloud.taskStarts.reason.signatureMissing',
  signature_wrong: 'cloud.taskStarts.reason.signatureWrong',
  signature_old: 'cloud.taskStarts.reason.signatureOld',
  not_readable: 'cloud.taskStarts.reason.notReadable',
  task_off: 'cloud.taskStarts.reason.taskOff',
  task_gone: 'cloud.taskStarts.reason.taskGone',
  waited_too_long: 'cloud.taskStarts.reason.waitedTooLong',
  rights: 'cloud.taskStarts.reason.rights',
  limit_hour: 'cloud.taskStarts.reason.limitHour',
  limit_day: 'cloud.taskStarts.reason.limitDay',
  limit_month: 'cloud.taskStarts.reason.limitMonth',
  limit_zero: 'cloud.taskStarts.reason.limitZero',
  limit_unknown: 'cloud.taskStarts.reason.limitUnknown',
  check_no: 'cloud.taskStarts.reason.checkNo',
  check_unsure: 'cloud.taskStarts.reason.checkUnsure',
  check_failed: 'cloud.taskStarts.reason.checkFailed',
  person_no: 'cloud.taskStarts.reason.personNo',
  questions_full: 'cloud.taskStarts.reason.questionsFull',
  nobody_answered: 'cloud.taskStarts.reason.nobodyAnswered',
  no_check: 'cloud.taskStarts.reason.noCheck',
  other: 'cloud.taskStarts.reason.other',
}

export const WAITS: Readonly<Record<TaskWaitReason, string>> = {
  waking: 'cloud.taskStarts.wait.waking',
  line: 'cloud.taskStarts.wait.line',
  quota: 'cloud.taskStarts.wait.quota',
  budget: 'cloud.taskStarts.wait.budget',
  off: 'cloud.taskStarts.wait.off',
  rights: 'cloud.taskStarts.wait.rights',
  owner_left: 'cloud.taskStarts.wait.ownerLeft',
  unreachable: 'cloud.taskStarts.wait.unreachable',
  old_version: 'cloud.taskStarts.wait.oldVersion',
  limit: 'cloud.taskStarts.wait.limit',
}
/** What goes by itself; for the others somebody has to do something. */
export const goesByItself = (reason: TaskWaitReason): boolean => reason === 'waking' || reason === 'line' || reason === 'unreachable' || reason === 'limit'

const PROBLEMS: Readonly<Record<string, string>> = {
  stale: 'cloud.taskStarts.problem.stale',
  not_found: 'cloud.taskStarts.problem.gone',
  task_off: 'cloud.taskStarts.problem.taskOff',
  feature_disabled: 'cloud.taskStarts.triggers.kindOff',
}
const CONFLICTS: Readonly<Record<string, string>> = {
  same: 'cloud.taskStarts.triggers.same',
  waiting: 'cloud.taskStarts.problem.waits',
  no_content: 'cloud.taskStarts.problem.noContent',
  too_many: 'cloud.taskStarts.problem.tooMany',
  limit_hour: 'cloud.taskStarts.problem.limitHour',
  limit_day: 'cloud.taskStarts.problem.limitDay',
  limit_month: 'cloud.taskStarts.problem.limitMonth',
  limit_zero: 'cloud.taskStarts.problem.limitZero',
  limit_unknown: 'cloud.taskStarts.problem.limitUnknown',
  no_model: 'cloud.taskStarts.check.noModel',
  budget: 'cloud.taskStarts.problem.checkBudget',
  workspace_not_running: 'cloud.taskStarts.problem.asleep',
  workspace_outdated: 'cloud.taskStarts.problem.oldVersion',
  answered: 'cloud.taskStarts.problem.answered',
  not_asked: 'cloud.taskStarts.problem.answered',
  asking: 'cloud.taskStarts.problem.asks',
  checking: 'cloud.taskStarts.problem.checking',
}

export function taskProblem(error: unknown): AgentsProblem {
  const code = codeOf(error) ?? ''
  const reason = reasonOf(error) ?? ''
  if (code === 'conflict' && CONFLICTS[reason]) return { key: CONFLICTS[reason] }
  // the workspace is there and says nothing: another try may do
  if (code === 'unavailable' && reason.startsWith('runner_')) return { key: 'cloud.taskStarts.problem.noAnswer' }
  if (code === 'limit_reached') return { key: 'cloud.taskStarts.triggers.full', values: { number: formatNumber(TASK_TRIGGER_LIMITS.perTask) } }
  if (PROBLEMS[code]) return { key: code === 'stale' && isMaybeOwn(error) ? MAYBE_OWN : PROBLEMS[code] }
  if (code === 'validation_failed') {
    const path = invalidPaths(error)[0] ?? ''
    if (path.startsWith('signature')) return { key: 'cloud.taskStarts.signature.wrongSecret' }
    if (path.startsWith('idFrom') || path.startsWith('fields')) return { key: 'cloud.taskStarts.problem.name' }
  }
  return agentsProblem(error)
}

// ---- the request to try the address with ----

/** Longer examples make the request hard to read, and say no more. */
const EXAMPLE_CHARS = 60
const FIELDS = 8

/** The value of a field as the message had it: `81` and `true` are no text. */
function valueOf(example: string): unknown {
  if (/^(?:true|false|null|-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?)$/.test(example)) return JSON.parse(example)
  return example.length > EXAMPLE_CHARS ? `${example.slice(0, EXAMPLE_CHARS).toWellFormed()}…` : example
}

/** The message as a tool would send it: `alert.severity` is a field in a field, `items.0.name` the first of a list. */
export function exampleMessage(fields: ReadonlyArray<{ name: string; example?: string }>): unknown {
  const root: Record<string, unknown> = {}
  for (const { name, example } of fields.slice(0, FIELDS)) {
    const path = name.split('.')
    if (path.some((part) => part === '' || part === '__proto__')) continue
    let at = root
    for (const [i, part] of path.entries()) {
      if (i === path.length - 1) at[part] = example === undefined ? '…' : valueOf(example)
      else at = (typeof at[part] === 'object' && at[part] !== null ? at[part] : (at[part] = {})) as Record<string, unknown>
    }
  }
  return listsIn(Object.keys(root).length > 0 ? root : { title: 'Checkout answers 500' })
}

/** An object whose names count from 0 was a list. */
function listsIn(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  const entries = Object.entries(value).map(([name, one]) => [name, listsIn(one)] as const)
  return entries.length > 0 && entries.every(([name], i) => name === String(i)) ? entries.map(([, one]) => one) : Object.fromEntries(entries)
}

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/** The place of the address and of the secret in a request that cannot have them, because they are shown once. */
export const ADDRESS_VARIABLE = '$TASK_ADDRESS'
export const SECRET_VARIABLE = '$TASK_SECRET'

/** A command for a terminal that starts the task. `url`: null when the address is not shown any more. */
export function curlOf({ url, address, fields }: { url: string | null; address: Pick<NonNullable<TaskOverview['address']>, 'idFrom' | 'signature'>; fields: ReadonlyArray<{ name: string; example?: string }> }): string {
  const { idFrom, signature } = address
  const id = `try-${Math.floor(Date.now() / 1000)}`
  const body = quoted(JSON.stringify(exampleMessage(idFrom?.in === 'field' ? [{ name: idFrom.name, example: id }, ...fields.filter((f) => f.name !== idFrom.name)] : fields)))
  const headers = [`-H 'Content-Type: application/json'`, ...(idFrom?.in === 'header' ? [`-H ${quoted(`${idFrom.name}: ${id}`)}`] : [])]
  const to = url ?? ADDRESS_VARIABLE
  if (!signature) return `curl "${to}" ${headers.join(' ')} \\\n  -d ${body}`
  return `body=${body}
signature=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "${SECRET_VARIABLE}" -r | cut -d' ' -f1)
curl "${to}" ${headers.join(' ')} \\
  -H "X-Signature-256: sha256=$signature" -d "$body"`
}

/** The fields of the overview to show and to send: the ones of the instructions first. */
export function fieldsToShow({ task, address, known }: TaskOverview): Array<{ name: string; example?: string }> {
  const examples = new Map(known.map((f) => [f.name, f.example]))
  const names = [...new Set([...task.uses, ...(address?.fields ?? [])])]
  return names.map((name) => ({ name, ...(examples.has(name) ? { example: examples.get(name)! } : {}) }))
}
