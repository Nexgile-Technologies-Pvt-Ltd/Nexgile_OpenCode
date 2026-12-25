/**
 * Which step of a list waits for which: `after`, or the step that stands before it. A command changes the list, and here the fields `after`
 * are brought to what is meant. A list that is one step after the other never gets such a field.
 */
import { isFields, textOf, type Fields } from './raw.ts'

/** What a step waits for: the steps themselves, and the names in `after` that no step of the list has. */
type Waits = Map<Fields, Set<Fields | string>>

const byId = (list: readonly unknown[]): Map<string, Fields> => new Map(list.filter(isFields).filter(({ id }) => textOf(id) !== '').map((step) => [step.id as string, step]))

function waitsOf(list: readonly unknown[]): Waits {
  const named = byId(list)
  const steps = list.filter(isFields)
  return new Map(steps.map((step, index) => [step, new Set(
    Array.isArray(step.after) ? step.after.filter((id) => typeof id === 'string').map((id) => named.get(id) ?? id) : index === 0 ? [] : [steps[index - 1]!],
  )]))
}

const isSame = (a: ReadonlySet<unknown>, b: ReadonlySet<unknown>) => a.size === b.size && [...a].every((one) => b.has(one))

/** Writes `after` where the order of the list does not say what is wanted, and nowhere else. */
function write(list: readonly unknown[], wanted: Waits): void {
  const steps = list.filter(isFields)
  const now = waitsOf(list)
  steps.forEach((step, index) => {
    const wants = wanted.get(step)
    if (!wants || isSame(now.get(step)!, wants)) return
    if (isSame(new Set(index === 0 ? [] : [steps[index - 1]!]), wants)) {
      delete step.after
      return
    }
    const names = steps.filter((other) => wants.has(other)).map(({ id }) => textOf(id)).filter((id) => id !== '')
    step.after = [...names, ...[...wants].filter((one) => typeof one === 'string')]
  })
}

const replaced = (waits: ReadonlySet<Fields | string>, step: Fields, by: Iterable<Fields | string>): Set<Fields | string> =>
  (waits.has(step) ? new Set([...waits].flatMap((one) => (one === step ? [...by] : [one]))) : new Set(waits))

/** Takes a step out of its list. Who waited for it waits for what it had waited for. */
export function takeOut(list: unknown[], step: Fields): void {
  const waits = waitsOf(list)
  const before = [...waits.get(step)!]
  waits.delete(step)
  const wanted: Waits = new Map([...waits].map(([other, for_]) => [other, replaced(for_, step, before)]))
  list.splice(list.indexOf(step), 1)
  write(list, wanted)
}

/**
 * Puts a step into a list. `after` a step: between it and all that waited for it. `before` a step: between it and what it waited for. At the
 * `start`, all that began at once waits for it. At the `end`, it waits for every step that nobody waits for.
 */
export function putIn(list: unknown[], step: Fields, where: { after: Fields } | { before: Fields } | 'start' | 'end'): void {
  const waits = waitsOf(list)
  delete step.after
  let index: number
  let own: Set<Fields | string>
  let wanted: Waits
  const then = (change: (waits: ReadonlySet<Fields | string>, other: Fields) => Set<Fields | string>): Waits => new Map([...waits].map(([other, for_]) => [other, change(for_, other)]))
  if (where === 'start') {
    index = 0
    own = new Set()
    wanted = then((for_) => (for_.size === 0 ? new Set([step]) : new Set(for_)))
  } else if (where === 'end') {
    index = list.length
    const isWaitedFor = new Set([...waits.values()].flatMap((for_) => [...for_]))
    const last = [...waits.keys()].filter((other) => !isWaitedFor.has(other))
    // Nothing comes after a step that always ends the case, so another way is the one that goes on
    const goingOn = last.filter(({ kind, when }) => kind !== 'end' || when !== undefined)
    own = new Set(goingOn.length > 0 ? goingOn : last)
    wanted = then((for_) => new Set(for_))
  } else if ('after' in where) {
    index = list.indexOf(where.after) + 1
    own = new Set([where.after])
    wanted = then((for_) => replaced(for_, where.after, [step]))
  } else {
    index = list.indexOf(where.before)
    own = new Set(waits.get(where.before)!)
    wanted = then((for_, other) => (other === where.before ? new Set([step]) : new Set(for_)))
  }
  list.splice(index, 0, step)
  wanted.set(step, own)
  write(list, wanted)
}
