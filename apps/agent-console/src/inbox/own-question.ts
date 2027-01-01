/** What the Runtime itself asks, in the language of the page (`@nexgile/agent-spec/own-questions`). The words of a package, a system or a person stay as they are. */
import { fieldsOf, type FormField, type Written } from '@nexgile/agent-spec/answers'
import { fieldsIn, type KindOfFields, type OwnQuestion, ownQuestion, titleIn } from '@nexgile/agent-spec/own-questions'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { Question as Asking } from './words.ts'

type Asked = Pick<Asking, 'title' | 'text' | 'form' | 'details' | 'about' | 'computer' | 'sentences'>

/** What the page says of a question. `own` null: somebody else has written it. */
export interface QuestionWords {
  title: string
  own: OwnQuestion | null
  fields: FormField[]
}
export function wordsOfQuestion({ language }: Pick<Texts, 'language'>, { title, text, form, details, about, computer, sentences }: Asked): QuestionWords {
  const own = ownQuestion(language, { title, text })
  const kind: KindOfFields | null = own?.kind ?? (sentences !== null ? 'sentences' : (computer ?? (about !== null ? 'asked_back' : null)))
  return { title: visible(own?.title ?? titleIn(language, title)), own, fields: fieldsIn(language, kind, fieldsOf(form, details)) }
}
/** Which sentences are taken out is asked once the answer is to go without some. */
export const isAskedOfSentences = (name: string, written: Written): boolean => name !== 'take_out' || written.answer === 'without'
