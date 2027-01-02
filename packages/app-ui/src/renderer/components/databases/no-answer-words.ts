/** Why a source gave no answer (WIS-4), in the web app and in the chats of the desktop app (USE-2). */
import type { TFunction } from 'i18next'
import type { DataNoAnswer } from '@nexgile/shared/cloud/company-map'
import { isKnownNote, noteInWords } from '@nexgile/shared/databases/answer-notes'
import { insteadInWords } from '@nexgile/shared/databases/missing'

/**
 * `more`: what the source said of it, or what has an answer in its place. `inWords` says in the language of the app what a program wrote of a source, a limit or a right (`pointInWords` of
 * packages/shared/src/databases/point-words.ts): only whoever reads another language than English needs the code of it.
 */
export function noAnswerWords({ why, message, source, instead }: DataNoAnswer, t: TFunction, language: string, inWords: (text: string) => string = (text) => text): { said: string; more: string | null } {
  const [first, ...others] = instead ? insteadInWords(instead, language, (key, values) => t(key, values)) : []
  // the program has it in numbers, and says it in the language of whoever reads
  if (instead?.missing) return { said: first!, more: others.join(' ') || null }
  if (first !== undefined && why === 'away') return { said: source !== undefined ? t('web.data.no.awayOf', { source }) : t('web.data.no.away'), more: first }
  // July 2025, of a table that begins in October 2026: the program says it, and that there are "no rows now" would be another thing
  if (why === 'no_rows' && isKnownNote(message)) return { said: noteInWords(message, language, (key, values) => t(key, values)), more: null }
  return { said: why === 'away' && source !== undefined ? t('web.data.no.awayOf', { source }) : t(`web.data.no.${why}`), more: why === 'limit' || why === 'closed' || why === 'changed' || why === 'stopped' || why === 'other' ? inWords(message) : null }
}
