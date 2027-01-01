/**
 * AUT-4: the platform asks a small model whether the sentence of a check holds for an event, while the workspace of the task may sleep. The model is one of the
 * organisation's own, asked as the chat of Cowork asks it (`wiki/model.ts`): with its rules for models and for messages, and with the budgets of the person in whose
 * name the task would run. A connection to a server of the company cannot be asked from here, so an organisation that has no other uses a script.
 */
import type { OrgTx } from '@nexgile/db'
import type { TaskCheckAnswer, TaskCheckProblem, TaskCheckWait } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { smallestFirst } from '../../modules/ai-settings/cowork.ts'
import { ModelRefused, wikiModels, type WikiModel } from '../../wiki/model.ts'
import type { Content } from '../task-starts/message.ts'
import { ANSWER_TOKENS, answerOf, questionOf } from './question.ts'

/** The made-up model of the local stack (`infra/dev/made-up-checker.ts`). */
export const FAKE_CHECKER = 'nexgile-fake-checker'
/** An answer that takes longer is none: a small model needs a second or two for its line. */
const LONGEST_MS = 60_000
/** Asked again once when the answer has another shape. */
const ASKED = 2

/** What a check said of one message. */
export interface Verdict {
  answer: TaskCheckAnswer
  reason: string | null
  /** Why it failed. */
  problem: TaskCheckProblem | null
  /** What a script worked out for the run. */
  result: Record<string, string> | null
  usd: number
}
/** There is no answer now, but there may be one later: at `againAt`, where that is known. */
export interface Later {
  wait: TaskCheckWait
  againAt: Date | null
  usd: number
}
export const isLater = (said: Verdict | Later): said is Later => 'wait' in said

export const failed = (problem: TaskCheckProblem, usd = 0, reason: string | null = null): Verdict => ({ answer: 'failed', reason, problem, result: null, usd })

export interface Checker {
  /** As the page shows it. */
  model: string
  ask(title: string | null, content: Content, signal: AbortSignal): Promise<Verdict | Later>
}

export type CheckerDeps = Pick<AppDeps, 'db' | 'keys' | 'usage' | 'logger' | 'config' | 'now'>

export interface Checkers {
  /** The models that can be asked from here, the smallest first. */
  names(tx: OrgTx, userId: string | null): Promise<string[]>
  /** Null when no model can be asked. A wanted one that is not offered any more is the smallest one. */
  of(orgId: string, check: { sentence: string; model: string | null }, userId: string | null): Promise<Checker | null>
}

export function checkersOf(deps: CheckerDeps): Checkers {
  const models = wikiModels(deps, { work: 'automation', source: 'task_check', fakeModel: FAKE_CHECKER })
  const names = (tx: OrgTx, userId: string | null) => (deps.config.directModelFakeUrl ? models.names(tx, { userId }) : smallestFirst(tx, { userId }))
  return {
    names,
    async of(orgId, { sentence, model }, userId) {
      const offered = await deps.db.withOrg(orgId, (tx) => names(tx, userId), { name: 'cowork.task_check_models' })
      const one = model !== null && offered.includes(model) ? model : offered[0]
      const asked = one === undefined ? null : await models.of(orgId, one, { userId })
      return asked && checkerWith(asked, sentence)
    },
  }
}

/** Its own for the tests with a real model. */
export function checkerWith(model: Pick<WikiModel, 'name' | 'ask'>, sentence: string): Checker {
  return {
    model: model.name,
    async ask(title, content, signal) {
      const question = questionOf(sentence, title, content, crypto.randomUUID().slice(0, 8))
      let usd = 0
      try {
        for (let asked = 0; asked < ASKED; asked++) {
          const reply = await model.ask(question, { signal: AbortSignal.any([signal, AbortSignal.timeout(LONGEST_MS)]), maxTokens: ANSWER_TOKENS })
          usd += reply.usd
          const said = answerOf(reply.text)
          if (said) return { ...said, problem: null, result: null, usd }
        }
        return failed('other_answer', usd)
      } catch (err) {
        if (!(err instanceof ModelRefused)) throw err
        usd += err.usd
        if (err.problem === 'budget') return { wait: 'budget', againAt: err.againAt, usd }
        if (err.isPassing) return { wait: 'model_away', againAt: err.againAt, usd }
        return failed(err.problem === 'credentials' || err.problem === 'balance' ? 'model_refused' : err.problem === 'model' || err.problem === 'no_model' ? 'no_model' : 'other_answer', usd)
      }
    },
  }
}
