/**
 * Somebody is asked for the password of a file for which a run waits, when the area says whom. The password is no part of the answer: it is typed in beside the question, opens the file, and
 * is forgotten. Then the question is answered by itself, and the run reads the file. Each run asks once for a file: whoever says that the work goes on without it is not asked again.
 */
import { z } from 'zod'
import { askedAbout, wordsOfField } from '@nexgile/agent-spec/own-questions'
import type { Clock, JsonObject, Question, QuestionFieldDetails, QuestionRequest, RunScope } from '../contracts/index.ts'
import { type FileRow, isTurnOfTalk, listQuestionsFor, type Store } from '../store/index.ts'

/** Whom an area asks for the password of a file, as the setting `filePasswords` says it. Nobody, unless it names a role. */
export const filePasswordsSchema = z.strictObject({
  ask: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is not a role: small letters, digits and "-", at most 64').describe('The role that a run asks when a file opens only with a password that the area has not written down. Without it, nobody is asked, and the run goes on without the file.').optional(),
  hours: z.int().min(1).max(720).describe('For how many hours the run waits for an answer. After half of them the administrators are asked too.').default(24),
})
export type FilePasswords = z.output<typeof filePasswordsSchema>
export const ASKS_NOBODY: FilePasswords = { hours: 24 }

/** Whom an area asks, and for how many hours before the work goes on without the file. */
export interface PasswordRules {
  role: string
  hours: number
}
/** What people can say beside opening it. */
export type PasswordAnswer = { answer: 'without' }

/** The key of the question of a run, with the number of the file. A page finds the file by it. The record takes what stands behind "password:" for a password, and hides it. */
const KEY = 'locked-file:'
export const passwordKey = (file: string): string => `${KEY}${file}`
/** Of which file the question asks the password. Null: it is another question. */
export const fileOfPasswordKey = (requestKey: string): string | null => (requestKey.startsWith(KEY) ? requestKey.slice(KEY.length) : null)

const WORDS = wordsOfField('file_password', 'answer')
const FORM = { type: 'object', properties: { answer: { type: 'string', enum: ['without'], title: WORDS.title } }, required: ['answer'] } as const satisfies JsonObject
const DETAILS: Record<string, QuestionFieldDetails> = { answer: { options: { ...WORDS.options } } }
const STAND_IN = 'administrator'
const HOUR_MS = 3_600_000

export interface PasswordQuestionsDeps {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  /** Null: this area asks nobody. */
  rulesOf(areaId: string): PasswordRules | null
  /** Whether a password opens this file at all. */
  isOneNeeded(areaId: string, file: FileRow): Promise<boolean>
  questions(): {
    ask(request: QuestionRequest): Promise<Question>
    end(input: { areaId: string; questionId: string; reason: string }): Promise<void>
  }
}

export class PasswordQuestions {
  constructor(private readonly deps: PasswordQuestionsDeps) {}

  isOn(areaId: string): boolean {
    return this.deps.rulesOf(areaId) !== null
  }

  /** The number of the question for which the run waits. Null: nobody is asked here, or the question is over. */
  async ask(scope: RunScope, file: FileRow): Promise<string | null> {
    const { store, clock, rulesOf, questions, isOneNeeded } = this.deps
    const { id, name } = file
    const rules = rulesOf(scope.areaId)
    // whoever talks with an agent has given the file themselves, and waits for an answer now
    if (rules === null || (await store.inArea(scope.areaId, (tx) => isTurnOfTalk(tx, scope.runId), 'files.password_asked'))) return null
    if (!(await isOneNeeded(scope.areaId, file))) return null
    const now = clock.now().getTime()
    const at = (hours: number): string => new Date(now + hours * HOUR_MS).toISOString()
    const { questionId, state } = await questions().ask({
      scope, requestKey: passwordKey(id), ...askedAbout('file_password', { file: name }), form: FORM as unknown as JsonObject, details: DETAILS,
      people: { role: rules.role, standInRole: rules.role === STAND_IN ? null : STAND_IN, deadline: at(rules.hours / 2), end: at(rules.hours), ours: true },
    })
    return state === 'open' ? questionId : null
  }

  /** The file is open, so nobody has to answer any more. The record of the run says who has opened it. */
  async opened(areaId: string, { id }: Pick<FileRow, 'id'>): Promise<void> {
    const { store, questions } = this.deps
    for (const questionId of await store.inArea(areaId, (tx) => listQuestionsFor(tx, passwordKey(id)), 'files.password_open')) {
      await questions().end({ areaId, questionId, reason: 'The file is open now.' })
    }
  }
}
