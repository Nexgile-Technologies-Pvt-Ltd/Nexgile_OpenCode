/**
 * What an agent hears once before a person is asked, because most often it can put that right by itself. A letter that is wrong is seldom wrong in one way only
 * (#2215), so it hears all of it in one answer: one after the other it would write the whole letter again for each, and its calls are used up before anybody
 * has seen anything. (docs/agents/gateway.md)
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Json, JsonObject, Problem, Refusal, ToldFirst } from '../contracts/index.ts'
import { Refused } from './refused.ts'

export const HEARD_FIRST: ReadonlySet<string> = new Set(['address_not_read', 'another_day', 'arrives_otherwise', 'asked_otherwise', 'came_earlier', 'confirms_promise', 'for_colleagues', 'letter_waits', 'mixed_papers', 'nobody_allowed', 'nobody_reads', 'not_attached', 'odd_phone', 'odd_time', 'of_somebody_else', 'one_of_several', 'only_claimed', 'only_promised', 'other_language', 'speaks_for', 'stands_otherwise', 'strangers', 'would_be_cut', 'wrong_amount'] satisfies Refusal[])

/** What of this action its agent hears first, each by itself. What is no such thing ends the action as before. */
export class HeardFirst {
  readonly told: Refused[] = []

  add(refused: Refused): void {
    this.told.push(refused)
  }

  /** `none`: with what the action goes on, when `look` has found something that its agent hears first. */
  async of<T>(look: Promise<T>, none: T): Promise<T> {
    try {
      return await look
    } catch (err) {
      if (!(err instanceof Refused) || !HEARD_FIRST.has(err.code)) throw err
      this.add(err)
      return none
    }
  }
}

const NOTHING = /(?<=^|[ \n])Nothing has happened\.[ \n]?/gu
/** The record takes a message of 20,000 characters, and what it does not take the agent would hear again each time. */
const LONGEST = 16_000
/** With a number each. That nothing has happened stands above them, once for all. */
const listOf = (all: ReadonlyArray<Pick<ToldFirst, 'message'>>): string => all.map(({ message }, at) => `${at + 1}. ${startOf(message.replace(NOTHING, '').trim(), Math.floor(LONGEST / all.length))}`).join('\n')

/** One refusal for all of them: the first one gives it its name, and the record has the others beside it. */
export function allAtOnce(all: readonly Refused[]): Refused {
  const [first, ...more] = all
  if (more.length === 0) return first!
  const message = `${all.length} things are odd about this, and here is all of it. Nothing has happened. Look at each of them, and then ask for the action once more, with all of it put right at the same time.\n${listOf(all)}`
  return new Refused(first!.code, message, { ...first!.details, also: alsoOf(more) })
}
/** For the record, in the details of the refusal with which they were said. */
export const alsoOf = (all: ReadonlyArray<Pick<ToldFirst, 'code' | 'details'>>): JsonObject[] => all.map(({ code, details }) => ({ code, ...(details && { details }) }))

/** Behind what the agent hears of something else, such as a gap in its text, before the action gets here. Empty: there is nothing more. */
export const besideThat = (all: ReadonlyArray<Pick<ToldFirst, 'message'>>): string =>
  all.length === 0 ? '' : `\n${all.length === 1 ? 'One more thing is' : `${all.length} more things are`} odd about this action. Put it right at the same time, so that you write the text only once:\n${listOf(all)}`

/** All that this refusal tells the agent before a person is asked. Empty: it says no for another reason. */
export const hearsWith = ({ code, details }: Pick<Refused, 'code' | 'details'>): Array<Omit<ToldFirst, 'message'>> =>
  HEARD_FIRST.has(code) ? [{ code, ...(details && { details }) }, ...besideOf(details).map((one) => ({ code: one.code as string, ...(isObject(one.details) && { details: one.details }) }))] : []
const besideOf = (details: Json | undefined): JsonObject[] => {
  const also = isObject(details) ? details.also : undefined
  return Array.isArray(also) ? also.filter((one): one is JsonObject => isObject(one) && typeof one.code === 'string') : []
}
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What the record keeps of each time that this was said in a refusal, also beside other things. Empty: this refusal says nothing of it. */
export const saidOf = ({ code, details }: Pick<Problem, 'code' | 'details'>, wanted: string): Array<Json | undefined> => [...(code === wanted ? [details] : []), ...besideOf(details).flatMap((one) => (one.code === wanted ? [one.details] : []))]
