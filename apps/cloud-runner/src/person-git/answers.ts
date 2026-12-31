/**
 * What platform-api says about the people of a workspace, kept for some seconds: whose name stands on commits (connection.ts) and whose
 * key signs them (signing.ts). A part of each answer is what the organisation chose, the same for everybody. So an answer about one
 * person that says another choice ends the answers from before it about all the others.
 *
 * While the platform does not answer, the last answer holds. For somebody about whom it said nothing yet, what the organisation chose
 * holds, as it was last heard, also after a restart: it is written to a file of the config folder, which no command of a session
 * reaches, without what is a person's.
 */
import { readFileSync } from 'node:fs'
import type { z } from 'zod'
import { atomicWriteJson } from '../atomic-json.ts'
import { logEvent, type RunnerLogEvent } from '../log.ts'
import { PlatformApiError } from '../platform-api.ts'

export const ANSWER_MS = 30_000
/** After an answer that did not come, nobody waits for another one this long. */
export const AWAY_MS = 10_000

export interface AnswersOptions<T> {
  /** Throws a `PlatformApiError`; null: nobody known. */
  ask(personId: string | null): Promise<T>
  schema: z.ZodType<T>
  file: string
  /** What the organisation chose, as a text that is another one when it chose something else. */
  choiceIn(answer: T): string
  /** The answer without what is of the person. */
  ofNobody(answer: T): T
  /** Of the log line when the file cannot be written. */
  event: RunnerLogEvent
  now: () => number
  answerMs: number
}

export interface Answers<T> {
  /** Null: nothing is known, as the platform never answered. `keptMs`: how old the answer may be, when it matters more than usual. */
  of(personId: string | null, keptMs?: number): Promise<T | null>
  /** The next `of` asks again. */
  forget(personId: string | null): void
}

export function createAnswers<T>({ ask: askPlatform, schema, file, choiceIn, ofNobody, event, now, answerMs }: AnswersOptions<T>): Answers<T> {
  const known = new Map<string | null, { at: number; answer: T }>()
  const asking = new Map<string | null, Promise<T | null>>()
  let awayUntil = 0
  /** The last answer, whoever it was about, without the person. */
  let newest: { at: number; answer: T } | null = null
  let written = ''
  try {
    newest = { at: Number.NEGATIVE_INFINITY, answer: schema.parse(JSON.parse(readFileSync(file, 'utf8'))) }
    written = JSON.stringify(newest.answer)
  } catch {
    // none yet
  }

  function heard(at: number, answer: T): void {
    newest = { at, answer: ofNobody(answer) }
    const text = JSON.stringify(newest.answer)
    if (text === written) return
    try {
      atomicWriteJson(file, newest.answer)
      written = text
    } catch (error) {
      logEvent(event, { result: 'error', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
  const isOld = (answer: T): boolean => newest !== null && choiceIn(answer) !== choiceIn(newest.answer)
  /** Without a new answer. */
  function best(personId: string | null): T | null {
    const have = known.get(personId)?.answer
    return have && !isOld(have) ? have : newest?.answer ?? null
  }

  async function ask(personId: string | null): Promise<T | null> {
    const at = now()
    try {
      const answer = await askPlatform(personId)
      // asked before a newer answer that says another choice
      if (newest && at < newest.at && isOld(answer)) return ask(personId)
      known.set(personId, { at, answer })
      heard(at, answer)
      return answer
    } catch (error) {
      // a person whom the platform does not take as one (an id of an old session) has nothing here
      if (error instanceof PlatformApiError && error.status === 400 && personId !== null) return ask(null)
      awayUntil = now() + AWAY_MS
      return best(personId)
    }
  }

  return {
    of(personId, keptMs = answerMs) {
      const have = known.get(personId)
      if (have && now() - have.at < keptMs && !isOld(have.answer)) return Promise.resolve(have.answer)
      if (now() < awayUntil) return Promise.resolve(best(personId))
      let running = asking.get(personId)
      if (!running) {
        running = ask(personId).finally(() => asking.delete(personId))
        asking.set(personId, running)
      }
      return running
    },
    forget(personId) {
      const have = known.get(personId)
      if (have) have.at = Number.NEGATIVE_INFINITY
      awayUntil = 0
    },
  }
}
