/**
 * What shows in place of the live editor while a version is open (SPC-06 step 6): a version (`VersionPreview`) or a
 * compare (`CompareView`), and the Restore dialog. After a restore the page goes back to the live document (the server
 * has replaced its text for everyone), reads the history again and says so aloud. On a narrow screen the list of versions
 * is below the text, so the version that is chosen there is brought into sight.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentVersion } from '@nexgile/platform-client'
import { kindIsSource, type SpecDocumentKind } from '@nexgile/spec-editor'
import { uncoverText } from '../editor/document-frame'
import { CompareView } from './CompareView'
import { historyRights } from './history-model'
import { useVersionTitle } from './parts'
import { RestoreDialog } from './RestoreDialog'
import { historyStoreFor, setVersionView, type VersionsClient, type VersionView } from './store'
import { VersionPreview } from './VersionPreview'

export interface VersionStageProps {
  client: VersionsClient
  orgId: string
  documentId: string
  kind: SpecDocumentKind
  view: Exclude<VersionView, { kind: 'live' }>
  allowed: readonly string[]
  /** The document is approved (SPC-07): it is not restored until it is unlocked. */
  locked: boolean
  /** The reader is shown no sources of the text: a guest, or somebody with a part of the project. */
  withoutSources?: boolean
  onAnnounce(text: string): void
}

/** The page's header stays over the text, and at least this much of the version must show below it. */
const TOP_ROOM = 64
const SEEN_PX = 120

export function VersionStage({ client, orgId, documentId, kind, view, allowed, locked, withoutSources, onAnnounce }: VersionStageProps) {
  const { t } = useTranslation()
  const titleOf = useVersionTitle()
  const [restoring, setRestoring] = useState<DocumentVersion | null>(null)
  const rights = historyRights(allowed, locked)
  const stage = useRef<HTMLDivElement>(null)
  const shown = view.kind === 'preview' ? view.versionId : `${view.from}:${view.to}`
  useEffect(() => {
    if (!stage.current) return
    // Not while React still draws this one
    queueMicrotask(uncoverText)
    const { top } = stage.current.getBoundingClientRect()
    if (top < TOP_ROOM || top > window.innerHeight - SEEN_PX) stage.current.scrollIntoView({ block: 'start' })
  }, [shown])

  return (
    <div ref={stage} className="flex scroll-mt-20 flex-col gap-3" data-version-stage={view.kind}>
      {view.kind === 'preview' ? (
        <VersionPreview
          client={client}
          orgId={orgId}
          documentId={documentId}
          kind={kind}
          versionId={view.versionId}
          canRestore={rights.restore}
          restoreBlocked={rights.restoreBlocked ? 'specs.versions.errors.documentLocked' : null}
          onRestore={setRestoring}
          {...(withoutSources ? { withoutSources } : {})}
        />
      ) : (
        <CompareView client={client} orgId={orgId} documentId={documentId} from={view.from} to={view.to} initialMode={kindIsSource(kind) ? 'lines' : undefined} />
      )}
      {restoring && (
        <RestoreDialog
          client={client}
          orgId={orgId}
          documentId={documentId}
          versionId={restoring.id}
          title={titleOf(restoring)}
          onClose={() => setRestoring(null)}
          onRestored={() => {
            const title = titleOf(restoring)
            setRestoring(null)
            setVersionView(documentId, { kind: 'live' })
            void historyStoreFor(client, orgId, documentId).refresh()
            onAnnounce(t('specs.versions.restore.done', { name: title }))
          }}
        />
      )}
    </div>
  )
}
