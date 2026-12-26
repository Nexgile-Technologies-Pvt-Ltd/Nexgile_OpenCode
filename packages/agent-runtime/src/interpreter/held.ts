/**
 * What a run holds: the results of its steps, as long as a later step can use them. They are in the memory of the program, which works for
 * every area. A run with more than its share would end the program and every other run with it, and once more after each new start.
 */
import type { Json } from '../contracts/index.ts'
import { StepProblem } from './problems.ts'

const MB = 1_000_000
const CODE = 'too_much_data'
/** One result of a step, or what goes into one, in bytes of its JSON. The largest answer of a system has half of it. */
export const MOST_RESULT = 20 * MB
/** All results together that a later step can still use. */
export const MOST_HELD = 50 * MB
/** A result of an agent, a person or another run that has no more than this is always taken: what they did stands, and the step after it finds no room. */
const SMALL = MB / 4
/** What the steps of an `on_failure` may bring beside that. Otherwise a run that is full could not even tell a person about it. */
const FOR_FAILURES = 10 * MB

/** The bytes of the JSON of a value, without the signs before quotation marks and line breaks. Above `most`, it stops to count. */
export function sizeOf(value: Json, most = Infinity): number {
  let bytes = 0
  const count = (one: Json): void => {
    if (bytes > most) return
    if (typeof one === 'string') bytes += Buffer.byteLength(one) + 2
    else if (typeof one !== 'object' || one === null) bytes += String(one).length
    else if (Array.isArray(one)) {
      bytes += 2 + Math.max(0, one.length - 1)
      for (const item of one) count(item)
    } else {
      bytes += 1
      for (const name in one) {
        bytes += Buffer.byteLength(name) + 4
        count(one[name]!)
      }
    }
  }
  count(value)
  return bytes
}

const mb = (bytes: number): string => `${Number((bytes / MB).toFixed(1))} MB`
const ADVICE = ' Ask the system for fewer rows or fields, and hand on only what a later step needs.'
/** Some names of steps, so that whoever wrote the package knows where to look. */
function largestOf(held: Held): string {
  const large = [...held].filter(([, bytes]) => bytes >= MB).sort(([, a], [, b]) => b - a).slice(0, 3)
  return large.length === 0 ? '' : ` The largest here: ${large.map(([step, bytes]) => `"${step}" with ${mb(bytes)}`).join(', ')}.`
}

/** Null when it is not. `what` begins a sentence. */
export const tooLarge = (what: string, value: Json): StepProblem | null =>
  sizeOf(value, MOST_RESULT) > MOST_RESULT ? new StepProblem(CODE, `${what} has more than ${mb(MOST_RESULT)}, and no step hands on more.${ADVICE}`) : null

/** The results that can still be used, by the place where they are seen: the workflow, or one item or round of a loop. */
export type Held = Map<string, number>

/** Counts for one run. */
export class Holding {
  /** With the input of the run. */
  private bytes: number

  constructor(input: Json) {
    this.bytes = sizeOf(input)
  }

  /** The step has this result now, in place of the one that it had. */
  keep(held: Held, step: string, bytes: number): void {
    this.bytes += bytes - (held.get(step) ?? 0)
    held.set(step, bytes)
  }

  /** Nobody can use these any more. */
  free(held: Held): void {
    for (const bytes of held.values()) this.bytes -= bytes
    held.clear()
  }

  /** How much the steps of an `on_failure` that begins now may hold with all the others. */
  forFailure(): number {
    return Math.max(this.bytes, MOST_HELD) + FOR_FAILURES
  }

  /** Why nothing more can begin, or null. */
  whyFull(held: Held, most: number): StepProblem | null {
    return this.bytes > most ? new StepProblem(CODE, `The run holds ${mb(this.bytes)} of results, and ${mb(most)} fit, so it begins nothing more.${largestOf(held)}${ADVICE}`) : null
  }

  /** Why the run cannot take this result, or null. When it can, it has it from now on, so that nothing beside it takes the same room. */
  take(held: Held, step: string, result: Json, most: number): StepProblem | null {
    const alone = tooLarge('The result of this step', result)
    if (alone) return alone
    const bytes = sizeOf(result)
    const others = this.bytes - (held.get(step) ?? 0)
    if (bytes > SMALL && others + bytes > most) return new StepProblem(CODE, `This result has ${mb(bytes)}, and the run holds ${mb(others)} already. ${mb(most)} fit.${largestOf(held)}${ADVICE}`)
    this.keep(held, step, bytes)
    return null
  }

  /** Why an item of an `each` cannot hand this on beside what the others have, or null. When it can, it is counted. */
  add(held: Held, step: string, result: Json, most: number): StepProblem | null {
    const before = held.get(step) ?? 0
    const bytes = sizeOf(result)
    if (bytes > SMALL && before + bytes > MOST_RESULT) return new StepProblem(CODE, `This item hands on ${mb(bytes)}, and the others ${mb(before)} already. ${mb(MOST_RESULT)} fit into one result.${ADVICE}`)
    if (bytes > SMALL && this.bytes + bytes > most) return new StepProblem(CODE, `This item hands on ${mb(bytes)}, and the run holds ${mb(this.bytes)} already. ${mb(most)} fit.${largestOf(held)}${ADVICE}`)
    this.keep(held, step, before + bytes)
    return null
  }
}

/** Whether a result is taken without a question. */
export const isSmall = (result: Json): boolean => sizeOf(result, SMALL) <= SMALL
