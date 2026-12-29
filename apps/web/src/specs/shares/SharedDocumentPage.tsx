/**
 * A document shared with the person, `/o/:orgSlug/specs/shared/:documentId` (EDT-7): its title, where it is from,
 * who shared it and as what, and the document in SPC-03's editor without its project: `shared` keeps to the panels
 * and actions that read only this document (Comments, Suggestions, History, Download), and `allowed` is what the
 * server says the person may do here (`specs.shares.mineGet`).
 *
 * A document that is not shared with the person (or no longer is, or whose spec was deleted) is WEB-01's not-found
 * page, as the server answers 404. When the server closes the open document because the share was taken back, the
 * page asks again and says so in place of the document. It also asks again every minute and on window focus, so a
 * share changed from Commenter to Viewer (the live connection stays open: it was read-only already) takes the comment
 * buttons away without a reload.
 *
 * KNW-5: the clickable designs and slides of the document stand above it, and open in its place (`?drawing=<id>`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SharedDocumentDetail } from '@nexgile/platform-client'
import { Notice } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { useSpecsTitle } from '../components/page-title'
import { KeyBadge, ROLE_KEYS, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { DrawingsOfSharedDocument, SharedDrawing, useDrawingOfAddress } from '../drawings/DrawingsOfDocument'
import { SpecDocumentEditor } from '../editor/SpecDocumentEditor'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { sharedDocumentPath, specsHomePath } from '../paths'
import { specsProblem } from '../specs-errors'
import { sharedFileName, showsSharedFile } from './model'
// every tab, button and bar of a document
import '../editor/document-parts'

/** `ended`: the share was taken back while the page was open; the heading keeps the document's title. */
/** How often an open shared document reads what the person may do again. */
const RECHECK_MS = 60_000

type Loaded = { status: 'loading' } | { status: 'ready'; value: SharedDocumentDetail } | { status: 'notFound' } | { status: 'ended'; title: string | null } | { status: 'error'; error: unknown }

export default function SharedDocumentPage({ documentId, client = platform }: { documentId: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { session } = useSession()
  const heading = usePageHeadingFocus()
  const [doc, setDoc] = useState<Loaded>({ status: 'loading' })
  const round = useRef(0)
  // what is shown, for the quiet reads (they only follow a document that was open)
  const shown = useRef<Loaded['status']>('loading')
  shown.current = doc.status

  const load = useCallback(
    async (again: boolean) => {
      const mine = ++round.current
      if (!again) setDoc({ status: 'loading' })
      try {
        const value = await client.call('specs.shares.mineGet', { params: { orgId: org.orgId, documentId } })
        if (mine === round.current) setDoc({ status: 'ready', value })
      } catch (error) {
        if (mine !== round.current) return
        const problem = specsProblem(error)
        // read again after the server closed the document: a 404 now means the share was taken back
        if (problem.gone) setDoc(before => (again ? { status: 'ended', title: before.status === 'ready' ? before.value.title : before.status === 'ended' ? before.title : null } : { status: 'notFound' }))
        // a quiet read that fails otherwise keeps what is shown
        else if (!again) setDoc({ status: 'error', error })
      }
    },
    [client, documentId, org.orgId],
  )

  useEffect(() => {
    void load(false)
    const again = () => {
      if (shown.current === 'ready' || shown.current === 'ended') void load(true)
    }
    const timer = setInterval(again, RECHECK_MS)
    window.addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', again)
    }
  }, [load])

  const ready = doc.status === 'ready' ? doc.value : null
  const title = ready ? ready.title : doc.status === 'ended' ? doc.title : null
  useSpecsTitle(title)
  const drawing = useDrawingOfAddress()
  const isNew = useNewScreens()
  if (doc.status === 'notFound') return <NotFoundPage />
  if (drawing !== null && ready) return <SharedDrawing client={client} orgId={org.orgId} orgSlug={org.slug} drawingId={drawing} path={sharedDocumentPath(org.slug, ready.documentId)} />
  const home = specsHomePath(org.slug)
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-8 font-sans text-foreground" data-shared-document={documentId}>
      <nav aria-label={t('specs.project.home.title')} className="text-label-sm">
        <ShellLink href={home} className="hover:text-accent" data-shared-back="">
          {t('specs.shares.withMe.title')}
        </ShellLink>
      </nav>
      <h1 ref={heading} tabIndex={-1} className="break-words text-title font-semibold outline-none">
        {title !== null ? <span {...nameProps(title, 200)} /> : doc.status === 'loading' ? t('specs.shares.page.loading') : t('specs.shares.withMe.title')}
      </h1>
      {doc.status === 'loading' && <SkeletonRows rows={8} label={t('specs.shares.page.loading')} />}
      {doc.status === 'error' && <SpecsProblemNotice problem={specsProblem(doc.error)} onRetry={() => void load(false)} />}
      {doc.status === 'ended' && (
        <div data-share-ended="">
          <Notice tone="info">{t('specs.shares.page.ended')}</Notice>
        </div>
      )}
      {ready && session && (
        <div className="flex flex-col gap-4">
          <dl className="flex flex-wrap items-center gap-x-6 gap-y-1 text-label-sm">
            <div className="flex items-center gap-1.5">
              <dt className="text-foreground/70">{t('specs.shares.page.project')}</dt>
              <dd className="flex items-center gap-1.5">
                <span {...nameProps(ready.projectName, 80)} />
                <KeyBadge projectKey={ready.projectKey} />
              </dd>
            </div>
            {ready.specTitle && (
              <div className="flex gap-1.5">
                <dt className="text-foreground/70">{t('specs.shares.page.spec')}</dt>
                <dd {...nameProps(ready.specTitle, 80)} />
              </div>
            )}
            {showsSharedFile(ready, isNew) && (
              <div className="flex gap-1.5" data-shared-file="">
                <dt className="text-foreground/70">{t('specs.productDocs.document.file')}</dt>
                <dd className="font-mono">{sharedFileName(ready)}</dd>
              </div>
            )}
          </dl>
          <div data-shared-notice={ready.role}>
            <Notice tone="info">
              {ready.sharedByName
                ? t('specs.shares.page.notice', { name: ready.sharedByName, role: t(ROLE_KEYS[ready.role]), project: ready.projectName })
                : t('specs.shares.page.noticeSomeone', { role: t(ROLE_KEYS[ready.role]), project: ready.projectName })}
            </Notice>
          </div>
          <DrawingsOfSharedDocument client={client} orgId={org.orgId} documentId={ready.documentId} path={sharedDocumentPath(org.slug, ready.documentId)} />
          <SpecDocumentEditor
            key={ready.documentId}
            orgId={org.orgId}
            projectId={ready.projectId}
            allowed={ready.allowed}
            specId={ready.specId}
            document={{ id: ready.documentId, kind: ready.kind, lock: ready.lock, title: ready.title, fileName: sharedFileName(ready), ...(ready.name ? { name: ready.name } : {}) }}
            {...(ready.specTitle ? { specTitle: ready.specTitle } : {})}
            approvedAt={null}
            user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
            onRightsChanged={() => void load(true)}
            shared
            onePage={ready.onePage === true}
          />
        </div>
      )}
    </div>
  )
}
