/** What people ask about their own data, from the day it came to the day it was done (GRD-2, #2180): docs/agents/requests-of-people.md. */
export { AskDesk, type FoundInLetter, LetterAsks, type LetterAsksOptions, MAY_HAVE_COME, PERSON_WANTED, type ShownAsk, SOMEBODY_DIED } from './asks.ts'
export { documentKey, type FindsAsked, MOST_TEXTS, type NewRequest, type RequestCounts, RequestDesk, type RequestDeskOptions, type RequestRefusal, RequestRefused } from './desk.ts'
export { type About, BY_HAND, type ByHand, DECISIONS, type HandPlace, isLookedFor, type LookedPlace, needsDecisions, needsProof, type PersonWho, type Places, type ShownFind, type ShownRequest } from './kinds.ts'
export { type Day, type DueOfLaw, duesOf, heardBy, isDay, latestOf, REQUEST_TIMES, sendBy, todayIn } from './times.ts'
export { type Letter, lettersOfAnswer, lettersOfInput } from './letters.ts'
export { toldToAgent } from './told.ts'
export { RequestWork, type RequestWorkOptions } from './work.ts'
