/**
 * What a person sees before they say yes to a change: not only what the agent has put in, but what would come of it. A letter from a template with
 * its values, who gets it and who is left out, what is there already, what it costs. The function in `shows` of an action makes it, and it only
 * reads.
 *
 * The yes is for exactly this. It is made again when the yes is there, and when it is not the same any more, the person is asked again. Then the
 * function that does the work gets it as `agreed`, and sends what stands there. So the same question has to give the same answer: no time of
 * now stands in it, and no number that is made anew each time. (docs/agents/ready-connections.md)
 */
import type { LeftOut, ShownFact, StandsFor } from '@nexgile/agent-spec/shown-before'
import type { JsonObject } from '../json.ts'
import type { FunctionParts, PrepareParts } from './index.ts'

/** One of what goes out: a letter, a post, a record. */
export interface ShownPart {
  /** Who gets it, or which record it is, as people know it: "Kim Example, kim@northwind.test". */
  to?: string
  /** Its subject or its heading. */
  title?: string
  /** The finished text, with every value in its place. */
  text?: string
  /** For words that take the place of others: those that stand there now. */
  before?: string
  /** Files of the case that go with it, by the numbers that stand in the input. */
  files?: string[]
  /** What each of its pictures shows, for people who cannot see it, in the same order. Null: nobody has written that, and whoever says yes is told so. */
  described?: Array<string | null>
  /** The same for the function that sends it: the number of the receiver, the text with its layout. The yes holds for it too, and people do not read it. */
  raw?: JsonObject
}

/** One of those who may open something, before and after a change of its rights. */
export interface ShownRight {
  /** As people know them: "Mia Member", "Finance Members". */
  who: string
  /** What tells them from another one with this name, or who is in a group. */
  about?: string
  /** One that is not simply a person, and a page says so in the language of whoever reads. `everybody`: all who may open the thing that `who` names, such as a space. `us`: the account of the connection. */
  standsFor?: StandsFor
  /** What they may do: `read`, `change`, `own`, or the name that the system has for it. Null: nothing. */
  before: string | null
  after: string | null
}
/** One version of a file. */
export interface ShownVersion {
  version: string
  by: string | null
  at: string | null
  comment: string | null
  /** The one that people see now. */
  isNow?: true
}

export interface ShownBefore {
  /** In whose name everybody sees it. */
  as?: { name: string; handle?: string }
  parts: ShownPart[]
  /** To how many people it goes, or how many records it changes. */
  people?: number
  records?: number
  leftOut?: Array<{ name: string; why: LeftOut }>
  /** In the order in which they are read. A time is one as `2027-01-21T09:00:00Z`, and an amount has its currency: "9150.00 EUR". */
  facts?: Array<{ kind: ShownFact; value: string }>
  /** For a change of rights: everybody who may open it before or after, those with a difference first. */
  rights?: ShownRight[]
  /** For a file that goes back to an older version: the one of now, and that one. */
  versions?: ShownVersion[]
}

/** It may ask, and only to read. A `BadInput` says what is wrong with the input, before anybody is asked. */
export type Show = (parts: ShowParts) => Promise<ShownBefore>
/** `known`: nobody was asked, and the action is tried again. What it has written down may say that it was done, and then nothing can be shown any more. */
export type ShowParts = PrepareParts & Pick<FunctionParts, 'file' | 'known'>
/** What a person sees of something before it goes. When nobody was asked and the action is tried again, it may be gone already. */
export const beforeItGoes = (see: Show): Show => async (parts) => (parts.known === null ? see(parts) : { parts: [] })
/** By the id of the system and the name in `shows`. */
export type AppShows = Readonly<Record<string, Readonly<Record<string, Show>>>>

/** More of it than this nobody can look at, and a change of so much goes in parts. */
export const MOST_SHOWN = 2_000_000
