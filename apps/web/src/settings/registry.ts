/**
 * The organisation settings registry (WEB-07 step 1): the pages of `/o/:orgSlug/settings/:page`. Each issue that adds a
 * page registers it with one line in `pages/index.ts` (WEB-16 `network`, WEB-17 `ai`, WEB-18 `api-tokens`, `usage`,
 * `billing`, `audit`, `activity`, OPS-07 `data`, PLT-18 `sso`, SPC pages from order 200); the frame
 * (`OrgSettingsPage.tsx`) lists the pages the person may see, by group and in `order` within one.
 *
 * The web app keeps no copy of PLT-04's matrix: a page that declares an `action` is shown when PLT-04's `ROLE_ACTIONS`
 * (`@nexgile/platform-client`, kept equal to the server's policy by its own test) gives that action to the role, or something
 * that the member has on top of it does (`memberAllows`: an auditor sees `audit`, and an own role of the organisation opens the pages
 * of its rights, CTL-3); a page without one is for every member. The server still decides
 * every request, and a 403 shows `web.settings.notAllowed`.
 *
 * A personal space (ADR 0014) has one member, so it has no page about other people: a page whose `action` a personal
 * space refuses to everyone (`PERSONAL_SPACE_BLOCKED_ACTIONS`, for example `sso`), or that says `teamOnly`
 * (`members`), is not listed there.
 */
import type { ComponentType } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { memberAllows, personalSpaceAllows, type FlagKey, type MemberStanding, type StudioGapsGroup } from '@nexgile/platform-client'

/** The groups of the navigation, in its order, with the key of each name. */
export const SETTINGS_GROUPS = {
  organisation: 'web.settings.group.organisation',
  people: 'web.settings.group.people',
  agents: 'web.settings.group.agents',
  documents: 'web.settings.group.documents',
  security: 'web.settings.group.security',
  usage: 'web.settings.group.usage',
} as const
export type SettingsGroupId = keyof typeof SETTINGS_GROUPS
const GROUP_IDS = Object.keys(SETTINGS_GROUPS) as SettingsGroupId[]

export interface OrgSettingsPageDef {
  /** The `:page` segment, for example `members`: lowercase letters, digits and inner dashes. */
  id: string
  /** The i18n key of its title in the navigation and its heading. */
  titleKey: string
  /** The group of the navigation it stands in; default: the first one. */
  group?: SettingsGroupId
  /** Its place in the group; default: `KNOWN_PAGE_ORDER` for the ids there, else 1000. */
  order?: number
  /** The action needed to see the page (`memberAllows`, so by whichever role or right); none: every member. */
  action?: string
  /** A page about the other people of an organisation: not shown in a personal space, which has none. */
  teamOnly?: boolean
  /** A page about agents: not in the navigation of an organisation that uses no AI, and its address says why. */
  aboutAgents?: boolean
  /** A page of Studio: not in the navigation where Studio is off (`studio.enabled`), and its address says that it is off. */
  ofStudio?: boolean
  /** With `ofStudio`: it came with this group of new parts, and shows only where its switch `studio.gaps.<group>` is on. */
  gap?: StudioGapsGroup
  /** A page of a feature that is off by default: not in the navigation while it is off for the person, and its address says so (`FlagGate`). */
  flag?: FlagKey
  /** With `flag`: the flags of other parts that the page belongs to as well. It is there as soon as one of all of them is on. */
  flagOr?: readonly FlagKey[]
  /** With `flag`: an installation for one organisation has it in any case, for the parts that only such an installation has (CTL-10). */
  ofOwnInstallation?: boolean
  /** The page says itself what it shows while its switches are off: a part of it that is in use goes on without them. */
  ownGate?: boolean
  /** The page in the navigation that it belongs to, and is opened from: it does not stand there itself, and that one is marked while it is open. */
  under?: string
  load: () => Promise<{ default: ComponentType }>
}

/** The order of the pages the plan names (WEB-07 step 1); SPC pages register from 200. */
export const KNOWN_PAGE_ORDER: Readonly<Record<string, number>> = {
  general: 10,
  data: 15,
  members: 20,
  workspaces: 30,
  environments: 33,
  machines: 36,
  git: 40,
  secrets: 45,
  ai: 50,
  network: 60,
  'api-tokens': 70,
  usage: 80,
  billing: 90,
  audit: 100,
  activity: 110,
}

export const DEFAULT_PAGE_ORDER = 1000

const PAGE_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

/** The group a page stands in. */
export const pageGroup = (def: Pick<OrgSettingsPageDef, 'group'>): SettingsGroupId => def.group ?? 'organisation'

/** The page's place in its group. */
export function pageOrder(def: Pick<OrgSettingsPageDef, 'id' | 'order'>): number {
  return def.order ?? KNOWN_PAGE_ORDER[def.id] ?? DEFAULT_PAGE_ORDER
}

/** Whether `who` may see the page: by its action when it has one; in a personal space, only pages that fit one. */
export function pageAllowed(def: Pick<OrgSettingsPageDef, 'action' | 'teamOnly'>, who: MemberStanding, personal = false): boolean {
  if (personal && (def.teamOnly || (def.action !== undefined && !personalSpaceAllows(def.action)))) return false
  return def.action === undefined || memberAllows(who, def.action)
}

/**
 * The pages made of parts of Specs or Studio, which are in English until their turn (EVR-5): all of such a page is in English, whatever language the person reads. They are
 * named here and not with each page, because the language of the first page is chosen before `pages/index.ts` is loaded.
 */
export const ENGLISH_PAGES: ReadonlySet<string> = new Set(['automations', 'connections', 'knowledge', 'mail-designs', 'new-parts', 'unread-files'])

/** What a page says to somebody whose role may not see it: who can open it, so that nobody asks an admin for an owner's page. */
export function notAllowedKey(def: Pick<OrgSettingsPageDef, 'action'>): string {
  return pageAllowed(def, { role: 'admin' }) ? 'web.settings.notAllowed' : 'web.settings.notAllowedOwner'
}

export class OrgSettingsRegistry {
  private readonly pages = new Map<string, OrgSettingsPageDef>()

  /** Adds a page. A second page with the same id is a mistake in `pages/index.ts` and throws. */
  register(def: OrgSettingsPageDef): void {
    if (!PAGE_ID.test(def.id)) throw new Error(`settings page id "${def.id}" must be 1 to 40 lowercase letters, digits and inner dashes`)
    if (this.pages.has(def.id)) throw new Error(`settings page "${def.id}" is registered twice`)
    this.pages.set(def.id, def)
  }

  /** The page with this id, whoever asks, or undefined. */
  page(id: string): OrgSettingsPageDef | undefined {
    return this.pages.get(id)
  }

  /** Every registered page, in navigation order: by group, then by `order` (then by id, so equal orders never swap). */
  all(): OrgSettingsPageDef[] {
    return [...this.pages.values()].sort((a, b) => GROUP_IDS.indexOf(pageGroup(a)) - GROUP_IDS.indexOf(pageGroup(b)) || pageOrder(a) - pageOrder(b) || a.id.localeCompare(b.id, shownLocale()))
  }

  /** The pages `who` may see, in navigation order (`personal`: in a personal space). */
  allowedPages(who: MemberStanding, personal = false): OrgSettingsPageDef[] {
    return this.all().filter(def => pageAllowed(def, who, personal))
  }
}

/** The pages in their groups, without the groups that have none. */
export function settingsGroups(pages: readonly OrgSettingsPageDef[]): Array<{ id: SettingsGroupId; titleKey: string; pages: OrgSettingsPageDef[] }> {
  return GROUP_IDS.map(id => ({ id, titleKey: SETTINGS_GROUPS[id], pages: pages.filter(def => pageGroup(def) === id) })).filter(group => group.pages.length > 0)
}

/** The web app's registry: `pages/index.ts` fills it. */
export const orgSettingsRegistry = new OrgSettingsRegistry()

export function registerOrgSettingsPage(def: OrgSettingsPageDef): void {
  orgSettingsRegistry.register(def)
}

export function allowedPages(who: MemberStanding, personal = false): OrgSettingsPageDef[] {
  return orgSettingsRegistry.allowedPages(who, personal)
}

/**
 * Settings pages other issues build that the plan already links to (a quota message links to `usage`): until their
 * issue registers them, their address shows WEB-01's placeholder naming that issue, not the not-found page.
 */
export const PENDING_PAGES: Readonly<Record<string, string>> = {}

/** The settings page's address. */
export function settingsPath(orgSlug: string, page: string, hash = ''): string {
  return `/o/${encodeURIComponent(orgSlug)}/settings/${encodeURIComponent(page)}${hash}`
}
