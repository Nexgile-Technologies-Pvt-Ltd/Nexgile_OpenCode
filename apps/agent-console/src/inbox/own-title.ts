/** The titles of what the Runtime itself asks, and the answers to it, in the language of the page. Without the texts of the questions: a list and the story of a run do not need them. */
import { answerIn, type KindOfFields, kindOfTitle, titleIn, titleOfApprovalIn } from '@nexgile/agent-spec/own-questions/titles'
import { type Money, moneyIn } from '@nexgile/agent-spec/values'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { Entry } from './words.ts'

/** What a question is about, wherever it stands in a list. Empty: the reader may not know it. */
export const titleOfQuestion = ({ language }: Pick<Texts, 'language'>, title: string): string => visible(titleIn(language, title))

/** `Book the refund: EUR 800.00`: what stands on the button, and in every list. */
export const deedOf = ({ t, language }: Texts, { title, amount }: { title: string; amount: Money | null }): string => {
  const name = visible(titleOfApprovalIn(language, title))
  return amount ? t('inbox.deed', { title: name, amount: moneyIn(language, amount) }) : name
}

/** What waits, in a list of approvals and questions. */
export const nameOfEntry = (texts: Texts, entry: Pick<Entry, 'kind' | 'title' | 'amount'>): string => (entry.kind === 'question' ? titleOfQuestion(texts, entry.title) : deedOf(texts, entry))

/** The keys of the requests whose questions have the title of their step, or of an approval. */
const BY_KEY: ReadonlyArray<readonly [RegExp, KindOfFields]> = [[/\/look-\d+$/, 'plan'], [/^about:/, 'asked_back']]
/** An answer in the record, with the names of the fields and of the choices as people read them. The same one, when a package has written the form. */
export function answerInWords<T>({ language }: Pick<Texts, 'language'>, asked: { title: string; step: string } | undefined, answer: T): T | Record<string, unknown> {
  if (!asked || typeof answer !== 'object' || answer === null || Array.isArray(answer)) return answer
  const kind = kindOfTitle(asked.title) ?? BY_KEY.find(([key]) => key.test(asked.step))?.[1]
  if (kind === undefined) return answer
  // the numbers of the sentences say nothing here: the next line of the story has the sentences themselves
  const { take_out: _, ...rest } = answer as Readonly<Record<string, unknown>>
  return answerIn(language, kind, kind === 'sentences' || kind === 'deeds' || kind === 'deed_text' || kind === 'asks' || kind === 'asks_text' ? rest : (answer as Readonly<Record<string, unknown>>))
}
