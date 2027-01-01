/** Requests of people about their own data (GRD-2, docs/agents/requests-of-people.md), in the words of the page. */
import type { Answer } from '../api/client.ts'
import { inWords } from '../i18n/in-words.ts'
import type { Texts } from '../i18n/index.ts'
import { SET_NAMES } from '../rules/sets.ts'
import { visible } from '../ui/outside.ts'

export type OneRequest = Answer<'person_requests.get'>
export type ListedRequest = Answer<'person_requests.list'>['requests'][number]
export type Find = Answer<'person_requests.finds'>['finds'][number]
export type Kind = ListedRequest['what']
export type Law = ListedRequest['laws'][number]
export type Place = Find['place']
export type LookedPlace = NonNullable<OneRequest['places']>['looked'][number]
export type HandPlace = NonNullable<OneRequest['places']>['byHand'][number]

export const KINDS = ['know', 'copy', 'correct', 'delete', 'limit', 'no_sale', 'no_automation', 'explain'] as const satisfies readonly Kind[]
export const LAWS = ['gdpr', 'ccpa', 'pdpa-sg', 'privacy-au', 'hipaa'] as const satisfies readonly Law[]
export const CAME_BY = ['letter', 'email', 'phone', 'page', 'in_person', 'agent'] as const satisfies ReadonlyArray<ListedRequest['by']>
export const PROVEN_HOW = ['signed_in', 'known_contact', 'paper', 'in_person', 'agent_paper'] as const satisfies ReadonlyArray<NonNullable<ListedRequest['proof']>['how']>
export const ANSWERS = ['done', 'partly', 'refused'] as const satisfies ReadonlyArray<NonNullable<ListedRequest['answer']>>
export const WHYS = ['law_keeps', 'legal_case', 'not_proven', 'nothing_here', 'others_rights', 'too_much', 'other'] as const satisfies ReadonlyArray<NonNullable<ListedRequest['why']>>

/** What a person can say of something that was found. For the other kinds of requests they only say that it is of somebody else. */
const DECISIONS = { delete: ['delete', 'stays', 'not_them'], correct: ['right', 'stays', 'not_them'], know: ['not_them'], copy: ['not_them'], explain: ['not_them'], limit: [], no_sale: [], no_automation: [] } as const satisfies Record<Kind, readonly Find['state'][]>
/** What somebody decides about what was found, for this kind of request. Nothing for a kind that is newer than this page. */
export const decisionsOf = (what: Kind): readonly Decision[] => (Object.hasOwn(DECISIONS, what) ? DECISIONS[what] : [])
export type Decision = 'delete' | 'right' | 'stays' | 'not_them'

export const lawName = (t: Texts['t'], law: Law): string => inWords(t, SET_NAMES, law)
export const lawNames = (t: Texts['t'], laws: readonly Law[]): string => (laws.length === 0 ? t('requests.laws.none') : laws.map((law) => lawName(t, law)).join(', '))

/** `Rosa Beispiel`, or that nobody can read it any more. */
export const whoIn = (t: Texts['t'], { who }: Pick<ListedRequest, 'who'>): string => (who ? visible(who.name) : t('requests.who.gone'))

/** The name of a place where a person has to look. A connection has the name that the area gave it. */
export function handName(t: Texts['t'], place: string): string {
  const [kind, name] = [place.slice(0, place.indexOf(':')), place.slice(place.indexOf(':') + 1)]
  if (kind === 'connection') return t('requests.hand.connection', { name: visible(name) })
  return place === 'studio' ? t('requests.hand.studio') : place === 'copies' ? t('requests.hand.copies') : visible(place)
}

/** One text on each line, as somebody writes them into the field. */
export const linesOf = (text: string): string[] => [...new Set(text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== ''))]

/** Whether the program still works on it, so that the page asks more often. */
export const isAtWork = ({ work, state }: Pick<ListedRequest, 'work' | 'state'>): boolean => work !== null && state !== 'over'

/** The package and the agent or workflow of a find. Both are empty for what a program or a person has written into the memory: no agent stands behind it. */
export const madeIn = (what: { package: string | null; of: string | null }): string[] => [what.package, what.of].filter((name): name is string => name !== null && name !== '')
