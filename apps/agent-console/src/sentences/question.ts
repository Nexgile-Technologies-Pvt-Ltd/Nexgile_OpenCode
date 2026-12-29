/** What the Runtime itself asks with a form of its own, in the words of the page: when too few sentences of an answer have a source (SAF-5), and when an agent on a computer needs a person's hands (SBX-4). */
import { fieldsOf, type FormField, type Written } from '@nexgile/agent-spec/answers'
import type { TextKey, Texts } from '../i18n/index.ts'
import { deedOf, type Entry, type Question as Asked } from '../inbox/words.ts'
import { titleOfQuestion } from '../runs/sentenced.ts'

/** Such a form is in English. */
type InOwnWords = Record<string, { title: TextKey; words: Record<string, TextKey> }>
const OF_SENTENCES: InOwnWords = {
  answer: { title: 'inbox.sentences.goes', words: { go: 'inbox.sentences.go', without: 'inbox.sentences.without', stop: 'inbox.sentences.stop' } },
  take_out: { title: 'inbox.sentences.out', words: {} },
}
const OF_COMPUTER: InOwnWords = {
  answer: { title: 'inbox.question.hands', words: { done: 'inbox.question.hands.done', cannot: 'inbox.question.hands.cannot' } },
  words: { title: 'inbox.question.hands.words', words: {} },
}
export function fieldsOfQuestion({ t }: Texts, { form, details, sentences, computer }: Pick<Asked, 'form' | 'details' | 'sentences' | 'computer'>): FormField[] {
  const fields = fieldsOf(form, details)
  const words = sentences !== null ? OF_SENTENCES : computer !== null ? OF_COMPUTER : null
  if (words === null) return fields
  return fields.map((field) => {
    const own = Object.hasOwn(words, field.name) ? words[field.name]! : null
    if (!own) return field
    const options = field.options.flatMap((option) => (Object.hasOwn(own.words, option) ? [[option, t(own.words[option]!)] as const] : []))
    return { ...field, title: t(own.title), words: new Map([...field.words, ...options]) }
  })
}
/** Which sentences are taken out is asked once the answer is to go without some. */
export const isAskedOfSentences = (name: string, written: Written): boolean => name !== 'take_out' || written.answer === 'without'

/** What waits, in a list of approvals and questions. */
export const nameOfEntry = (texts: Texts, entry: Pick<Entry, 'kind' | 'title' | 'amount'>): string => (entry.kind === 'question' ? titleOfQuestion(texts, entry.title) : deedOf(texts, entry))
