/**
 * What a press on a link in a document's text opens (#1728).
 *
 * A link is written as it works in the repository: `../../src/a.ts` or `design-api.md#rules`, relative to the document's own
 * file. On the page of the document that address means nothing (the browser finds a page of this site that does not exist),
 * so the link's row of the links route says where it leads: the code on its host, the document's own page here. What
 * leads nowhere says why, in the place of an empty page.
 *
 * - Read only (a Viewer, Viewing, an earlier version, a variant): a press opens it, a reference to code too; another document in this tab, or in a new one
 *   with Ctrl, Cmd or Shift and with the middle button; code and other sites in a new tab.
 * - While it is edited a press puts the caret into the words, as everywhere in the text; with Ctrl (Cmd on a Mac) it
 *   opens the link in a new tab, an address of another site too.
 */
import { Plugin } from '@tiptap/pm/state'
import type { DocumentLink } from '@nexgile/platform-client'
import { isSafeHref } from '@nexgile/spec-editor/links'
import { guestSlugOfPath } from '../../guest/paths'
import { navigateShell } from '../../shell/router'
import { linkStatusKey } from './LinkStatusDecorations'
import { CODE_OF_TODAY, notConnected, releaseGone, type LinkCode } from './links-model'

/** Where a link leads: as the browser reads its address, a page of the app, an address of another site, or nowhere, with the sentence that says why. */
export type LinkLead = { to: 'address' } | { to: 'page'; path: string } | { to: 'site'; url: string } | { to: 'nowhere'; key: string }

/** What is known of the document's links. */
export interface LinkPlaces {
  linkOf(href: string): DocumentLink | undefined
  /** The page of another document; null when the address of this page does not say the project. */
  pathOf(document: NonNullable<DocumentLink['document']>): string | null
  /** Which code the links were checked against (RPO-10). */
  code?: LinkCode
  /** The sentence for a link that the list does not have: one just written, or one of an earlier text. */
  unknown: string
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i
/** A page of this app, or a file of it: written with its whole path. */
const APP_PATH = /^\/(?:o|api)\//

const fragmentOf = (href: string): string => (href.includes('#') ? href.slice(href.indexOf('#')) : '')

export function leadOf(href: string, places: LinkPlaces): LinkLead {
  const written = href.trim()
  // `#rules` is a heading of this page, `#[[file:…]]` is a reference to code
  if (written === '' || (written.startsWith('#') && !written.startsWith('#[[')) || SCHEME.test(written)) return { to: 'address' }
  // a guest's own page: `editor/guest-links.ts` writes it in the place of a link to a document of theirs
  if (guestSlugOfPath(written.split(/[?#]/)[0]!) !== null) return { to: 'page', path: written }
  const link = places.linkOf(href)
  if (APP_PATH.test(written) && link?.status !== 'ok') return { to: 'address' }
  if (!link) return { to: 'nowhere', key: places.unknown }
  if (link.kind === 'external') return { to: 'address' }
  // SGN-7: which document it is stays unsaid
  if (link.closed) return { to: 'nowhere', key: 'specs.editor.link.closed' }
  if (link.kind === 'document') {
    const path = link.document ? places.pathOf(link.document) : null
    return path ? { to: 'page', path: `${path}${fragmentOf(written)}` } : { to: 'nowhere', key: 'specs.editor.link.missing' }
  }
  if (notConnected(link)) return { to: 'nowhere', key: 'specs.editor.link.notConnected' }
  if (link.status === 'outside_repo') return { to: 'nowhere', key: 'specs.editor.link.outside' }
  if (releaseGone(link, places.code ?? CODE_OF_TODAY)) return { to: 'nowhere', key: 'specs.editor.link.releaseNotFound' }
  if (link.url) return { to: 'site', url: link.url }
  return { to: 'nowhere', key: link.status === 'unchecked' ? 'specs.editor.link.unchecked' : 'specs.editor.link.missing' }
}

export interface LinkPress {
  places: LinkPlaces
  /** The words can be changed here: only a press with Ctrl or Cmd opens a link. */
  editable: boolean
  /** Says a sentence (an i18n key) to the person. */
  say(key: string): void
  /** For the tests. */
  open?: (address: string) => void
  navigate?: (path: string) => void
}

const openInNewTab = (address: string) => void window.open(address, '_blank', 'noopener,noreferrer')

/** The link that was pressed, by its address as written; null for a press elsewhere and on what stands beside a link (chips and marks open themselves). */
function pressedLink(target: EventTarget | null): string | null {
  const el = target as Partial<Element> | null
  const a = typeof el?.closest === 'function' ? el.closest('a[href], [data-code-ref]') : null
  if (!a || a.closest('[contenteditable="false"]:not(.ProseMirror)')) return null
  // a reference to code is its own address in the list of links (`CodeReferenceNames.ts`)
  const reference = a.getAttribute('data-code-ref')
  if (reference !== null) return reference
  const href = a.getAttribute('href') ?? ''
  return isSafeHref(href) ? href : null
}

/** Opens the pressed link; false when the press is not on a link, or the browser opens it as it is. */
export function pressLink(event: Pick<MouseEvent, 'target' | 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'preventDefault'>, press: LinkPress): boolean {
  const middle = event.button === 1
  if (event.button !== 0 && !middle) return false
  const asked = event.ctrlKey || event.metaKey
  if (press.editable && (middle || !asked)) return false
  const href = pressedLink(event.target)
  if (href === null) return false
  const lead = leadOf(href, press.places)
  // read only, the browser follows the address by itself
  if (lead.to === 'address' && !press.editable) return false
  event.preventDefault()
  const open = press.open ?? openInNewTab
  if (lead.to === 'nowhere') press.say(lead.key)
  else if (lead.to === 'site') open(lead.url)
  else if (lead.to === 'address') open(href)
  else if (asked || middle || event.shiftKey) open(lead.path)
  else (press.navigate ?? navigateShell)(lead.path)
  return true
}

/** In the document's own editor: the links are those of `linkStatusPlugin`, which the page gives it. */
export function linkOpeningPlugin(say: (key: string) => void): Plugin {
  const press = (view: { editable: boolean; state: Parameters<typeof linkStatusKey.getState>[0] }, event: MouseEvent): boolean => {
    const known = linkStatusKey.getState(view.state)
    return pressLink(event, {
      places: { linkOf: href => known?.links.get(href), pathOf: d => known?.pathOf(d) ?? null, ...(known ? { code: known.code } : {}), unknown: 'specs.editor.link.unread' },
      editable: view.editable,
      say,
    })
  }
  // ProseMirror selects the whole paragraph with Ctrl (Cmd) and a press: not on a link that opens
  const keepCaret = (view: { editable: boolean }, event: MouseEvent): boolean => {
    if (!view.editable || event.button !== 0 || !(event.ctrlKey || event.metaKey) || pressedLink(event.target) === null) return false
    event.preventDefault()
    return true
  }
  return new Plugin({ props: { handleDOMEvents: { mousedown: keepCaret, click: press, auxclick: press } } })
}
