/**
 * Where the links of a frozen document lead (SCP-4: "links inside it stay inside the frozen version"). Pure.
 *
 * - A link to another document (`../checkout/design.md#timeouts`, or its address in the web app) leads to that document
 *   as the release holds it, found by the path, name or spec it had then.
 * - A link to a work item (`…/items/NEX-41`) or a test case leads to the state the release recorded.
 * - A link to something of this organisation the release does not hold (a knowledge file, a document made later, another
 *   project) or to a file of the code is not followed: the page says what it is and offers it as it is now, where there is
 *   such a page.
 * - A link to another site opens there, as in the live document.
 */
import { parseItemMention, headingOfHref } from '@nexgile/spec-editor/mentions'
import { isSafeHref } from '@nexgile/spec-editor/links'
import type { ReleaseDocument } from '@nexgile/platform-client'
import { matchSpecsRoute, releaseDocumentPath, releasePath } from '../paths'

export type FrozenLink =
  /** A document of the release (or a heading of the one that is open). */
  | { kind: 'held'; href: string }
  /** A recorded state of the release. */
  | { kind: 'state'; href: string }
  /** Another site. */
  | { kind: 'outside'; href: string }
  /** Not in the release; `now` is the page that shows it as it is now, `path` the file it names. */
  | { kind: 'elsewhere'; now: string | null; path: string | null }

export interface FrozenPlace {
  orgSlug: string
  projectKey: string
  releaseId: string
  /** The document that is read. */
  document: Pick<ReleaseDocument, 'documentId' | 'path'>
  /** The release's documents, by their path. */
  byPath: ReadonlyMap<string, ReleaseDocument>
  documents: readonly ReleaseDocument[]
  /** The app's own origin. */
  origin: string
}

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The path a relative link names from the file `from`; null when it climbs above the repository's root. */
export function linkedPath(href: string, from: string): string | null {
  const path = decoded(href.replace(/[?#].*$/s, ''))
  const out = path.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') out.push(part)
    else if (out.pop() === undefined) return null
  }
  return out.join('/')
}

export function frozenLink(raw: string, place: FrozenPlace): FrozenLink | null {
  const href = raw.trim()
  if (href === '' || !isSafeHref(href)) return null
  const { orgSlug, projectKey, releaseId, document } = place
  const held = (d: Pick<ReleaseDocument, 'documentId'>, heading: string | null): FrozenLink => ({ kind: 'held', href: releaseDocumentPath(orgSlug, projectKey, releaseId, d.documentId, heading) })
  if (href.startsWith('#')) return held(document, headingOfHref(href))
  if (!SCHEME.test(href)) {
    // the app's own address written without its origin
    if (/^\/o\/[^/]+(\/|$)/.test(href)) return frozenLink(`${place.origin}${href}`, place)
    const path = linkedPath(href, document.path)
    if (path === null) return { kind: 'elsewhere', now: null, path: null }
    const target = place.byPath.get(path)
    return target ? held(target, headingOfHref(href)) : { kind: 'elsewhere', now: null, path }
  }
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { kind: 'outside', href }
  const own = url.origin === place.origin
  const now = `${url.pathname}${url.search}${url.hash}`
  const app = /^\/o\/([^/]+)\/specs\/(.*)$/.exec(url.pathname)
  // an address of this project on another deployment is read as one here, as mentions are (`parseItemMention`)
  if (app && decoded(app[1]!) === orgSlug) {
    const route = matchSpecsRoute(app[2]!.replace(/\/+$/, '').split('/').map(decoded).join('/'))
    if ('key' in route && route.key === projectKey) {
      const heading = headingOfHref(url.hash)
      const find = (is: (d: ReleaseDocument) => boolean) => {
        const target = place.documents.find(is)
        return target ? held(target, heading) : null
      }
      const mention = parseItemMention(href)
      if (mention?.kind === 'work_item') return { kind: 'state', href: releasePath(orgSlug, projectKey, releaseId, 'items', mention.ref) }
      if (route.page === 'testCase') return { kind: 'state', href: releasePath(orgSlug, projectKey, releaseId, 'tests', `TC-${route.number}`) }
      const inside =
        route.page === 'spec'
          ? find((d) => d.spec?.slug === route.specSlug && (route.documentKind === null || d.kind === route.documentKind))
          : route.page === 'projectDoc'
            ? find((d) => d.spec === null && (d.kind === 'product' || d.kind === 'steering') && d.name === route.name)
            : route.page === 'designDoc'
              ? find((d) => d.kind === 'system_design' && d.name === route.name)
              : route.page === 'contract'
                ? find((d) => d.documentId === route.documentId)
                : route.page === 'feature'
                  ? find((d) => d.kind === 'feature' && d.name === route.name)
                  : route.page === 'skill'
                    ? find((d) => d.kind === 'skill' && d.name === route.name)
                    : null
      if (inside) return inside
      return { kind: 'elsewhere', now, path: null }
    }
  }
  return own ? { kind: 'elsewhere', now, path: null } : { kind: 'outside', href }
}
