/**
 * How much the values of a run may hold. The Runtime has all results that a step can use in its memory, so a run in which each step hands on
 * twice what it was given would fill it and end every other run too. No single value is larger than `VALUE_LIMIT`.
 */
import { sizeOf } from '@nexgile/agent-spec/expr'
import { VALUE_LIMIT } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import { StepProblem } from './problems.ts'
import type { Frame } from './work.ts'

/** Characters of everything that a step can use, written as JSON: the input of the run and what the steps before it gave. */
export const HELD_LIMIT = 100_000_000

/** A result is counted once, however many steps come after it. */
const counted = new WeakMap<object, number>()
function sizeOfResult(value: Json): number {
  if (typeof value !== 'object' || value === null) return sizeOf(value)
  const known = counted.get(value)
  if (known !== undefined) return known
  const size = sizeOf(value, HELD_LIMIT)
  counted.set(value, size)
  return size
}

export function heldBy({ steps }: Pick<Frame, 'steps'>, input: Json): number {
  let held = sizeOfResult(input)
  for (const result of Object.values(steps)) if ('output' in result) held += sizeOfResult(result.output as Json)
  return held
}

const million = (characters: number): string => `${Math.floor(characters / 1_000_000)} million characters`

/** Why nothing more can be done with what the run has. `room` is more than `HELD_LIMIT` for the steps that answer a failure: they have to go on. */
export function whyFull({ steps, room = HELD_LIMIT }: Pick<Frame, 'steps' | 'room'>, input: Json): StepProblem | null {
  if (heldBy({ steps }, input) <= room) return null
  return new StepProblem('run_too_large', `The steps before this one have given more than ${million(HELD_LIMIT)} together, and the run holds all of it. Let them give only the fields that are used later, or do a part of the work in a workflow of its own, which gives back only its output.`)
}

/** What a step gives, where it is not made out of an expression. */
export function mustNotBeTooLarge(output: Json): void {
  if (sizeOf(output, VALUE_LIMIT) > VALUE_LIMIT) throw tooLarge('What the step gives')
}
export const tooLarge = (what: string): StepProblem =>
  new StepProblem('value_too_large', `${what} would hold more than ${million(VALUE_LIMIT)}, and no value of a run may be larger. Let it give only the fields that are used later.`)
