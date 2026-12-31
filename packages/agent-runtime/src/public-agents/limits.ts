/** The walls around an agent for people without an account (#2177). What an administrator chooses stands in `store/public-agents.ts`; here is what holds for all. */
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

/** What an administrator begins with, and how far they may go. */
export const USUAL_TERMS = { perVisitor: 30, perNetwork: 200, forAll: null, dayUsd: '10', keepDays: 30 } as const
export const MOST_TERMS = { perVisitor: 1_000, perNetwork: 100_000, forAll: 1_000_000, dayUsd: 100_000, keepDays: 3_650, sites: 50 } as const

/** Letters in one message of a visitor. An employee may paste a whole letter; a robot would fill the budget with it. */
export const MOST_LETTERS = 2_000
/** Messages of one visitor in a minute, in one program. */
export const MOST_IN_A_MINUTE = 6
/** Requests of one network in a minute, in one program: the page, the window and what is said in it together. */
export const MOST_ASKS_IN_A_MINUTE = 300

/** A code is good for so long, and the next one can be sent after a minute. */
export const CODE_MS = 10 * MINUTE
export const NEXT_CODE_MS = MINUTE
/** Then this code or this field opens no more. */
export const MOST_TRIES = 5
/** In a day: wrong ones of one visitor, of one network and about one address or number, and codes to one address and for one visitor. */
export const MOST_WRONG = { visitor: 10, network: 30, value: 10 } as const
export const MOST_CODES = { visitor: 10, value: 6 } as const
/** Cases that begin for a person of the company, of one visitor and of one network in a day. */
export const MOST_HANDED_OVER = { visitor: 5, network: 30 } as const
/** Letters of what somebody writes as the way to answer. */
export const MOST_CONTACT = 200
/** So many websites that nobody has named are written down in a day. */
export const MOST_SITES_NOTED = 50
/** So long a visitor stays who they have proven to be. */
export const PROVEN_MS = DAY

/**
 * How many zeros the answer to a riddle has to begin with. Nobody sees it: the browser counts for a moment, and a program that wants to begin
 * thousands of talks counts for hours. From so many new visitors of one network in a day on it is asked, and each step is twice as long.
 */
export const RIDDLES = [{ from: 5, bits: 15 }, { from: 20, bits: 17 }, { from: 60, bits: 19 }] as const
/** The same for everybody, when so many come in one minute to one program. */
export const CROWD = { inAMinute: 60, bits: 15 } as const
export const RIDDLE_MS = 5 * MINUTE

/** A visitor without a talk is forgotten, an address is, for one more code, and counts of days are kept so long for the page of the administrator. */
export const KEPT_FOR_VISITORS = { visitorMs: 2 * DAY, addressMs: 60 * MINUTE, countedDays: 90 } as const
