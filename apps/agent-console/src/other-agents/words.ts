/** What the pages for agents of other platforms share: which skills may be used, what the other side is told, and what the card of an agent proposes (docs/agents/other-agents.md). */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { type Draft, draftOf, type Form, formOf } from '../http-services/form.ts'

export type Agents = Answer<'other_agents.list'>
export type Agent = Agents['agents'][number]
export type Looked = Answer<'other_agents.look'>
export type Card = NonNullable<Looked['card']>
export type Skill = Card['skills'][number]
type CardSignIn = Card['signIns'][number]

/** The one form that this route answers. */
export const formOfAgents = ({ form }: Agents): Form => formOf(form, 'a2a')!

/** What a skill does over there. A person says it, because the card does not. */
export type SkillWay = 'reads' | 'changes'
/** The skills that may be used. */
export type Skills = Readonly<Record<string, SkillWay>>

type Settings = NonNullable<Draft['more']>
export const skillsOf = (settings: Settings | undefined): Skills => (settings?.skills ?? {}) as Skills
export const hiddenOf = (settings: Settings | undefined): readonly string[] => (settings?.hide ?? []) as string[]

/** With another list of skills, or of what is hidden. An empty one is not there at all, as in a settings file. */
export function withMore(draft: Draft, name: 'skills' | 'hide', value: Skills | readonly string[]): Draft {
  const { [name]: _, ...rest } = draft.more ?? {}
  return { ...draft, more: Object.keys(value).length === 0 ? rest : { ...rest, [name]: value } }
}

/** `null`: the skill is not used. */
export function withSkill(skills: Skills, id: string, way: SkillWay | null): Skills {
  const rest = Object.entries(skills).filter(([one]) => one !== id)
  return Object.fromEntries(way === null ? rest : [...rest, [id, way]])
}

/** In place of these a sign goes out: whoever has the settings of the target picture hides these two. */
export const NAMES_AND_ADDRESSES = ['name', 'address'] as const
export type Told = 'same' | 'names' | 'chosen'
export const toldIn = (hidden: readonly string[]): Told =>
  hidden.length === 0 ? 'same' : hidden.length === NAMES_AND_ADDRESSES.length && NAMES_AND_ADDRESSES.every((one) => hidden.includes(one)) ? 'names' : 'chosen'

/** A second administrator has to agree to these, as the Runtime sees it: the other side is told more, or something counts as less than before. */
export function allowsMore(before: Draft, now: Draft): boolean {
  const isSigned = ({ values }: Draft): boolean => values.signed === 'yes'
  const [skills, hidden] = [skillsOf(now.more), hiddenOf(now.more)]
  return (
    (isSigned(before) && !isSigned(now)) ||
    hiddenOf(before.more).some((one) => !hidden.includes(one)) ||
    Object.entries(skillsOf(before.more)).some(([id, way]) => way === 'changes' && skills[id] === 'reads') ||
    (now.test && !before.test)
  )
}

/** What the settings call the way that a card names. Undefined: the Runtime does not have it. */
function settingFor(one: CardSignIn): unknown {
  if (one.way === 'none' || one.way === 'bearer') return one.way
  if (one.way === 'certificate') return 'none'
  if (one.way === 'basic') return { basic: { user: '' } }
  if (one.way === 'header') return { header: one.header }
  if (one.way === 'program') return { oauth: { token_url: one.tokenUrl, client_id: '', ...(one.scopes.length > 0 && { scope: one.scopes.join(' ') }) } }
}

/** The form filled in with what the card says about signing in, the best way first. Null: the card names only ways that the Runtime does not have. */
export function asCardSays(form: Form, draft: Draft, { signIns }: Pick<Card, 'signIns'>): Draft | null {
  const [best] = signIns.filter((one) => settingFor(one) !== undefined)
  if (!best) return signIns.length === 0 ? draft : null
  const { way, values } = draftOf(form, { sign_in: settingFor(best), ...(best.way === 'certificate' && { client_certificate: true }) }, false)
  // what the card does not know, such as the number of the client, stays as somebody has typed it
  const known = Object.entries(values).filter(([, value]) => value !== '')
  return { ...draft, way, values: { ...draft.values, ...Object.fromEntries(known) } }
}

/** `Freight agent` becomes `freight-agent`, and without such letters the host of its address says whose it is. */
export function nameFor(card: Pick<Card, 'name'>, address: string, taken: readonly string[]): string {
  const slug = (text: string): string => text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 50).replace(/-+$/, '')
  const base = slug(card.name) || slug((URL.parse(address)?.hostname ?? '').split('.').filter((part) => part !== 'www').slice(0, -1).toReversed().join('-')) || 'agent'
  for (let number = 1; ; number++) {
    const name = number === 1 ? base : `${base}-${number}`
    if (!taken.includes(name)) return name
  }
}

export const sameAddress = (one: string, other: string): boolean => one.trim().replace(/\/+$/, '') === other.trim().replace(/\/+$/, '')

/** What was seen belongs to this address: to the one that somebody typed, or to the one at which the card was found. */
export const isOf = (seen: { typed: string; looked: Pick<Looked, 'address'> } | null, address: string): boolean => seen !== null && [seen.typed, seen.looked.address].some((one) => sameAddress(one, address))

/** An agent that cannot be asked at all. */
export const isOutOfReach = ({ speaks, needs }: Pick<Card, 'speaks' | 'needs'>): boolean => speaks === null || needs.length > 0

const PROBLEMS: Readonly<Record<string, TextKey>> = {
  no_card: 'a2a.problem.noCard',
  bad_card: 'a2a.problem.badCard',
  bad_answer: 'a2a.problem.badCard',
  bad_signature: 'a2a.problem.badSignature',
  not_signed: 'a2a.problem.notSigned',
  no_secret: 'a2a.problem.noSecret',
  bad_secret: 'a2a.problem.signIn',
  sign_in_needed: 'a2a.problem.signIn',
  sign_in_not_possible: 'a2a.problem.signIn',
  redirected: 'a2a.problem.redirected',
  no_server: 'a2a.problem.away',
  not_reachable: 'a2a.problem.away',
  connection_lost: 'a2a.problem.away',
  server_error: 'a2a.problem.away',
  system_away: 'a2a.problem.away',
  timeout: 'a2a.problem.away',
  not_trusted: 'a2a.problem.notTrusted',
}
/** What stands above the words of the Runtime, which speaks English. */
export const problemWords = (code: string): TextKey => (Object.hasOwn(PROBLEMS, code) ? PROBLEMS[code]! : 'a2a.problem.other')
/** About who signs in, and not about the agent itself. */
export const isAboutSignIn = (code: string): boolean => ['sign_in_needed', 'sign_in_not_possible', 'no_secret', 'bad_secret'].includes(code)
