/**
 * The parts of an organisation that the header leads to: its first page, and the products Cowork, Specs (ACC-1),
 * Studio (STU-1) and the company map (GRF-1).
 *
 * - `productAreaOf(path)`: `home` for `/o/<slug>/home`, `agents` for `/o/<slug>/agents` and everything under it (a workspace
 *   and its creation tab included), `specs` for `/o/<slug>/specs/…`, `studio` for `/o/<slug>/studio/…`, `map` for `/o/<slug>/map/…`; null for any other
 *   page (settings, the account, sign-in).
 * - `rootPathFor(session)`: where `/` sends a signed-in person: the first page of their organisation (`homePathFor`).
 *   Someone who belongs to no organisation and is a guest of one (SGN-2.2) goes to what it shared with them instead of
 *   `/welcome`.
 */
import { guestOrgs, type GuestOrgsStore } from '../guest/orgs'
import { guestHomePath, guestSlugOfPath } from '../guest/paths'
import { homePathFor, type ShellSession } from './session'

export const PRODUCT_AREAS = ['home', 'agents', 'specs', 'studio', 'map'] as const
export type ProductArea = (typeof PRODUCT_AREAS)[number]

const isArea = (value: string | null | undefined): value is ProductArea => PRODUCT_AREAS.some(area => area === value)

const AREA_PATH = /^\/o\/[^/]+\/([^/]+)(?:\/|$)/

/** The part of the organisation the page at `path` belongs to, or null when it belongs to none of them. */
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

/** Where `/` sends a signed-in person. */
export async function rootPathFor(session: ShellSession, guests: Pick<GuestOrgsStore, 'load'> = guestOrgs): Promise<string> {
  if (session.memberships.length === 0) {
    // an answer that does not come is no reason to stay on `/`: `/welcome` lists them too
    const first = (await guests.load()).items[0]
    if (first) return guestHomePath(first.slug)
  }
  return homePathFor(session)
}
