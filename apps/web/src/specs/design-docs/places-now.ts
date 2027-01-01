import { projectOfPath } from '../paths'
import { linkCodeOf } from './links-model'
import { backlinkPath } from './LinksPanel'
import type { LinkPlaces } from './link-opening'
import { linksView } from './links-store'

/** Where the links of a document lead now, for a text of it that is only read, such as an earlier version: by the list of the document itself. */
export function placesNow(documentId: string): LinkPlaces {
  const { list } = linksView(documentId)
  const at = projectOfPath(window.location.pathname)
  return {
    linkOf: (href) => list?.items.find((link) => link.href === href),
    pathOf: (document) => backlinkPath(at?.orgSlug ?? null, at?.key ?? null, document),
    ...(list ? { code: linkCodeOf(list) } : {}),
    unknown: list ? 'specs.editor.link.onlyHere' : 'specs.editor.link.unread',
  }
}
