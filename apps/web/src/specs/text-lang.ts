/**
 * The language of what people and the agent wrote, for the `lang` of its element: the pages are in English, and a
 * German document in them is read out in German, its spelling checked and its long words broken as German ones.
 * Of a document that is written in, the editor says it itself (`editor/text-language.ts`).
 */
import { detectLanguage, type TextLanguage } from '@nexgile/spec-model/text-language'

/** The language of `text`, or undefined where it does not say: its element is then in the page's. */
export const langOf = (text: string): TextLanguage | undefined => detectLanguage(text) ?? undefined
