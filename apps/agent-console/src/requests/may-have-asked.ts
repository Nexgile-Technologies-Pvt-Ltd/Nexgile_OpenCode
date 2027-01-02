/** Sentences in letters with which somebody may have asked about their own data (#2215, docs/agents/requests-of-people.md). */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { areaPath } from '../state/address.ts'

export type Ask = Answer<'person_asks.list'>['asks'][number]

/** What they may want. A request of no law is noted as the one that comes next to it, and has its own name until then. */
export const askName = (t: Texts['t'], { asks, what }: Pick<Ask, 'asks' | 'what'>): string => (asks === 'no_ads' ? t('requests.may.no_ads') : t(`requests.what.${what}`))

/** The form for a request, filled in with what stands in the letter. */
export const pathToNewFrom = (area: string, ask: string): string => `${areaPath(area, 'requests', 'new')}?${new URLSearchParams({ ask }).toString()}`
export const askIn = (address: URLSearchParams): string | null => (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(address.get('ask') ?? '') ? address.get('ask') : null)
