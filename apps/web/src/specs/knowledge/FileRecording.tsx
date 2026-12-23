/**
 * DRD-14: what a file's row says of the recording that it is, or that its text was written down from: who said that everyone
 * agreed, whether the recording is still there, its download, and the way to name who speaks. Its status
 * (`recordingStatus`) says how far it is written down.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_RECORDING_WAIT_DAYS, type KnowledgeFile } from '@nexgile/platform-client'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { formatShortDateTime } from '../../settings/format'
import { hasSpeakers } from './recordings-model'

/** The recording through the person's session (`specs.knowledge.recording.download`, a 302 to the stored copy). */
export const recordingPath = (orgId: string, fileId: string): string => `/api/v1/orgs/${encodeURIComponent(orgId)}/knowledge/${encodeURIComponent(fileId)}/recording`

export interface FileRecordingProps {
  orgId: string
  file: Pick<KnowledgeFile, 'id' | 'name' | 'status' | 'recording'>
  canManage: boolean
  busy: boolean
  locale: string
  /** The name of a person by their id. */
  person(userId: string | null): string
  /** Opens the names of the speakers. */
  onName?(): void
  onDelete?(): void
}

export function FileRecording({ orgId, file, canManage, busy, locale, person, onName, onDelete }: FileRecordingProps) {
  const { t } = useTranslation()
  const [asking, setAsking] = useState(false)
  const r = file.recording
  if (!r) return null
  const name = file.name
  const canOpen = r.isKept && hasSpeakers(file)
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-knowledge-recording={r.state} data-knowledge-recording-kept={r.isKept}>
      <p className="break-words text-foreground/70">
        {t('specs.knowledge.recordings.agreedBy', { person: person(r.agreedBy), when: formatShortDateTime(r.agreedAt, locale) ?? '' })}{' '}
        {r.state === 'written' && t(r.isKept ? 'specs.knowledge.recordings.kept' : 'specs.knowledge.recordings.deleted')}
        {r.state === 'waiting' && r.isKept && t(file.status === 'failed' ? 'specs.knowledge.recordings.goes' : 'specs.knowledge.recordings.closed', { count: KNOWLEDGE_RECORDING_WAIT_DAYS })}
      </p>
      {(hasSpeakers(file) && canManage && onName) || canOpen ? (
        <div className="flex flex-wrap items-center gap-2">
          {hasSpeakers(file) && canManage && onName && (
            <SecondaryButton onClick={onName} disabled={busy} aria-haspopup="dialog" aria-label={t('specs.knowledge.recordings.speakers.openOf', { name })} data-knowledge-speakers="">
              {t('specs.knowledge.recordings.speakers.open')}
            </SecondaryButton>
          )}
          {canOpen && (
            <a href={recordingPath(orgId, file.id)} className="inline-flex min-h-6 items-center underline underline-offset-2" aria-label={t('specs.knowledge.recordings.downloadOf', { name })} data-knowledge-recording-download="">
              {t('specs.knowledge.recordings.download')}
            </a>
          )}
          {canOpen && canManage && onDelete && !asking && (
            <DangerButton onClick={() => setAsking(true)} disabled={busy} aria-label={t('specs.knowledge.recordings.deleteOf', { name })} data-knowledge-recording-delete="">
              {t('specs.knowledge.recordings.delete')}
            </DangerButton>
          )}
          {canOpen && canManage && onDelete && asking && (
            <span className="flex flex-wrap items-center gap-2" role="group" aria-label={t('specs.knowledge.recordings.deleteAsk')}>
              <span>{t('specs.knowledge.recordings.deleteAsk')}</span>
              <SecondaryButton onClick={() => setAsking(false)} disabled={busy}>
                {t('specs.knowledge.cancel')}
              </SecondaryButton>
              <DangerButton
                onClick={() => {
                  setAsking(false)
                  onDelete()
                }}
                disabled={busy}
                data-knowledge-recording-delete-confirm=""
              >
                {t('specs.knowledge.deleteYes')}
              </DangerButton>
            </span>
          )}
        </div>
      ) : null}
    </div>
  )
}
