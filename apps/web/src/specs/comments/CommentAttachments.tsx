/**
 * A comment's attachments (SPC-17 step 6): what the thread shows under a comment, and **Attach** in the reply box.
 *
 * - Images show as thumbnails that open the image; other files as their name and size, which download them. Both go
 *   to the attachment's URL, which answers only people who may read the document (the thread payload lists ready
 *   attachments only).
 * - A reply is posted first and its files are then attached to it (an attachment always belongs to a comment that
 *   exists and is its uploader's own): at most `ATTACHMENT_LIMITS.perComment` (5), each up to 10 MB, images, PDFs and
 *   text files. A file that does not go through is named with its sentence, with Retry.
 */
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ATTACHMENT_CONTENT_TYPES, ATTACHMENT_LIMITS, isAttachmentImageType, type AttachmentSummary } from '@nexgile/platform-client'
import { formatAttachmentBytes } from '@nexgile/shared/protocol'
import { SecondaryButton } from '../../pages/page-parts'

/** The file picker's `accept` for comment and work item attachments (`.log` is text). */
export const FILE_ACCEPT = [...ATTACHMENT_CONTENT_TYPES, '.md', '.csv', '.json', '.log', '.txt'].join(',')

export function CommentAttachmentList({ attachments }: { attachments: readonly AttachmentSummary[] }) {
  const { t } = useTranslation()
  if (attachments.length === 0) return null
  const images = attachments.filter((a) => isAttachmentImageType(a.contentType))
  const files = attachments.filter((a) => !isAttachmentImageType(a.contentType))
  return (
    <div className="flex flex-col gap-1.5" data-comment-attachments="">
      {images.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('specs.comments.attachments.images')}>
          {images.map((a) => (
            <li key={a.id}>
              <a href={a.url} target="_blank" rel="noopener noreferrer" className="block rounded border border-border outline-none focus-visible:ring-2 focus-visible:ring-accent" data-comment-attachment={a.id}>
                <img src={a.url} alt={a.name} loading="lazy" decoding="async" className="h-20 max-w-[10rem] rounded object-cover" width={a.width ?? undefined} height={a.height ?? undefined} />
              </a>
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
        <SecondaryButton className="h-7 px-2 text-label-sm" disabled={disabled || full} onClick={() => input.current?.click()} aria-label={t('specs.comments.attachments.attachLabel')} data-comment-attach-button="">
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
              <span className="max-w-[12rem] truncate">{file.name}</span>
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
