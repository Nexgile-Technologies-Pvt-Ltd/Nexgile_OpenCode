/** What a step asks when too few sentences of its answer have a source (SAF-5), in the words of the page. */
import { fieldsOf, type FormField, type Written } from '@nexgile/agent-spec/answers'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { Question as Asked } from '../inbox/words.ts'

/** The form is one of the Runtime, in English. */
const OF_SENTENCES: Record<string, { title: TextKey; words: Record<string, TextKey> }> = {
  answer: { title: 'inbox.sentences.goes', words: { go: 'inbox.sentences.go', without: 'inbox.sentences.without', stop: 'inbox.sentences.stop' } },
  take_out: { title: 'inbox.sentences.out', words: {} },
}
export function fieldsOfQuestion({ t }: Texts, { form, details, sentences }: Pick<Asked, 'form' | 'details' | 'sentences'>): FormField[] {
  const fields = fieldsOf(form, details)
  if (sentences === null) return fields
  return fields.map((field) => {
    const own = Object.hasOwn(OF_SENTENCES, field.name) ? OF_SENTENCES[field.name]! : null
    if (!own) return field
    const words = field.options.flatMap((option) => (Object.hasOwn(own.words, option) ? [[option, t(own.words[option]!)] as const] : []))
    return { ...field, title: t(own.title), words: new Map([...field.words, ...words]) }
  })
}
/** Which sentences are taken out is asked once the answer is to go without some. */
export const isAskedOfSentences = (name: string, written: Written): boolean => name !== 'take_out' || written.answer === 'without'
