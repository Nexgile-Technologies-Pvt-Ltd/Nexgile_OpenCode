/**
 * The links of a text that is shown beside the live document, read only: an earlier version (SPC-06), a variant (SCP-10). They open as
 * those of the document do (`link-opening.ts`), by the document's links as they are now; a link that only this text has says so.
 */
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { Notice } from '../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { projectOfPath } from '../paths'
import { linkCodeOf } from './links-model'
import { linksView, loadLinks } from './links-store'
import { pressLink } from './link-opening'
import { backlinkPath } from './LinksPanel'

/** How long the sentence of a link that leads nowhere stays. */
const SAID_MS = 8000

export function ReadOnlyLinks({ orgId, documentId, client, children }: { orgId: string; documentId: string; client: Pick<PlatformClient, 'call'>; children: ReactNode }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const [said, setSaid] = useState<{ key: string } | null>(null)
  useEffect(() => {
    if (!said) return
    const timer = setTimeout(() => setSaid(null), SAID_MS)
    return () => clearTimeout(timer)
  }, [said])
  // the document's own editor has read them, but for a page opened at a version
  useEffect(() => {
    if (!linksView(documentId).list) void loadLinks(client, orgId, documentId)
  }, [client, documentId, orgId])

  function press(event: MouseEvent) {
    const { list } = linksView(documentId)
    pressLink(event.nativeEvent, {
      places: {
        linkOf: href => list?.items.find(l => l.href === href),
        pathOf: d => backlinkPath(org?.slug ?? null, projectOfPath(window.location.pathname)?.key ?? null, d),
        ...(list ? { code: linkCodeOf(list) } : {}),
        unknown: list ? 'specs.editor.link.onlyHere' : 'specs.editor.link.unread',
      },
      editable: false,
      say: key => setSaid({ key }),
    })
  }
  return (
    // the links inside take the focus and the keys; the area itself only listens
    <div className="spec-editor min-w-0" onClick={press} onAuxClick={press}>
      {children}
      {said && (
        <div className="sticky bottom-4 z-20 rounded-md bg-background" data-link-refused={said.key}>
          <Notice>{t(said.key)}</Notice>
        </div>
      )}
    </div>
  )
}
