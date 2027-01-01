/**
 * Questions to the company map for the program in the terminal (USE-2, docs/terminal/data.md). It asks the engine of its computer, which has the sign-in at Nexgile Cloud, and
 * the engine asks the platform as the web app does. So no token leaves the engine, and nothing of an answer is written down on the computer.
 */
import type { CloudThreadsAnswer } from './threads'

export type CloudMapCall =
  /** In which organisations the person can ask, and where not, why (`companyMap.places`). */
  | { do: 'places' }
  /** One question (`companyMap.ask`). The same id asks it once, however often it is sent. */
  | { do: 'ask'; orgId: string; body: { id: string; [field: string]: unknown } }
  /** Nobody waits for the question with this id any more. */
  | { do: 'stop'; id: string }

/** As of a call for threads. `value` is what the route answers; of a question, how it ended, and `{ stopped: true }` when somebody stopped it. */
export type CloudMapAnswer = CloudThreadsAnswer
