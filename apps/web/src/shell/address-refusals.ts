/**
 * CTL-4 (docs/cloud/allowed-addresses.md): the organisations whose pages the platform refused from the address where this browser is. A 403
 * `address_refused` of any request of such a page comes here (`session.ts`), and the page that says so takes its place (`AddressGate.tsx`),
 * also in the middle of the work, when a phone goes from the office's network to its own.
 *
 * It is remembered for as long as the page is there. The next page of the organisation asks the platform again.
 */
import type { AddressRefusedDetails } from '@nexgile/platform-client'

export type Refusal = AddressRefusedDetails

/** The organisation of a page by its address: its own pages, those of a guest and the questions of a colleague. */
export const slugOfPage = (path: string): string | null => {
  const slug = /^\/(?:o|shared|answer)\/([^/?#]+)/.exec(path)?.[1]
  if (slug === undefined) return null
  try {
    return decodeURIComponent(slug)
  } catch {
    return null
  }
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** What the platform said, whatever it left out. */
export function refusalOf(details: unknown): Refusal {
  const said = (details && typeof details === 'object' ? details : {}) as Record<string, unknown>
  return { organisation: textOf(said.organisation) ?? '', address: textOf(said.address), ask: textOf(said.ask) ?? '', wayBack: said.wayBack === true }
}

/** Why each organisation's pages are not shown, by the name in their address. */
export class PageRefusals<T> {
  private bySlug: ReadonlyMap<string, T> = new Map()
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  readonly of = (slug: string | null): T | null => (slug === null ? null : this.bySlug.get(slug) ?? null)

  note(slug: string, refusal: T): void {
    // each request of a page is refused: only the first one draws it anew
    if (JSON.stringify(this.of(slug)) === JSON.stringify(refusal)) return
    this.set(new Map([...this.bySlug, [slug, refusal]]))
  }

  readonly forget = (slug: string): void => {
    if (this.bySlug.has(slug)) this.set(new Map([...this.bySlug].filter(([one]) => one !== slug)))
  }

  private set(next: ReadonlyMap<string, T>): void {
    this.bySlug = next
    for (const listener of [...this.listeners]) listener()
  }
}

export class AddressRefusals extends PageRefusals<Refusal> {}

/** The one of this tab. */
export const addressRefusals = new AddressRefusals()

/** Whether the page that is open says already that the organisation is not reached from here. */
export const isPageRefused = (path: string = typeof window === 'undefined' ? '' : window.location.pathname): boolean => addressRefusals.of(slugOfPage(path)) !== null

/**
 * A refusal belongs to the page that is open, unless the request names another organisation of the person: what a page asks of several of them
 * (the menu of organisations) says nothing about this one.
 */
export function pageOfRefusal(url: string, memberships: readonly { orgId: string; slug: string }[], path: string): string | null {
  const slug = slugOfPage(path)
  if (slug === null) return null
  const asked = /\/orgs\/([0-9a-f-]{36})(?:[/?]|$)/.exec(url)?.[1]
  const org = asked && memberships.find((one) => one.orgId === asked)
  return org && org.slug !== slug ? null : slug
}

export function noteRefusal(details: unknown, url: string, memberships: readonly { orgId: string; slug: string }[], path: string, refusals = addressRefusals): void {
  const slug = pageOfRefusal(url, memberships, path)
  if (slug !== null) refusals.note(slug, refusalOf(details))
}
