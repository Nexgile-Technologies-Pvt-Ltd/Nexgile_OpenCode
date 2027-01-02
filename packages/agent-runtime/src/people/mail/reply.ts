/**
 * What becomes of an answer that somebody writes to an email of an area. It decides nothing here, whoever it comes from: anybody can write one in the name of
 * somebody else, and only the page knows who presses. So every email says where an answer goes, and that it does not count.
 */
import { AROUND, type MailLanguage } from '@nexgile/agent-spec/mails'
import type { AreaRow } from '../../store/index.ts'
import type { Mail } from './mailer.ts'

/** The address at which the company reads answers: `areas.<id>.replyTo` of the settings, or `mail.replyTo` for all areas. Null: nobody reads them. */
export const replyToOf = ({ settings }: Pick<AreaRow, 'settings'>): string | null => {
  const to = (settings as { replyTo?: unknown } | null)?.replyTo
  return typeof to === 'string' ? to : null
}

export const replyFor = (to: string | null, language: MailLanguage = 'en'): Mail['reply'] => (to === null ? { nobody: AROUND[language].nobody } : { to })

/** The last words of an email that asks nothing. */
export const lastWords = (to: string | null, language: MailLanguage = 'en'): string => `${AROUND[language].program} ${AROUND[language].reply(to, false)}`
