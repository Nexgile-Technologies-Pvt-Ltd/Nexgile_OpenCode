/** SHW-3: what the page of the rules says, without drawing it. */
import { PUBLICATION_MAX_DAYS, PUBLICATION_REACHES, type PublicationReach, type PublicationRules } from '@nexgile/platform-client'

export const REACH_KEYS: Record<PublicationReach, string> = {
  nobody: 'web.settings.publishedPages.reach.nobody',
  people: 'web.settings.publishedPages.reach.people',
  org: 'web.settings.publishedPages.reach.org',
  link: 'web.settings.publishedPages.reach.link',
}

/** In a personal space nobody else can be named; one that was chosen stays to be seen. */
export const reachesFor = (isPersonal: boolean, chosen: PublicationReach): PublicationReach[] => PUBLICATION_REACHES.filter((one) => !isPersonal || one !== 'people' || one === chosen)

const DAYS = [1, 7, 14, 30, 60, 90, 180, PUBLICATION_MAX_DAYS]
export const daysFor = (chosen: number): number[] => [...new Set([...DAYS, chosen])].sort((a, b) => a - b)

/** Pages that are out can open to fewer people, end sooner or stop to ask a model with `next`. */
export const isStricter = (before: PublicationRules, next: PublicationRules): boolean =>
  PUBLICATION_REACHES.indexOf(next.reach) < PUBLICATION_REACHES.indexOf(before.reach) || next.days < before.days || (before.asksModel && !next.asksModel)

export const isSameRules = (a: PublicationRules, b: PublicationRules): boolean => a.reach === b.reach && a.days === b.days && a.asksModel === b.asksModel

/** Somebody else saved `theirs` meanwhile: what was chosen here (`mine`, from `base`) stays, and what was not touched is theirs. */
export function rulesWithTheirs(base: PublicationRules, mine: PublicationRules, theirs: PublicationRules): PublicationRules {
  const pick = <K extends keyof PublicationRules>(key: K): PublicationRules[K] => (mine[key] === base[key] ? theirs[key] : mine[key])
  return { reach: pick('reach'), days: pick('days'), asksModel: pick('asksModel') }
}
