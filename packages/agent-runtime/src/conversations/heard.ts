/** What came to a conversation in another place (`outside.ts`), and how much of it one message takes along. */
import type { SaidBefore } from './texts.ts'

export interface Heard {
  id: string
  /** Null: nobody can read it any more. */
  said: SaidBefore | null
}

const MOST_HEARD = 50
/** Together with the message, it has to leave room for the conversation itself. */
const MOST_CHARACTERS_HEARD = 40_000

export interface TakenAlong {
  /** All of them: none comes a second time, also what is left out here. */
  ids: string[]
  before: SaidBefore[]
}
export const NOTHING_HEARD: TakenAlong = { ids: [], before: [] }

/** The newest ones, in their order. */
export function fitHeard(all: readonly Heard[]): TakenAlong {
  const readable = all.flatMap(({ id, said }) => (said ? [{ ...said, id }] : []))
  let room = MOST_CHARACTERS_HEARD
  const fits = readable.toReversed().findIndex(({ text }, index) => index === MOST_HEARD || (room -= text.length) < 0)
  const before = fits === -1 ? readable : readable.slice(readable.length - fits)
  return { ids: all.map(({ id }) => id), before }
}
