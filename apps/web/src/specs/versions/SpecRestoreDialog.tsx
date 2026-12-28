/**
 * Restore spec to a point in time (SPC-06 step 4): the person picks a time, the preview lists each document of the
 * spec with the version it would take (or why it stays: the same text, no version then), and Restore sends the
 * revisions of that preview, so a document changed meanwhile, or one approved, refuses the whole restore and nothing
 * changes. The spec's phase and approvals are not touched.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecRestorePreview, SpecRestoreResult } from '@nexgile/platform-client'
import { DangerButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useNewScreens } from '../hooks/useNewScreens'
import { isDocumentKind } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { useVersionTitle } from './parts'
import { versionProblem, type VersionsClient } from './store'

/** `YYYY-MM-DDTHH:mm` of a time in the browser's time zone (what `<input type="datetime-local">` holds). */
export function localInputValue(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/**
 * The time to restore to, of a `datetime-local` value (read in the browser's time zone): the end of its minute, since
 * the history shows its versions by the minute, and 12:37 means the version of 12:37 too. `future`: that minute has not
 * come yet.
 */
export function restoreTimeOf(value: string, now: Date): { at: string } | 'none' | 'future' {
  const start = new Date(value).setSeconds(0, 0)
  if (!Number.isFinite(start)) return 'none'
  return start > now.getTime() ? 'future' : { at: new Date(start + 59_999).toISOString() }
}

export interface SpecRestoreDialogProps {
  client: VersionsClient
  orgId: string
  specId: string
  onClose(): void
  onRestored(result: SpecRestoreResult): void
}

export function SpecRestoreDialog({ client, orgId, specId, onClose, onRestored }: SpecRestoreDialogProps) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const isNew = useNewScreens()
  const id = useId()
  const titleOf = useVersionTitle()
  const [when, setWhen] = useState(() => localInputValue(new Date(serverNow() - 60 * 60_000)))
  const [preview, setPreview] = useState<SpecRestorePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const time = restoreTimeOf(when, new Date(serverNow()))

  async function showPreview() {
    if (typeof time === 'string' || busy) return
    setBusy(true)
    setProblem(null)
    try {
      setPreview(await client.call('specs.versions.restoreToPreview', { params: { orgId, specId }, query: { at: time.at } }))
    } catch (error) {
      setProblem(versionProblem(error))
    } finally {
      setBusy(false)
    }
  }

  async function restore() {
    if (!preview || busy) return
    setBusy(true)
    setProblem(null)
    try {
      const revisions = Object.fromEntries(preview.documents.map((d) => [d.documentId, d.revision]))
      onRestored(await client.call('specs.versions.restoreTo', { params: { orgId, specId }, body: { at: preview.at, revisions } }))
    } catch (error) {
      setProblem(versionProblem(error))
      setPreview(null)
    } finally {
      setBusy(false)
    }
  }

  const changing = preview?.documents.filter((d) => d.action === 'restore').length ?? 0
  return (
    <SettingsDialog
      name="spec-restore"
      wide
      title={t('specs.versions.specRestore.title')}
      description={t('specs.versions.specRestore.description')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void (preview ? restore() : showPreview())}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.versions.cancel')}</SecondaryButton>
          {preview ? (
            <DangerButton type="submit" disabled={busy || changing === 0} aria-disabled={busy || changing === 0} data-spec-restore-confirm="">
              {t('specs.versions.specRestore.confirm', { count: changing })}
            </DangerButton>
          ) : (
            <SecondaryButton type="submit" disabled={busy || typeof time === 'string'} data-spec-restore-preview="">{t('specs.versions.specRestore.preview')}</SecondaryButton>
          )}
        </>
      }
    >
      <TextField
        id={id}
        type="datetime-local"
        label={t('specs.versions.specRestore.at')}
        value={when}
        max={localInputValue(new Date(serverNow()))}
        error={time === 'future' ? t('specs.versions.specRestore.future') : undefined}
        onChange={(e) => {
          setWhen(e.target.value)
          setPreview(null)
        }}
        data-spec-restore-at=""
      />
      {preview && (
        <ul className="flex flex-col gap-1 text-label-sm" data-spec-restore-list="">
          {preview.documents.map((d) => (
            <li key={d.documentId} className="flex flex-wrap items-baseline gap-x-2" data-spec-restore-document={d.documentKind} data-spec-restore-action={d.action}>
              <span className={isNew ? 'font-medium' : 'font-mono'}>{d.documentName ?? (isDocumentKind(d.documentKind) ? documentName(d.documentKind) : `${d.documentKind}.md`)}</span>
              <span className="text-foreground/70">
                {d.action === 'restore' && d.version
                  ? t('specs.versions.specRestore.takes', { name: titleOf(d.version) })
                  : d.reason === 'no_version'
                    ? t('specs.versions.specRestore.noVersion')
                    : t('specs.versions.specRestore.sameText')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {problem && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
