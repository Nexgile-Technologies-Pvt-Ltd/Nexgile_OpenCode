/**
 * The texts of an approval or a question in the language of whoever reads it (docs/agents/approvals.md, "In another language"). The text stays where it stands. Its translation
 * comes below it, wherever the page shows it (`LongText`), once somebody has asked for one (`pages/ReadIn.tsx`).
 */
import type { FormField } from '@nexgile/agent-spec/answers'
import { createContext, type ReactNode, useContext } from 'react'
import { withLateTexts } from '../i18n/index.ts'

export interface InLanguage {
  /** What stands below this text. Null: there is no translation of it, because it is in this language already, or is no text. */
  show(text: string): ReactNode
  /** In one line, for a place that has no room below. */
  said(text: string): string | null
}
export const InLanguageContext = createContext<InLanguage | null>(null)

/** Below a text from outside that the page shows. */
export const Translated = ({ text }: { text: string }) => useContext(InLanguageContext)?.show(text) ?? null

/** The title of a field and the words of a choice, each with its translation behind it. */
export function fieldsInBoth(fields: readonly FormField[], reading: InLanguage | null): readonly FormField[] {
  if (!reading) return fields
  const both = (text: string): string => {
    const said = reading.said(text)
    return said === null ? text : `${text} · ${said}`
  }
  return fields.map((field) => ({ ...field, title: both(field.title), description: field.description && both(field.description), words: new Map([...field.words].map(([value, words]) => [value, both(words)])) }))
}

/** Only in an area with the part `translations`, and for whoever sees the values. */
export const READ_IN = { path: 'inbox/translated', load: async () => (await withLateTexts(import('./pages/ReadIn.tsx'), 'files', 'inbox.files', 'inbox.translated', 'inbox.values')).ReadIn }
