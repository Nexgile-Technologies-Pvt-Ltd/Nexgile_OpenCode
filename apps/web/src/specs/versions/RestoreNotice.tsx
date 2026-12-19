/**
 * "Ana Lima restored the version of 2 Dec, 14:05" over the editor of the others on a document when someone restores it
 * (SPC-06 step 4): on the project's `document.restored` event for this document, the newest `restore` version says who
 * restored it and from which version; that version says when. The person who restored it is told by the dialog, not
 * here. Dismissable; a later restore replaces it.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'
import { restoreNotice } from './history-model'
import { useVersionTimes } from './parts'
import { onProjectEvent, type VersionsClient } from './store'

export interface RestoreNoticeProps {
  client: VersionsClient
  orgId: string
  /** Null on a document shared with the person (EDT-7): no project events, so no notice. */
  projectId: string | null
  documentId: string
  userId: string
}

export function RestoreNotice({ client, orgId, projectId, documentId, userId }: RestoreNoticeProps) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const [notice, setNotice] = useState<{ id: string; restorer: string | null; restoredAt: string } | null>(null)

  useEffect(() => {
    let live = true
    setNotice(null)
    if (projectId === null) return
    const stop = onProjectEvent(orgId, projectId, (event) => {
      if (event.type !== 'document.restored' || event.documentId !== documentId) return
      void (async () => {
        try {
          const page = await client.call('specs.versions.list', { params: { orgId, documentId }, query: { kind: 'restore', limit: 1 } })
          const latest = page.items[0]
          if (!live || !latest || latest.createdBy === userId || !latest.restoredFromVersionId) return
          const from = await client.call('specs.versions.get', { params: { orgId, versionId: latest.restoredFromVersionId } })
          if (live) setNotice({ id: latest.id, restorer: latest.createdByName, restoredAt: from.createdAt })
        } catch {
          // the editor already shows the restored text; the notice is only a courtesy
        }
      })()
    })
    return () => {
      live = false
      stop()
    }
  }, [client, orgId, projectId, documentId, userId])

  if (!notice) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" role="status" data-restore-notice={notice.id}>
      <span>{restoreNotice(notice.restorer, notice.restoredAt, t, dateTime)}</span>
      <SecondaryButton onClick={() => setNotice(null)} data-restore-notice-dismiss="">{t('specs.versions.dismiss')}</SecondaryButton>
    </div>
  )
}
