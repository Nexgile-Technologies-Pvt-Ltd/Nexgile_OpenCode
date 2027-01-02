/** Puts the values of one call into what a description says. The words of the references stand in `../schema/request.ts`. */
import type { Json } from '../json.ts'
import type { RunName } from '../schema/index.ts'

export interface CallValues {
  input: Readonly<Record<string, Json>>
  run?: Partial<Record<RunName, string | null>>
  settings?: Readonly<Record<string, string>>
  /** What the function in `prepare` has made. */
  made?: Readonly<Record<string, Json>>
}

/** Why a request cannot be made from this input. It names the field and never its value. */
export class BadInput extends Error {}

/** Somebody has changed the record since it was read, as a function has seen that holds it against `run.version` itself (`holds_version`). */
export class ChangedThere extends Error {}

/** The account has no right to this, as a function has read before the change: the system itself says it in words that mean something else. */
export class NotAllowed extends Error {}

/** No right of the account would change this: the settings of the connection keep it closed, or the description leaves it to people. */
export class KeptClosed extends NotAllowed {}

/** The system has taken the last request with a good status, and says in its answer that it did nothing. */
export class NotDone extends Error {}

/**
 * The system has taken the order and is still at it, so nobody knows how it ends. A change is asked again later with the same key. `clearInMs`: so long after
 * this the same call can say it, because what was sent before it has arrived by then or never will. Then the next one waits for that.
 */
export class NotYet extends Error {
  constructor(message: string, readonly clearInMs: number | null = null) { super(message) }
}

/** A request with `within` has had no answer in this time. What it asked for may be done all the same. */
export class TookLonger extends NotYet {}

/** What the change needs is not ready over there, such as a file that the system still reads. Nothing was changed, so the whole begins once more after a pause. */
export class NotReady extends Error {}

/** Somebody has open what the change is about, or another program works on it, and the system lets nobody else change it as long. Nothing was changed, and the whole begins once more later. */
export class InUse extends NotReady {}

/** What a read waits for is not over yet over there, such as the run of a workflow. The case waits without a worker, and asks the same again later: for days, where that is how long it takes. */
export class StillAtWork extends NotReady {}

/**
 * The answer comes without something that it always has, and nothing right can be done or said without it. `what`, as people know it: "the number of the
 * page". Where only one field of what the function gives needs it, that field stays empty instead (`filled` in `../run/common.ts`).
 */
export class NotInAnswer extends TypeError {
  constructor(what: string) { super(`The answer comes without ${what}.`) }
}

const MISSING = Symbol('missing')
const ONE = /^\$\{([^{}]*)\}$/
const EACH = /\$\{([^{}]*)\}/g

function valueOf(reference: string, { input, run = {}, settings = {}, made = {} }: CallValues): Json | typeof MISSING {
  const [root, ...path] = reference.split('.')
  let at: unknown = root === 'input' ? input : root === 'run' ? run : root === 'settings' ? settings : root === 'made' ? made : null
  for (const name of path) at = typeof at === 'object' && at !== null && Object.hasOwn(at, name) ? (at as Record<string, unknown>)[name] : undefined
  return at === undefined || at === null ? MISSING : (at as Json)
}

function filledText(text: string, values: CallValues): Json | typeof MISSING {
  const one = ONE.exec(text)
  if (one) return valueOf(one[1]!, values)
  return text.replace(EACH, (_, reference: string) => {
    const value = valueOf(reference, values)
    const name = reference.replace(/^input\./, '')
    if (value === MISSING) throw new BadInput(`"${name}" is missing.`)
    if (typeof value === 'object') throw new BadInput(`"${name}" is a list or an object, and cannot be written into a text.`)
    return String(value)
  })
}

/**
 * The value with everything filled in. A field that is only a reference to something missing is left out, and so is an object of which
 * nothing is left. An entry of a list stays, and is an error when it is missing.
 */
export function filled(value: Json, values: CallValues): Json | undefined {
  const at = (one: Json): Json | typeof MISSING => {
    if (typeof one === 'string') return filledText(one, values)
    if (Array.isArray(one)) {
      return one.map((item) => {
        const made = at(item)
        if (made === MISSING) throw new BadInput('A value of a list is missing.')
        return made
      })
    }
    if (typeof one !== 'object' || one === null) return one
    const names = Object.entries(one)
    const made = names.flatMap(([name, item]): Array<[string, Json]> => {
      const inside = at(item)
      return inside === MISSING ? [] : [[String(filledText(name, values)), inside]]
    })
    return names.length > 0 && made.length === 0 ? MISSING : Object.fromEntries(made)
  }
  const made = at(value)
  return made === MISSING ? undefined : made
}

/**
 * A part of a description with the settings of the company in its texts, so that the link to a ticket names the site of the company. What is
 * not filled in stays as it is: whoever reads the settings has said that it is missing.
 */
export const withSettings = <T>(part: T, settings: Readonly<Record<string, string>>): T => withTexts(part, 'settings', settings)
/** The same with what `prepare` has made: which place holds the number of a record can depend on its kind. */
export const withMade = <T>(part: T, made: Readonly<Record<string, Json>>): T => withTexts(part, 'made', made)

function withTexts<T>(part: T, root: 'settings' | 'made', values: Readonly<Record<string, Json>>): T {
  const inside = (one: unknown): unknown => {
    if (typeof one === 'string') return one.replaceAll(root === 'made' ? /\$\{made\.(\w+)\}/g : /\$\{settings\.(\w+)\}/g, (all, name: string) => (Object.hasOwn(values, name) && typeof values[name] === 'string' ? values[name] : all))
    if (Array.isArray(one)) return one.map(inside)
    return typeof one === 'object' && one !== null ? Object.fromEntries(Object.entries(one).map(([name, inner]) => [name, inside(inner)])) : one
  }
  return inside(part) as T
}

/** A text of a description in which only `${settings.…}` and `${run.…}` stand: an address, a name in an answer. */
export function filledLine(text: string, values: Omit<CallValues, 'input'>): string {
  const made = filledText(text, { input: {}, ...values })
  if (typeof made !== 'string') throw new BadInput(`${text} is missing.`)
  return made
}
