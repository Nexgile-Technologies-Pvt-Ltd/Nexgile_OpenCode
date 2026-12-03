/**
 * Restore a version (SPC-06 step 4, `specs.versions.restore`): says what happens (the document becomes this version
 * for everyone; pending suggestions on replaced text become outdated; "Before restore" undoes it), reads the document's
 * revision when it opens and restores over that revision, so a change made meanwhile is refused (409 `stale_revision`:
 * "The document changed…", and Look again reads it again).
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RestoreVersionResult } from '@nexgile/platform-client'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { codeOf } from '../../shell/errors'
import { versionProblem, type VersionsClient } from './store'

export interface RestoreDialogProps {
  client: VersionsClient
  orgId: string
  documentId: string
  versionId: string
  /** The version's name or "Automatic version, 14:05". */
  title: string
  onClose(): void
  onRestored(result: RestoreVersionResult): void
}

export function RestoreDialog({ client, orgId, documentId, versionId, title, onClose, onRestored }: RestoreDialogProps) {
  const { t } = useTranslation()
  const [revision, setRevision] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [stale, setStale] = useState(false)
  // an approved document is not restored (SPC-07 unlocks it first); the server refuses it too (409 document_locked)
  const [locked, setLocked] = useState(false)

  const read = useCallback(async () => {
    setRevision(null)
    try {
      const doc = await client.call('specs.document.get', { params: { orgId, documentId } })
      setRevision(doc.revision)
      setLocked(doc.lock === 'approved')
      setStale(false)
      setProblem(null)
    } catch (error) {
      setProblem(versionProblem(error))
    }
  }, [client, orgId, documentId])

  useEffect(() => {
    void read()
  }, [read])

  async function restore() {
    if (busy || revision === null || locked) return
    setBusy(true)
    setProblem(null)
    try {
      onRestored(await client.call('specs.versions.restore', { params: { orgId, versionId }, body: { revision } }))
    } catch (error) {
      setStale(codeOf(error) === 'stale_revision')
      setProblem(versionProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="restore-version"
      title={t('specs.versions.restore.title', { name: title })}
      description={t('specs.versions.restore.description')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void restore()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.versions.cancel')}</SecondaryButton>
          {stale ? (
            <SecondaryButton onClick={() => void read()} disabled={busy} data-restore-look-again="">{t('specs.versions.restore.lookAgain')}</SecondaryButton>
          ) : (
            <DangerButton type="submit" disabled={busy || revision === null || locked} aria-disabled={busy || revision === null || locked} data-restore-confirm="">
              {busy ? t('specs.versions.restore.restoring') : t('specs.versions.restore.confirm')}
            </DangerButton>
          )}
        </>
      }
    >
      <ul className="list-disc pl-5 text-label-sm">
        <li>{t('specs.versions.restore.everyone')}</li>
        <li>{t('specs.versions.restore.suggestions')}</li>
        <li>{t('specs.versions.restore.undo')}</li>
      </ul>
      {locked && (
        <div data-restore-locked="">
          <Notice tone="info">{t('specs.versions.errors.documentLocked')}</Notice>
        </div>
      )}
      {problem && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
