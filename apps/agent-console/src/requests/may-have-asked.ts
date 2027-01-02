/**
 * Sentences in letters with which somebody may have asked about their own data (#2215, docs/agents/requests-of-people.md), or that say that somebody has died
 * (docs/agents/somebody-has-died.md).
 */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type Ask = Answer<'person_asks.list'>['asks'][number]

/** What they may want. A request of no law is noted as the one that comes next to it, and has its own name until then. Of a death: whose letter says it. */
export const askName = (t: Texts['t'], { asks, what, name }: Pick<Ask, 'asks' | 'what' | 'name'>): string =>
  what === null ? (name === null ? t('requests.died.letter') : t('requests.died.letter.of', { name: visible(name) })) : asks === 'no_ads' ? t('requests.may.no_ads') : t(`requests.what.${what}`)
