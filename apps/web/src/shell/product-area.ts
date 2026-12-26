/**
 * The products of an organisation, Cowork, Specs (ACC-1) and Studio (STU-1): which one a page belongs to, the last one
 * a person used in each organisation, and where `/` sends them because of it.
 *
 * - `productAreaOf(path)`: `agents` for `/o/<slug>/agents` and everything under it (a workspace and its creation tab
 *   included), `specs` for `/o/<slug>/specs/…`, `studio` for `/o/<slug>/studio/…`; null for any other page (settings, the
 *   account, sign-in).
 * - The last product is kept per person and organisation in this browser's `localStorage`
 *   (`nexgile.lastArea.<userId>.<orgId>`: `agents`, `specs` or `studio`, no other data). Two people who share a browser each keep
 *   their own. Storage that is missing or refuses only loses the convenience: `/` then opens Cowork.
 * - `rootPathFor(session)`: `/` opens the home organisation's Specs or Studio home when the person last used it there and
 *   its flag (`AREA_FLAGS`) is on for that organisation, else Cowork (`homePathFor`). With one of them stored
 *   and the organisation's flags not read yet, it reads them first (one `GET /api/v1/orgs/:orgId/flags`); a read that fails
 *   counts as on, as every flag of the web app does (`flags.ts`), and Studio, which is off by default, is off as well
 *   when the answer does not name it. Someone who belongs to no organisation and is a
 *   guest of one (SGN-2.2) goes to what it shared with them instead of `/welcome`.
 * - `orgHomePathFor(userId, org)`: the same choice for one organisation, for its short address `/o/<slug>`.
 */
import { guestOrgs, type GuestOrgsStore } from '../guest/orgs'
import { guestHomePath, guestSlugOfPath } from '../guest/paths'
import type { FlagKey } from '@nexgile/platform-client'
import { flagsStore, type FlagsStore } from './flags'
import { homeOrgFor, homePathFor, type ShellSession } from './session'

export const PRODUCT_AREAS = ['agents', 'specs', 'studio'] as const
export type ProductArea = (typeof PRODUCT_AREAS)[number]
/** The products that a flag can turn off; Agents is always there. */
export type FlaggedArea = Exclude<ProductArea, 'agents'>

const AREA_FLAGS: Readonly<Record<FlaggedArea, FlagKey>> = { specs: 'specs.enabled', studio: 'studio.enabled' }

const isArea = (value: string | null | undefined): value is ProductArea => PRODUCT_AREAS.some(area => area === value)

const AREA_PATH = /^\/o\/[^/]+\/([^/]+)(?:\/|$)/

/** The product the page at `path` belongs to, or null when it belongs to none. */
export function productAreaOf(path: string): ProductArea | null {
  const area = AREA_PATH.exec(path)?.[1]
  return isArea(area) ? area : null
}

/** The organisation slug of an organisation page (`/o/<slug>/…`), decoded; null elsewhere or when it does not decode. */
export function orgSlugOfPath(path: string): string | null {
  const raw = /^\/o\/([^/]+)(?:\/|$)/.exec(path)?.[1]
  if (!raw) return null
  try {
    return decodeURIComponent(raw) || null
  } catch {
    return null
  }
}

/** The organisation a person may be a guest of on this page: a guest's page, or a page of an organisation they are no member of (a project they have a role on, SGN-10). */
export function guestSlugHere(path: string, memberships: readonly { slug: string }[]): string | null {
  const shared = guestSlugOfPath(path)
  if (shared !== null) return shared
  const page = orgSlugOfPath(path)
  return page !== null && !memberships.some(m => m.slug === page) ? page : null
}

const STORAGE_PREFIX = 'nexgile.lastArea.'

export function lastAreaKey(userId: string, orgId: string): string {
  return `${STORAGE_PREFIX}${userId}.${orgId}`
}

type AreaStorage = Pick<Storage, 'getItem' | 'setItem'>

function safeStorage(): AreaStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The product the person last used in the organisation, in this browser; null when none is known. */
export function lastAreaOf(userId: string, orgId: string, storage: AreaStorage | null = safeStorage()): ProductArea | null {
  try {
    const value = storage?.getItem(lastAreaKey(userId, orgId)) ?? null
    return isArea(value) ? value : null
  } catch {
    return null
  }
}

/** Keeps the product the person is using in the organisation (only when it changed: no write per page). */
export function rememberArea(userId: string, orgId: string, area: ProductArea, storage: AreaStorage | null = safeStorage()): void {
  try {
    if (!storage || storage.getItem(lastAreaKey(userId, orgId)) === area) return
    storage.setItem(lastAreaKey(userId, orgId), area)
  } catch {
    // A full or blocked storage only loses the convenience
  }
}

type AreaFlags = Pick<FlagsStore, 'hasAnswer' | 'load' | 'isOn' | 'isSetOn'>

/**
 * Whether the organisation has the product. Specs is on unless the platform said it is off; Studio is off by default, so
 * an answer must say that it is on. Without any answer (the read failed) both count as on, and the page itself says
 * what is wrong.
 */
function areaIsOn(flags: AreaFlags, orgId: string, area: FlaggedArea): boolean {
  const flag = AREA_FLAGS[area]
  return area === 'studio' && flags.hasAnswer(orgId) ? flags.isSetOn(orgId, flag) : flags.isOn(orgId, flag)
}

export interface RootPathDeps {
  lastArea?: (userId: string, orgId: string) => ProductArea | null
  flags?: AreaFlags
  guests?: Pick<GuestOrgsStore, 'load'>
}

/** Where `/o/<slug>` sends a member: the product they last used in that organisation, else Cowork. */
export async function orgHomePathFor(userId: string, org: { orgId: string; slug: string }, deps: RootPathDeps = {}): Promise<string> {
  const flags = deps.flags ?? flagsStore
  let area = (deps.lastArea ?? lastAreaOf)(userId, org.orgId) ?? 'agents'
  if (area !== 'agents') {
    if (!flags.hasAnswer(org.orgId)) await flags.load(org.orgId)
    if (!areaIsOn(flags, org.orgId, area)) area = 'agents'
  }
  return `/o/${encodeURIComponent(org.slug)}/${area === 'agents' ? 'agents/open' : area}`
}

/** Where `/` sends a signed-in person: `homePathFor`, with the last product used in the home organisation. */
export async function rootPathFor(session: ShellSession, deps: RootPathDeps = {}): Promise<string> {
  if (session.memberships.length === 0) {
    // an answer that does not come is no reason to stay on `/`: `/welcome` lists them too
    const first = (await (deps.guests ?? guestOrgs).load()).items[0]
    if (first) return guestHomePath(first.slug)
  }
  const flags = deps.flags ?? flagsStore
  const org = homeOrgFor(session)
  const stored = org ? (deps.lastArea ?? lastAreaOf)(session.user.id, org.orgId) : null
  if (org && stored !== null && stored !== 'agents' && !flags.hasAnswer(org.orgId)) await flags.load(org.orgId)
  return homePathFor(session, { lastArea: () => stored, areaOn: (orgId, area) => areaIsOn(flags, orgId, area) })
}
