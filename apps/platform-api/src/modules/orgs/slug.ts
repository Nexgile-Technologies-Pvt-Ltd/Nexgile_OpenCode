/**
 * Organisation slugs (PLT-04 step 5). Every slug in use is a row of `org_slugs`, whose primary key makes it unique
 * across organisations whatever row-level security shows. A rename keeps the old slug for the organisation for
 * `SLUG_RESERVATION_DAYS` (`released_at`); after that anyone may take it. As long as nobody did, links with it lead its
 * members and guests to the new one (`formerSlugs` of `/me`), for `SLUG_LEADS_ON_DAYS`: then the daily
 * `org_slugs.cleanup` job deletes it. A reserved word (`RESERVED_SLUGS`) is refused by the request schema.
 */
import { RESERVED_SLUGS } from '@nexgile/platform-client'

export const SLUG_RESERVATION_DAYS = 30
export const SLUG_RESERVATION_MS = SLUG_RESERVATION_DAYS * 86_400_000
export const SLUG_LEADS_ON_DAYS = 365
export const SLUG_LEADS_ON_MS = SLUG_LEADS_ON_DAYS * 86_400_000

export function isReservedSlug(slug: string): boolean {
  return (RESERVED_SLUGS as readonly string[]).includes(slug)
}

/** Reservations released before this time have expired. */
export function reservationCutoff(nowMs: number): Date {
  return new Date(nowMs - SLUG_RESERVATION_MS)
}

const PERSONAL_SLUG_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/**
 * The slug of a personal space (ADR 0014): `personal-` and 12 random characters of a to z and 2 to 7 (60 bits).
 * Nobody chooses it and it never changes; it only makes the space's pages addressable (`/o/<slug>/…`).
 */
export function personalSlug(random: (bytes: number) => Uint8Array = (bytes) => crypto.getRandomValues(new Uint8Array(bytes))): string {
  return `personal-${[...random(12)].map((b) => PERSONAL_SLUG_ALPHABET[b & 31]).join('')}`
}

/** Most characters of a slug (`Slug` of the request schemas). */
const SLUG_MAX = 40

/** What is offered for a slug that is taken, the nicest first: `rain-2` to `rain-9`, then one with four digits. */
export function slugsBeside(slug: string, random: () => number = Math.random): string[] {
  const ends = [2, 3, 4, 5, 6, 7, 8, 9, 1_000 + Math.floor(random() * 9_000)]
  return ends.map((end) => `${slug.slice(0, SLUG_MAX - `-${end}`.length).replace(/-+$/, '')}-${end}`)
}
