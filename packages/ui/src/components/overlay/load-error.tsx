/**
 * The preview overlays' error state for a file the web app did not read because one answer cannot
 * carry it (WEB-09): the web host rejects the read with `code: 'file_too_large'`, the size and the
 * limit (`fileTooLargeOf`). The banner then reads "Too large to preview" with that sentence and a
 * Download button (the platform's open, which downloads in the browser), disabled with its reason
 * until the file can be downloaded another way (WEB-14). Any other error keeps the overlay's own
 * label and message. The desktop never rejects a read this way: a file over its one far larger limit is refused by the
 * connection (`TRANSFER_TOO_LARGE`), whose words are about messages and not about the file.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import { fileTooLargeOf, formatAttachmentBytes, type FileTooLargeDetail } from '@nexgile/shared/protocol/message-limits'
import { usePlatform } from '../../context/PlatformContext'
import type { OverlayErrorBannerProps } from './OverlayErrorBanner'

export { fileTooLargeOf }
export type { FileTooLargeDetail }

function TooLargeDownload({ filePath, detail }: { filePath: string; detail: FileTooLargeDetail }) {
  const { t } = useTranslation()
  const { onOpenFileExternal } = usePlatform()
  const hintId = useId()
  const canDownload = detail.downloadable && !!onOpenFileExternal
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="file-too-large">
      <button
        type="button"
        disabled={!canDownload}
        aria-describedby={canDownload ? undefined : hintId}
        onClick={() => onOpenFileExternal?.(filePath)}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground/5 px-3 font-sans text-label-sm font-medium text-foreground hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        data-testid="file-too-large-download"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        {t('web.files.download')}
      </button>
      {!canDownload && (
        <span id={hintId} className="font-sans text-label-sm text-foreground/80">
          {t('web.files.tooLargeToDownload', { limit: formatAttachmentBytes(detail.limit) })}
        </span>
      )}
    </div>
  )
}

/** What Node says of a path with nothing at it. */
const MISSING = /\bENOENT: no such file or directory\b/

/** What the connection says of a file that no single answer can carry (`transport/server.ts`). */
const OVER_MESSAGE_LIMIT = /^The answer is .+, more than one message can carry\b/

/**
 * The banner for an overlay's load error: the too-large state when `tooLarge` is set, a file that is not there in
 * plain words, one the connection cannot carry too, else the overlay's own `label` and `message`. Undefined when there is no error.
 */
export function useLoadErrorBanner(options: { label: string; message: string | null | undefined; tooLarge?: FileTooLargeDetail | null; filePath?: string }): OverlayErrorBannerProps | undefined {
  const { t } = useTranslation()
  const { label, message, tooLarge, filePath } = options
  if (tooLarge) {
    return {
      label: t('web.files.tooLargeTitle'),
      message: t('web.files.tooLargeToPreview', { size: formatAttachmentBytes(tooLarge.size), limit: formatAttachmentBytes(tooLarge.limit) }),
      action: filePath ? <TooLargeDownload filePath={filePath} detail={tooLarge} /> : undefined,
    }
  }
  if (message && MISSING.test(message)) {
    return { label: t('preview.fileMissing.title'), message: filePath ? t('preview.fileMissing.at', { path: filePath }) : t('preview.fileMissing.text') }
  }
  if (message && OVER_MESSAGE_LIMIT.test(message)) return { label: t('web.files.tooLargeTitle'), message: t('preview.tooLarge.text') }
  return message ? { label, message } : undefined
}
