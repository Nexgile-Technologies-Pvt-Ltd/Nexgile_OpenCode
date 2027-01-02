/**
 * Somebody puts something right by hand in the business system, and the next run changes it back (docs/agents/changed-by-hand.md). Which fields of a record an action leaves behind
 * is what its `check` looks at: `${output.limit} == ${input.limit}`. So the ledger knows of each record what the last action has left there, and the same read shows whether it
 * still stands there. What is pure of it is in this file.
 */
import { holdsText } from '@nexgile/agent-spec/ai-words'
import { startOf } from '@nexgile/agent-spec/cut'
import { type Expr, type ExprValues, evaluateValue, referencesOf } from '@nexgile/agent-spec/expr'
import type { ApprovalRequest, Json, JsonObject, LeftUse, OthersWords, RunScope } from '../contracts/index.ts'
import { canonicalJson, compareAmounts, isAmount } from '../ledger/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { listEventsOfFamily, type Store } from '../store/index.ts'
import type { PreparedAction } from './release.ts'

export type PutsBack = NonNullable<ApprovalRequest['putsBack']>
/** `value`: the value of a field that the action got, such as a credit limit. `money`: money goes out with it. `state`: an order is released, or something is on a list. */
export type About = PutsBack['about']

/** One field of the record that the check looks at, and what it wants to see there. */
interface Field {
  path: readonly string[]
  /** Null: something that no one value is, such as "not open". */
  wants: { is: 'said'; value: Json } | { is: 'input'; path: readonly string[] } | null
}

/** They give the same value in another shape. */
const SAME_VALUE: ReadonlySet<string> = new Set(['number', 'decimal', 'lower', 'trim', 'round'])
/** So much of a value has room beside another one. */
const MOST_LETTERS = 2_000

const bare = (expr: Expr): Expr => (expr.kind === 'call' && SAME_VALUE.has(expr.name) && expr.args[0] ? bare(expr.args[0]) : expr)

function wantsOf(expr: Expr): Field['wants'] {
  if (expr.kind === 'literal') return { is: 'said', value: expr.value }
  return expr.kind === 'reference' && expr.reference.root === 'input' && expr.reference.path.length > 0 ? { is: 'input', path: expr.reference.path } : null
}

/** The fields that it holds side by side with something. What only counts rows, as `len(${output}) > 0` does, is none: there something is on a list, or it is not. */
function fieldsOf(expr: Expr, isPlain = true): Field[] {
  switch (expr.kind) {
    case 'logic': return [...fieldsOf(expr.left, isPlain && expr.op === 'and'), ...fieldsOf(expr.right, isPlain && expr.op === 'and')]
    case 'not': {
      const inside = bare(expr.of)
      return inside.kind === 'reference' ? flag(inside, isPlain ? false : null) : fieldsOf(expr.of, false)
    }
    case 'reference': return flag(expr, isPlain ? true : null)
    case 'compare': {
      const [left, right] = [bare(expr.left), bare(expr.right)]
      const [own, other] = isOutput(left) ? [left, right] : [right, left]
      return isOutput(own) ? [{ path: own.reference.path, wants: isPlain && expr.op === '==' ? wantsOf(other) : null }] : []
    }
    default: return []
  }
}
type ToOutput = Extract<Expr, { kind: 'reference' }> & { reference: { root: 'output'; path: string[] } }
const isOutput = (expr: Expr): expr is ToOutput => expr.kind === 'reference' && expr.reference.root === 'output' && expr.reference.path.length > 0
const flag = (expr: Expr, wants: boolean | null): Field[] => (isOutput(expr) ? [{ path: expr.reference.path, wants: wants === null ? null : { is: 'said', value: wants } }] : [])

export function at(value: Json | undefined, path: readonly string[]): Json {
  let now: Json | undefined = value
  for (const name of path) now = typeof now === 'object' && now !== null && !Array.isArray(now) && Object.hasOwn(now, name) ? now[name] : null
  return now ?? null
}

export interface Leaves {
  use: LeftUse
  about: About
}

/** What this action leaves, and where. Null: nobody can tell what would be changed back. `places`: what else tells the record from others, such as the connection. */
export function leavesOf(tool: PreparedAction, values: ExprValues & { input: JsonObject }, { places, isMoney }: { places: readonly string[]; isMoney: boolean }): Leaves | null {
  const { check, action } = tool
  const since = action.check.changed_since?.then
  // the system can have it more than once: then this is one more, and nothing is changed back
  if (since === 'do_it' || (check.times !== null && since === undefined)) return null
  const filled = check.with ? evaluateValue(check.with, values) : null
  if (filled && !filled.ok) return null
  const { input } = values
  const question = filled ? (filled.value as JsonObject) : Object.fromEntries(Object.entries(input).filter(([name]) => Object.hasOwn(check.read.input.properties, name)))
  const fields = fieldsOf(check.expect.expr)
  const seen = fields.length > 0 ? fields.map(({ path }) => path.join('.')) : ['(list)', ...[...referencesOf(check.expect.expr)].flatMap((to) => (to.root === 'output' && to.path.length > 0 ? [to.path.join('.')] : []))]
  const given = fields.flatMap(({ wants }) => (wants?.is === 'input' ? [wants.path] : []))
  // what only says which record it is, is no value of it
  const isValue = given.some((path) => !asksFor(tool, path, question, input))
  const left: Json = isValue ? Object.fromEntries(given.map((path) => [path.join('.'), at(input, path)])) : fields.length > 0 ? withoutTexts(input) : input
  return {
    use: { record: [...places, check.read.id, canonicalJson(question), ...[...new Set(seen)].sort()], value: [tool.id, canonicalJson(left)] },
    about: isValue ? 'value' : isMoney && fields.length > 0 ? 'money' : 'state',
  }
}

/** Whether a field of the input only says which record is meant: the read gets it too. */
function asksFor({ check }: PreparedAction, path: readonly string[], question: JsonObject, input: JsonObject): boolean {
  return check.with === null ? Object.hasOwn(question, path[0]!) : path.length > 0 && Object.values(question).some((one) => one !== null && canonicalJson(one) === canonicalJson(at(input, path)))
}

/** The reason that a model writes is another one each time, and the order is released all the same. */
const withoutTexts = (input: JsonObject): JsonObject => Object.fromEntries(Object.entries(input).filter(([, value]) => !holdsText(value)))

/** What tells from anything else what stands there now. Of a list it is only that it is not there: what else is on it changes all day. */
export function nowOf({ check }: PreparedAction, output: Json): string {
  return canonicalJson(fieldsOf(check.expect.expr).map(({ path }) => at(output, path)))
}

/** What stands there now beside what would stand there again: with signs in place of hidden values. Nothing for a list. */
export function besideEachOther({ check }: PreparedAction, output: Json, input: JsonObject): PutsBack['fields'] {
  const fields = new Map<string, PutsBack['fields'][number]>()
  for (const { path, wants } of fieldsOf(check.expect.expr)) {
    const field = path.join('.')
    if (fields.has(field)) continue
    const [now, wanted] = [said(at(output, path)), wants === null ? null : said(wants.is === 'said' ? wants.value : at(input, wants.path))]
    if (!isSame(now, wanted)) fields.set(field, { field, now, wanted })
  }
  return [...fields.values()]
}

/** 5000 and 5000.00 are one amount. */
const isSame = (now: string | null, wanted: string | null): boolean => now === wanted || (now !== null && wanted !== null && isAmount(now) && isAmount(wanted) && compareAmounts(now, wanted) === 0)

const said = (value: Json): string | null => {
  const text = typeof value === 'string' ? value : value === null ? '' : canonicalJson(value)
  return text === '' ? null : text.length > MOST_LETTERS ? `${startOf(text, MOST_LETTERS)}…` : text
}

/** Whether a person is asked, and not only an agent: what the package says, or else for a value and for money. */
export function asksPerson({ action }: PreparedAction, about: About): boolean {
  return action.check.changed_since?.then === 'ask' || about !== 'state'
}

/** What an agent hears before anybody is asked. What stands there now comes first: it is from the system, and the agent reads it as data. */
export function tellAgent(back: PutsBack, asks: boolean, day: string): { message: string; quotes: OthersWords | null } {
  const now = back.fields.map(({ field, now, wanted }) => `${field} says ${now === null ? 'nothing' : `“${short(now)}”`} there now${wanted === null ? '' : `, and this would set it to “${short(wanted)}” again`}.`).join(' ')
  const ours = [
    now === '' ? 'What was done here before is not there any more.' : 'The same was done here before.',
    back.takenBack ? `It was done on ${day}, and a person took it back.` : `It was done on ${day}, and has been changed since then.`,
    'Nothing has happened. Whoever changed it may have had a reason that you do not know: look for it in what you can read, such as a note. If the change is to stay, leave it, and say so in your answer.',
    asks ? 'If it is to be done all the same, ask for the same once more, and a person will decide.' : 'If it is to be done all the same, ask for the same once more.',
  ].join(' ')
  return { message: now === '' ? ours : `${now}\n${ours}`, quotes: now === '' ? null : { by: 'system', words: now } }
}
/** For an agent that gets the answer of another request: it was done, and it stands there no more. */
export function noMoreWords(fields: PutsBack['fields'], day: string): string {
  const now = fields.map(({ field, now }) => `${field} says ${now === null ? 'nothing' : `“${short(now)}”`} now`).join(', ')
  return `This was done on ${day} by another request, and it was not done once more. What it had left does not stand there any more${now === '' ? '' : `: ${now}`}. It has been changed since then. Do not report it as it was, and say that it was changed.`
}
const short = (text: string): string => (text.length > 200 ? `${startOf(text, 200)}…` : text)

export const CHANGED_SINCE = 'changed_since'

/** Whether an agent has heard it before in this run, or one above it: it is told once, and who wants the same all the same has their reason. */
export class ChangesBack {
  constructor(private readonly parts: { store: Store; keys: RuntimeKeys }) {}

  async isHeard(scope: RunScope, requestKey: string, attemptId: string): Promise<boolean> {
    const { store, keys } = this.parts
    const { areaId, runId } = scope
    const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), events: (await listEventsOfFamily(tx, runId, ['action.refused'])).events }), 'gateway.heard')
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      // the same request comes again after a restart, and hears the same again
      if (event.type !== 'action.refused' || event.problem.code !== CHANGED_SINCE || (row.runId === runId && event.requestKey === requestKey)) continue
      const { details } = event.problem
      if (typeof details === 'object' && details !== null && !Array.isArray(details) && details.attempt === attemptId) return true
    }
    return false
  }
}
