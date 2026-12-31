/** SHW-2: what the page of the previews says, without drawing it. */
import type { TFunction } from 'i18next'
import { PREVIEW_REACHES, type OrgPreview, type PreviewReach, type PreviewRules } from '@nexgile/platform-client'
import { listFormat } from '../../format'
import { shortName } from '../../shell/display'

/** The chat's name; without one, that of the address. */
export const nameOfPreview = (one: Pick<OrgPreview, 'title' | 'name' | 'port'>, t: TFunction): string => one.title?.trim() || t('web.settings.previews.nameless', { port: one.port, name: one.name })

export const REACH_KEYS: Record<PreviewReach, string> = {
  nobody: 'web.settings.previews.reach.nobody',
  workspace: 'web.settings.previews.reach.workspace',
  people: 'web.settings.previews.reach.people',
  org: 'web.settings.previews.reach.org',
  public: 'web.settings.previews.reach.public',
}

/** In a personal space nobody else is there, so `people` and `org` are nobody new; one that was chosen stays to be seen. */
export const reachesFor = (isPersonal: boolean, chosen: PreviewReach): PreviewReach[] => PREVIEW_REACHES.filter((one) => !isPersonal || one === chosen || one === 'nobody' || one === 'workspace' || one === 'public')

const further = (a: PreviewReach, b: PreviewReach): boolean => PREVIEW_REACHES.indexOf(a) > PREVIEW_REACHES.indexOf(b)

/** What was shared as far as `before` allowed can end with `next`. */
export const isStricter = (before: PreviewRules, next: PreviewRules): boolean => further(before.owners, next.owners) || further(before.editors, next.editors) || next.days < before.days

export const isSameRules = (a: PreviewRules, b: PreviewRules): boolean => a.owners === b.owners && a.editors === b.editors && a.days === b.days

/** Somebody else saved `theirs` meanwhile: what was chosen here (`mine`, from `base`) stays, and what was not touched is theirs. */
export function rulesWithTheirs(base: PreviewRules, mine: PreviewRules, theirs: PreviewRules): PreviewRules {
  const pick = <K extends keyof PreviewRules>(key: K): PreviewRules[K] => (mine[key] === base[key] ? theirs[key] : mine[key])
  return { owners: pick('owners'), editors: pick('editors'), days: pick('days') }
}

const OPEN_TO_KEYS = { workspace: 'web.settings.previews.openTo.workspace', org: 'web.settings.previews.openTo.org', public: 'web.settings.previews.openTo.public' } as const

export function openToWords(one: Pick<OrgPreview, 'audience' | 'people'>, orgName: string, t: TFunction): string {
  if (one.audience === 'people') return t('web.settings.previews.openTo.people', { count: one.people.length })
  return t(OPEN_TO_KEYS[one.audience], { org: orgName })
}

/** "Olivia, Victor and 3 more", with how often the password let somebody in. */
export function visitorWords({ visitors, visitorCount, guestVisits }: Pick<OrgPreview, 'visitors' | 'visitorCount' | 'guestVisits'>, locale: string, t: TFunction): string {
  const names = visitors.map(({ displayName }) => shortName(displayName ?? t('web.settings.previews.unnamed'), 40))
  const rest = visitorCount - visitors.length
  const people = names.length === 0 ? null : listFormat(locale).format([...names, ...(rest > 0 ? [t('web.settings.previews.moreVisitors', { count: rest })] : [])])
  const guests = guestVisits > 0 ? t('web.settings.previews.guestVisits', { count: guestVisits }) : null
  return [people, guests].filter(Boolean).join(' · ') || t('web.settings.previews.nobodyYet')
}
