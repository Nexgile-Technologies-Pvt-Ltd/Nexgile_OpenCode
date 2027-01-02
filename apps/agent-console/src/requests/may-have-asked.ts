/**
 * Sentences in letters with which somebody may have asked about their own data (#2215, docs/agents/requests-of-people.md), or that say that somebody has died
 * (docs/agents/somebody-has-died.md), or that want an answer from a person (docs/agents/for-a-person.md).
 */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type Ask = Answer<'person_asks.list'>['asks'][number]

/** Each of these groups stands by itself on the page. */
export const ASK_GROUPS = ['died', 'person', 'may'] as const
export type AskGroup = (typeof ASK_GROUPS)[number]
export const groupOf = ({ asks }: Pick<Ask, 'asks'>): AskGroup => (asks === 'died' || asks === 'person' ? asks : 'may')

/** What they may want. A request of no law is noted as the one that comes next to it, and has its own name until then. Of the others: whose letter it is. */
export function askName(t: Texts['t'], { asks, what, name }: Pick<Ask, 'asks' | 'what' | 'name'>): string {
  const of = asks === 'person' ? 'person' : 'died'
  if (what === null) return name === null ? t(`requests.${of}.letter`) : t(`requests.${of}.letter.of`, { name: visible(name) })
  return asks === 'no_ads' ? t('requests.may.no_ads') : t(`requests.what.${what}`)
}
