/**
 * Questions to the company map with the sign-in of this computer at Nexgile Cloud (USE-2): of the program in the terminal (docs/terminal/data.md) and of the chats on this computer
 * (docs/desktop/company-map.md). They ask the engine of the computer, which has the sign-in, and the engine asks the platform as the web app does. So no token leaves the engine, and
 * nothing of an answer is written down on the computer.
 */
import type { BudgetEnd, CoworkRulesKnown, CoworkRulesLine, MapAnswer, MapAskStep } from '@nexgile/platform-client'
import type { CloudThreadsAnswer } from './threads'

export type { BudgetEnd, DataNoAnswer, MapAnswer, MapAskExample, MapAskReason } from '@nexgile/platform-client'

export type CloudMapCall =
  /** In which organisations the person can ask, and where not, why (`companyMap.places`). */
  | { do: 'places' }
  /** One question (`companyMap.ask`). The same id asks it once, however often it is sent. */
  | { do: 'ask'; orgId: string; body: { id: string; [field: string]: unknown } }
  /** Nobody waits for the question with this id any more. */
  | { do: 'stop'; id: string }

/** As of a call for threads. `value` is what the route answers; of a question, how it ended, and `{ stopped: true }` when somebody stopped it. */
export type CloudMapAnswer = CloudThreadsAnswer

// ── the chats of this computer ──────────────────────────────────────────────

export interface OwnMapPlace { id: string; slug: string; name: string }
/** `there`: this computer can ask, in these organisations. `sign_in`: its sign-in was not asked for the map, and another one gives it. `none`: nobody is signed in, or none of their organisations has one. */
export interface OwnMapWhere {
  state: 'there' | 'sign_in' | 'none'
  /** The cloud that this computer is signed in to. */
  address: string | null
  places: readonly OwnMapPlace[]
}

/** Why there is no answer. The codes are those of the answer's lines (`MapAskLine`), and: `away` (the cloud does not answer), `signed_out`, `sign_in`, `before` (the question that it goes on from is gone), `limited_calls` (too many questions in a minute). */
export interface OwnMapProblem { why: string; end?: BudgetEnd; seconds?: number }
export type OwnMapEnd =
  | { answer: MapAnswer }
  /** A rule for messages wants a word first, or it stopped the question. Nothing was sent to a model. */
  | { asks: Extract<CoworkRulesLine, { ruled: 'asks' }> }
  | { refused: Extract<CoworkRulesLine, { ruled: 'refused' }> }
  | { problem: OwnMapProblem }
  | { stopped: true }

/** A question of a chat on this computer, and what came of it. It lives in the memory of the app and is never written down. */
export interface OwnMapAsked {
  id: string
  organisation: OwnMapPlace | null
  address: string
  /** Null: it was opened by its id, and the answer has the words. */
  question: string | null
  follows: string | null
  /** What a rule of the organisation for messages did with the words before they went out; `question` is what went. */
  underRules?: Pick<Extract<CoworkRulesLine, { ruled: 'kept' }>, 'did' | 'rules' | 'contact'>
  end: OwnMapEnd
}

export type OwnMapCall =
  | { do: 'where' }
  /** What this computer still knows of a question. Null: nothing any more, and it can be asked again by its id. */
  | { do: 'look'; id: string }
  /** The same as soon as it is over. */
  | { do: 'wait'; id: string }
  | { do: 'ask'; id: string; orgId: string; question?: string; follows?: string | null; timeZone?: string; rules?: CoworkRulesKnown }
  | { do: 'step'; id: string }
  | { do: 'stop'; id: string }

/** What is done for a question at the moment. */
export interface OwnMapStep { do: MapAskStep; source: string | null }
export interface OwnMapAnswers { where: OwnMapWhere; look: OwnMapAsked | 'asking' | null; wait: OwnMapAsked | null; ask: OwnMapAsked; step: OwnMapStep | null; stop: null }
