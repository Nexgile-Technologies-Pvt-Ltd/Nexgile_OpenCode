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
import { addTrouble, listEventsOfFamily, type Store } from '../store/index.ts'
import { saidOf } from './heard-first.ts'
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
/** The fields that it compares one to one: what the action got, and what stands there. */
export const comparedWith = (expr: Expr): Array<{ input: readonly string[]; output: readonly string[] }> => fieldsOf(expr).flatMap(({ path, wants }) => (wants?.is === 'input' ? [{ input: wants.path, output: path }] : []))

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
  /** The package says that it is done whatever stands there (`do_it`). The others still hear that it was this one. */
  isQuiet: boolean
}

/** What this action leaves, and where. Null: nobody can tell what would be changed back. `places`: what else tells the record from others, such as the connection. */
export function leavesOf(tool: PreparedAction, values: ExprValues & { input: JsonObject }, { places, isMoney, agent }: { places: readonly string[]; isMoney: boolean; agent: string | null }): Leaves | null {
  const { check, action } = tool
  const since = action.check.changed_since?.then
  // the system can have it more than once: then this is one more, and nothing is changed back
  if (check.times !== null && since !== 'ask') return null
  const filled = check.with ? evaluateValue(check.with, values) : null
  if (filled && !filled.ok) return null
  const { input } = values
  const question = filled ? (filled.value as JsonObject) : Object.fromEntries(Object.entries(input).filter(([name]) => Object.hasOwn(check.read.input.properties, name)))
  const fields = fieldsOf(check.expect.expr)
  const given = fields.flatMap(({ wants }) => (wants?.is === 'input' ? [wants.path] : []))
  // what only says which record it is, is no value of it
  const isValue = given.some((path) => !asksFor(tool, path, question, input))
  const left: Json = isValue ? Object.fromEntries(given.map((path) => [path.join('.'), at(input, path)])) : fields.length > 0 ? withoutTexts(input) : input
  const stands = new Map<string, string | null>()
  for (const { path, wants } of fields) {
    const name = path.join('.')
    if ((stands.get(name) ?? null) === null) stands.set(name, wants === null ? null : plainly(wants.is === 'said' ? wants.value : at(input, wants.path)))
  }
  const record = [...places, askedOf(check.read, question)]
  return {
    isQuiet: since === 'do_it',
    use: {
      // of a list, each thing on it is a record of its own
      ...(fields.length > 0 ? { record, fields: [...stands].map(([name, value]) => ({ name, value })) } : { record: [...record, canonicalJson(left)], fields: [{ name: '(list)', value: null }] }),
      value: [tool.id, canonicalJson(left)], agent,
    },
    about: isValue ? 'value' : isMoney && fields.length > 0 ? 'money' : 'state',
  }
}

/** Which record a read asks for, whatever the package calls the read, and the field of it that stands in the address. So two packages mean the same one. */
function askedOf({ operation }: PreparedAction['check']['read'], question: JsonObject): string {
  const rest = { ...question }
  const asked = canonicalJson(operation).replace(/\{([A-Za-z_][\w-]*)\}/g, (whole, name: string) => {
    if (!Object.hasOwn(question, name)) return whole
    delete rest[name]
    return canonicalJson(question[name]!)
  })
  return `${asked} ${canonicalJson(rest)}`
}

/** 5000, "5000" and "5000.00" are one value, whoever writes it. */
const plainly = (value: Json): string => {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : canonicalJson(value)
  return /^-?\d+\.\d+$/.test(text) ? text.replace(/\.?0+$/, '') : text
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
function asksPerson({ action }: PreparedAction, about: About): boolean {
  return action.check.changed_since?.then === 'ask' || about !== 'state'
}

/** So often in a week has it gone to and fro when a person is asked. */
const TURNS_ASKED = 2
/**
 * And so often when it stands among what somebody has to repair. A mere state changes more often, and rightly so. One of a few words, such as the status of a ticket, most of all:
 * each answer of the customer opens it, and each of ours lets it wait.
 */
const TURNS_TOLD = { value: TURNS_ASKED, money: TURNS_ASKED, state: 3, choice: 5 }

/** What goes to and fro: of a value that is one of a few words nobody is asked, and it counts as a state that changes often. */
const turnsOf = ({ check, action }: PreparedAction, about: About): keyof typeof TURNS_TOLD => {
  const given = fieldsOf(check.expect.expr).flatMap(({ wants }) => (wants?.is === 'input' ? [wants.path] : []))
  const isChoice = ([name, ...rest]: readonly string[]): boolean => {
    const shape = rest.length === 0 ? action.input.properties[name!] : undefined
    return shape !== undefined && ('enum' in shape || 'const' in shape || shape.type === 'boolean')
  }
  return about === 'value' && given.some(isChoice) ? 'choice' : about
}

/** Whether a person is asked about this one. That another one of ours has set it is mostly right, and only when it goes to and fro somebody has to decide. */
export function asksAboutChange(tool: PreparedAction, { about, inTurns }: Pick<PutsBack, 'about' | 'inTurns'>): boolean {
  if (!inTurns) return asksPerson(tool, about)
  const turns = turnsOf(tool, about)
  return tool.action.check.changed_since?.then === 'ask' || ((turns === 'value' || turns === 'money') && inTurns.times >= TURNS_ASKED)
}
export const isQuarrel = (tool: PreparedAction, about: About, times: number): boolean => times >= TURNS_TOLD[turnsOf(tool, about)]

/** What an agent hears before anybody is asked. What stands there now comes first: it is from the system, and the agent reads it as data. */
export function tellAgent(back: PutsBack, asks: boolean, day: string): { message: string; quotes: OthersWords | null } {
  const now = back.fields.map(({ field, now, wanted }) => `${field} says ${now === null ? 'nothing' : `“${short(now)}”`} there now${wanted === null ? '' : `, and this would set it to “${short(wanted)}” again`}.`).join(' ')
  const other = back.inTurns?.by.find(({ isSame }) => !isSame)
  const ours = [
    now === '' ? 'What was done here before is not there any more.' : 'The same was done here before.',
    back.takenBack ? `It was done on ${day}, and a person took it back.` : other ? `It was done on ${day}, and since then ${oursNamed(other)} has set something else.` : `It was done on ${day}, and has been changed since then.`,
    ...(back.inTurns && back.inTurns.times > 1 ? [`This has gone to and fro ${back.inTurns.times} times in the last seven days.`] : []),
    `Nothing has happened. ${other ? 'The other one is ours too, and' : 'Whoever changed it'} may have had a reason that you do not know: look for it in what you can read, such as a note. If the change is to stay, leave it, and say so in your answer.`,
    asks ? 'If it is to be done all the same, ask for the same once more, and a person will decide.' : 'If it is to be done all the same, ask for the same once more.',
  ].join(' ')
  return { message: now === '' ? ours : `${now}\n${ours}`, quotes: now === '' ? null : { by: 'system', words: now } }
}
/** One agent can work in several workflows, and talk with people: then it is told that it was there. */
export const oursNamed = ({ kind, title, within, isTalk }: Omit<Side, 'package' | 'id' | 'runId'>): string => `the ${kind} “${short(title)}”${isTalk ? ' in a conversation' : within === undefined ? '' : ` in the workflow “${short(within)}”`}`

/** For an agent that gets the answer of another request: it was done, and it stands there no more. */
export function noMoreWords(fields: PutsBack['fields'], day: string): string {
  const now = fields.map(({ field, now }) => `${field} says ${now === null ? 'nothing' : `“${short(now)}”`} now`).join(', ')
  return `This was done on ${day} by another request, and it was not done once more. What it had left does not stand there any more${now === '' ? '' : `: ${now}`}. It has been changed since then. Do not report it as it was, and say that it was changed.`
}
const short = (text: string): string => (text.length > 200 ? `${startOf(text, 200)}…` : text)

export const CHANGED_SINCE = 'changed_since'

/** One of two of ours that do not agree, with the run in which it has set its value last. */
export type Side = Pick<NonNullable<PutsBack['inTurns']>['by'][number], 'package' | 'kind' | 'id' | 'title' | 'within' | 'isTalk' | 'runId'>

/** What somebody has to repair: two of ours set the same in turns. */
export const IN_TURNS = 'action.in_turns'

export class ChangesBack {
  constructor(private readonly parts: { store: Store; keys: RuntimeKeys }) {}

  /** Whoever looks after the area hears which two it are. For both of them it is one trouble, whoever has noticed it. */
  async disagree(areaId: string, { own, other, action, times, at }: { own: Side; other: Side; action: string; times: number; at: Date }): Promise<void> {
    const sides = [own, other].map((side) => ({ side, name: `${side.package}/${side.id}` }))
    // one agent in two workflows, or in a conversation
    const isOne = sides[0]!.name === sides[1]!.name && own.kind === other.kind
    const [one, two] = sides.map(({ side, name }) => (isOne ? `${name} (${side.isTalk ? 'conversation' : (side.within ?? 'workflow')})` : name)).sort() as [string, string]
    await this.parts.store.inArea(areaId, (tx) => addTrouble(tx, {
      code: IN_TURNS, about: { one, other: two }, at,
      message: `T${oursNamed(own).slice(1)} (${own.package}) and ${oursNamed(other)} (${other.package}) set the same to different values, ${times} times to and fro in the last seven days. The last time it was “${short(action)}” in the run ${own.runId}, after the run ${other.runId}. Decide which of the two is right, and take it out of the other one. When both are, say it in the package with "changed_since".`,
    }), 'gateway.in_turns')
  }

  /** Whether an agent has heard it before in this run, or one above it: it is told once, and who wants the same all the same has their reason. */
  isHeard(scope: RunScope, requestKey: string, attemptId: string): Promise<boolean> {
    return wasToldInRun(this.parts, scope, requestKey, CHANGED_SINCE, ({ attempt }) => attempt === attemptId)
  }
}

/** Whether another request of this run, or of one above it, was refused with this code and such details. */
export async function wasToldInRun({ store, keys }: { store: Store; keys: RuntimeKeys }, scope: RunScope, requestKey: string, code: string, isIt: (details: JsonObject) => boolean): Promise<boolean> {
  const { areaId, runId } = scope
  const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), events: (await listEventsOfFamily(tx, runId, ['action.refused'])).events }), 'gateway.heard')
  for (const row of events) {
    const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
    // the same request comes again after a restart, and hears the same again
    if (event.type !== 'action.refused' || (row.runId === runId && event.requestKey === requestKey)) continue
    if (saidOf(event.problem, code).some((details) => typeof details === 'object' && details !== null && !Array.isArray(details) && isIt(details))) return true
  }
  return false
}
