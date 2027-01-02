/**
 * A comment's attachments (SPC-17 step 6): what the thread shows under a comment, and **Attach** in the reply box.
 *
 * - Images show as thumbnails that open the image in a dialog; other files as their name and size, which download them.
 *   Both use the attachment's URL, which answers only people who may read the document (the thread payload lists ready
 *   attachments only) and always as a download: a link to an image would save it and leave an empty tab.
 * - A reply is posted first and its files are then attached to it (an attachment always belongs to a comment that
 *   exists and is its uploader's own): at most `ATTACHMENT_LIMITS.perComment` (5), each up to 10 MB, images, PDFs and
 *   text files. A file that does not go through is named with its sentence, with Retry.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ATTACHMENT_CONTENT_TYPES, ATTACHMENT_LIMITS, isAttachmentImageType, type AttachmentSummary } from '@nexgile/platform-client'
import { formatAttachmentBytes } from '@nexgile/shared/protocol'
import { photoEndings } from '../../host/files/photos'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { COMMENT_BUTTON } from './buttons'

/** The file picker's `accept` for comment and work item attachments (`.log` is text). */
export const FILE_ACCEPT = [...ATTACHMENT_CONTENT_TYPES, '.md', '.csv', '.json', '.log', '.txt'].join(',') + photoEndings()

/** An image of a comment at its full size, as far as the window allows, with a link that downloads it. */
export function CommentImageDialog({ image, onClose }: { image: AttachmentSummary; onClose(): void }) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  return (
    <SettingsDialog
      name="comment-image"
      wide="xl"
      title={image.name}
      onClose={onClose}
      actions={
        <>
          <a href={image.url} className="self-center text-label-sm underline underline-offset-2" aria-label={t('specs.comments.attachments.download', { name: image.name })} data-comment-image-download="">
            {t('specs.comments.attachments.downloadShort')}
          </a>
          <SecondaryButton onClick={onClose}>{t('specs.comments.attachments.close')}</SecondaryButton>
        </>
      }
    >
      {failed ? (
        <p role="alert" className="text-label-sm text-destructive" data-comment-image-failed="">{t('specs.workItems.attachments.previewFailed')}</p>
      ) : (
        <img src={image.url} alt={image.name} className="max-h-[70vh] max-w-full self-center rounded border border-border object-contain" onError={() => setFailed(true)} data-comment-image="" />
      )}
    </SettingsDialog>
  )
}

export function CommentAttachmentList({ attachments }: { attachments: readonly AttachmentSummary[] }) {
  const { t } = useTranslation()
  const [opened, setOpened] = useState<string | null>(null)
  if (attachments.length === 0) return null
  const images = attachments.filter((a) => isAttachmentImageType(a.contentType))
  const files = attachments.filter((a) => !isAttachmentImageType(a.contentType))
  const shown = images.find((a) => a.id === opened)
  return (
    <div className="flex flex-col gap-1.5" data-comment-attachments="">
      {images.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('specs.comments.attachments.images')}>
          {images.map((a) => (
            <li key={a.id}>
              <button type="button" onClick={() => setOpened(a.id)} className="block rounded border border-border outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.comments.attachments.open', { name: a.name })} aria-haspopup="dialog" data-comment-attachment={a.id}>
                <img src={a.url} alt={a.name} loading="lazy" decoding="async" className="h-20 max-w-[10rem] rounded object-cover" width={a.width ?? undefined} height={a.height ?? undefined} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="flex flex-col gap-0.5" aria-label={t('specs.comments.attachments.files')}>
          {files.map((a) => (
            <li key={a.id} className="text-label-sm">
              <a href={a.url} className="underline-offset-2 hover:underline" aria-label={t('specs.comments.attachments.download', { name: a.name })} data-comment-attachment={a.id}>
                {a.name}
              </a>{' '}
              <span className="text-foreground/70">{formatAttachmentBytes(a.sizeBytes)}</span>
            </li>
          ))}
        </ul>
      )}
      {shown && <CommentImageDialog image={shown} onClose={() => setOpened(null)} />}
    </div>
  )
}

/** **Attach** and the picked files, each with Remove; at most 5. */
export function AttachPicker({ files, disabled, onChange }: { files: readonly File[]; disabled?: boolean; onChange(next: File[]): void }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const full = files.length >= ATTACHMENT_LIMITS.perComment
  return (
    <div className="flex flex-col gap-1" data-comment-attach="">
      <div className="flex flex-wrap items-center gap-1.5">
        <SecondaryButton className={COMMENT_BUTTON} disabled={disabled || full} onClick={() => input.current?.click()} aria-label={t('specs.comments.attachments.attachLabel')} data-comment-attach-button="">
          {t('specs.comments.attachments.attach')}
        </SecondaryButton>
        {full && <span className="text-label-sm text-foreground/70">{t('specs.comments.attachments.full', { max: ATTACHMENT_LIMITS.perComment })}</span>}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept={FILE_ACCEPT}
          tabIndex={-1}
          aria-hidden="true"
          data-comment-attach-input=""
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? [])
            event.target.value = ''
            onChange([...files, ...picked].slice(0, ATTACHMENT_LIMITS.perComment))
          }}
        />
      </div>
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-1" aria-label={t('specs.comments.attachments.picked')}>
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-label-sm" data-comment-attach-file="">
              <span className="max-w-[12rem] truncate" dir="auto">{file.name}</span>
              <button
                type="button"
                className="rounded px-1 text-foreground/70 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                disabled={disabled}
                aria-label={t('specs.comments.attachments.removeFile', { name: file.name })}
                onClick={() => onChange(files.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
