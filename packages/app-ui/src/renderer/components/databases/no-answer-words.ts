/** Why a source gave no answer (WIS-4), in the web app and in the chats of the desktop app (USE-2). */
import type { TFunction } from 'i18next'
import type { DataNoAnswer } from '@nexgile/shared/cloud/company-map'

/** `more`: what the source said of it. */
export function noAnswerWords({ why, message, source }: DataNoAnswer, t: TFunction): { said: string; more: string | null } {
  return { said: why === 'away' && source !== undefined ? t('web.data.no.awayOf', { source }) : t(`web.data.no.${why}`), more: why === 'limit' || why === 'closed' || why === 'changed' || why === 'stopped' || why === 'other' ? message : null }
}
