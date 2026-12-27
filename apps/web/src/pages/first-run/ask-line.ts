/** How a request to be let in stands, in one sentence; the first page and the card of a personal space say the same. */
import type { TFunction } from 'i18next'
import type { CompanyAsk } from '@nexgile/platform-client'
import { formatDate } from '../../format'

export function askLine(ask: Exclude<CompanyAsk, { state: 'open' }>, t: TFunction): string {
  const date = formatDate(ask.at)
  return ask.state === 'waiting' ? t('web.firstRun.ask.waiting', { date }) : t('web.firstRun.ask.declined', { date, from: formatDate(ask.from) })
}
