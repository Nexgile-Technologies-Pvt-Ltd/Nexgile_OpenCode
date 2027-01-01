/**
 * The **Files** of a feedback item (SAG-05): images show, other files download, a file that is still being checked or
 * was refused says so with its reason. Its sender (for an hour) and people who may triage get **Add files**: each file
 * shows how far it is, "Checking…" while the server looks at it, and why it failed, with Retry when the same file may
 * go through. Nothing shows when there is no file and the person may not add one. A file that a customer's application sent
 * along and that is not here (BTN-1) is named, with the reason: it did not arrive, or it was refused.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FEEDBACK_ATTACHMENT_IMAGE_TYPES, FEEDBACK_ATTACHMENT_LIMITS, type FeedbackAttachment, type FeedbackItem } from '@nexgile/platform-client'
import { Paperclip } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_SECTION } from '../components/specs-styles'
import { UploadRow } from '../items/ItemAttachments'
import { useFileUploads } from '../hooks/file-uploads'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { FEEDBACK_FILE_ACCEPT, fileFailureKey, refusalReason, uploadFeedbackFile, type FeedbackFileDeps } from './files'

const IMAGE_TYPES: readonly string[] = FEEDBACK_ATTACHMENT_IMAGE_TYPES

function FeedbackFileRow({ file }: { file: FeedbackAttachment }) {
  const { t } = useTranslation()
  return (
    <li className="flex flex-col gap-1 text-label-sm" data-feedback-file={file.status}>
      {file.status === 'ready' && IMAGE_TYPES.includes(file.contentType) ? (
        <>
          <a href={file.url} target="_blank" rel="noopener noreferrer" className="break-words underline underline-offset-2">{file.name}</a>
          <img src={file.url} alt={file.name} loading="lazy" className="max-h-96 max-w-full self-start rounded-md border border-border object-contain" {...(file.width && file.height ? { width: file.width, height: file.height } : {})} />
        </>
      ) : file.status === 'ready' ? (
        <a href={file.url} download={file.name} className="break-words underline underline-offset-2">{file.name}</a>
      ) : (
        <span className="break-words text-foreground/70">
          {file.status === 'refused' ? t('specs.feedback.item.fileRefused', { name: file.name, reason: t(fileFailureKey(refusalReason(file.refuseReason))) }) : t('specs.feedback.item.fileChecking', { name: file.name })}
        </span>
      )}
    </li>
  )
}

export interface FeedbackFilesProps {
  client: SpecsClient
  orgId: string
  itemId: string
  files: readonly FeedbackAttachment[]
  /** Files the message announced that did not arrive, or were refused. */
  missing?: NonNullable<FeedbackItem['application']>['missingFiles']
  canAdd: boolean
  onFiles(files: FeedbackAttachment[]): void
  /** Tests pass their own hash, storage and clock. */
  deps?: Omit<FeedbackFileDeps, 'client'>
}

export function FeedbackFiles({ client, orgId, itemId, files, missing = [], canAdd, onFiles, deps }: FeedbackFilesProps) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const { uploads, start, retry, remove } = useFileUploads<FeedbackAttachment[]>(
    {
      orgId,
      place: `${orgId}:feedback:${itemId}`,
      send: (file, options) => uploadFeedbackFile({ ...deps, client }, { orgId, itemId }, file, options),
      failureKey: fileFailureKey,
    },
    (_id, answer) => onFiles(answer),
  )
  // the files started here: their row says more than the item's answer does until they are ready
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set())
  const started = uploads.flatMap((u) => u.attachmentId ?? []).filter((id) => !mine.has(id))
  if (started.length > 0) setMine(new Set([...mine, ...started]))

  const shown = files.filter((f) => f.status === 'ready' || !mine.has(f.id))
  if (shown.length === 0 && missing.length === 0 && uploads.length === 0 && !canAdd) return null
  const taken = files.filter((f) => f.status === 'ready' || (f.status === 'uploading' && !mine.has(f.id))).length + uploads.filter((u) => u.state.phase !== 'failed').length
  const full = taken >= FEEDBACK_ATTACHMENT_LIMITS.perItem
  return (
    <section className={SPECS_SECTION} aria-label={t('specs.feedback.item.files')} data-feedback-section="files">
      <h3 className={SPECS_HEADING}><Paperclip aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.item.files')}</h3>
      {shown.length > 0 && (
        <ul className="flex flex-col gap-3" data-feedback-files="">
          {shown.map((file) => <FeedbackFileRow key={file.id} file={file} />)}
        </ul>
      )}
      {missing.length > 0 && (
        <ul className="flex flex-col gap-1 text-label-sm text-foreground/70" data-feedback-files-missing="">
          {missing.map((file, i) => (
            <li key={i} className="break-words [overflow-wrap:anywhere]">
              {file.reason === 'not_arrived' ? t('specs.feedback.item.fileNotArrived', { name: file.name }) : t('specs.feedback.item.fileRefused', { name: file.name, reason: t(fileFailureKey(refusalReason(file.reason))) })}
            </li>
          ))}
        </ul>
      )}
      {uploads.length > 0 && (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.feedback.files.adding')}>
          {uploads.map((u) => (
            <UploadRow
              key={u.id}
              upload={u}
              reason={fileFailureKey}
              onRetry={retry}
              onRemove={remove}
            />
          ))}
        </ul>
      )}
      {canAdd && (
        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton className="!px-3 text-label-sm" disabled={full} onClick={() => input.current?.click()} data-feedback-add-files="">
            {t('specs.feedback.files.add')}
          </SecondaryButton>
          <span className="text-label-sm text-foreground/70" data-feedback-files-hint="">{t(full ? 'specs.feedback.files.limitReached' : 'specs.feedback.files.hint', { max: FEEDBACK_ATTACHMENT_LIMITS.perItem })}</span>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={FEEDBACK_FILE_ACCEPT}
            tabIndex={-1}
            aria-hidden="true"
            data-feedback-files-input=""
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? [])
              event.target.value = ''
              if (picked.length > 0) start(picked)
            }}
          />
        </div>
      )}
    </section>
  )
}
