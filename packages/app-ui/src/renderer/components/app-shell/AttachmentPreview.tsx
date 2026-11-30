import * as React from "react"
import { useTranslation } from "react-i18next"
import { X, Image as ImageIcon } from "lucide-react"
import { Spinner, FileTypeIcon, getFileTypeLabel, ImagePreviewOverlay, ImageContextMenu } from "@nexgile/ui"
import { cn } from "@/lib/utils"
import { fileThumbnails, thumbnailProtocolUrl, thumbnailsFromRunner, useFileThumbnail } from "@/lib/file-thumbnail"
import type { FileAttachment } from "../../../shared/types"

// Re-export for backward compatibility
export { FileTypeIcon, getFileTypeLabel }

interface AttachmentPreviewProps {
  attachments: FileAttachment[]
  onRemove: (index: number) => void
  disabled?: boolean
  loadingCount?: number
}

/**
 * AttachmentPreview - ChatGPT-style attachment preview strip
 *
 * Shows attached files as small tiles above the text (inside the composer card):
 * - Image thumbnails for image files (64x64px)
 * - Icon + filename for text/PDF/code files
 * - X button on hover to remove
 * - Horizontally scrollable when many files
 * - Loading placeholders while files are being read
 */
export function AttachmentPreview({ attachments, onRemove, disabled, loadingCount = 0 }: AttachmentPreviewProps) {
  const [previewIndex, setPreviewIndex] = React.useState<number | null>(null)
  const images = React.useMemo(() => attachments.filter(attachment => attachment.type === 'image'), [attachments])
  const previewItems = React.useMemo(() => images.map(attachment => ({ src: attachment.path || attachment.name, label: attachment.name })), [images])
  const loadPreviewImage = React.useCallback(async (path: string) => {
    const attachment = images.find(image => (image.path || image.name) === path)
    if (!attachment) throw new Error('Image attachment is no longer available.')
    for (const source of hostImageSources(attachment)) {
      const decoded = await new Promise<boolean>(resolve => {
        const image = new window.Image()
        image.onload = () => resolve(image.naturalWidth > 0 && image.naturalHeight > 0)
        image.onerror = () => resolve(false)
        image.src = source
      })
      if (decoded) return source
    }
    // In the browser: the runner's picture of the file, when it is one (WEB-09)
    const fromRunner = thumbnailsFromRunner() && isFilePath(attachment.path) ? await fileThumbnails.load(attachment.path, 256) : null
    if (fromRunner) return fromRunner
    throw new Error('Could not display this image.')
  }, [images])
  const previewItem = previewIndex === null ? undefined : previewItems[previewIndex]
  const isDark = typeof document !== "undefined" && document.documentElement.classList.contains("dark")
  if (attachments.length === 0 && loadingCount === 0) return null

  return (
    <>
    {/* Tiles start on the draft text's edge (the composer's card pad), like the toolbar's first glyph */}
    <div className="flex gap-2 overflow-x-auto px-card-pad pt-2.5 pb-0.5">
      {attachments.map((attachment, index) => (
        <AttachmentBubble
          key={`${attachment.path}-${index}`}
          attachment={attachment}
          onPreview={() => setPreviewIndex(images.indexOf(attachment))}
          onRemove={() => onRemove(index)}
          disabled={disabled}
        />
      ))}
      {/* Loading placeholders */}
      {Array.from({ length: loadingCount }).map((_, i) => (
        <LoadingBubble key={`loading-${i}`} />
      ))}
    </div>
    {previewItem && (
      <ImagePreviewOverlay
        isOpen
        onClose={() => setPreviewIndex(null)}
        filePath={previewItem.src}
        items={previewItems}
        initialIndex={previewIndex!}
        loadDataUrl={loadPreviewImage}
        theme={isDark ? 'dark' : 'light'}
      />
    )}
    </>
  )
}

function LoadingBubble() {
  return (
    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-sunken shadow-elev-0">
      <Spinner className="text-tertiary" />
    </div>
  )
}

interface AttachmentBubbleProps {
  attachment: FileAttachment
  onPreview: () => void
  onRemove: () => void
  disabled?: boolean
}

// Image MIME types Chromium can decode in an <img>. HEIC/HEIF/TIFF are absent —
// an inline data URL for those renders as a broken image, so we fall back to the
// PNG thumbnail the main process generates for them instead.
const CHROMIUM_IMAGE_MIME = /^image\/(png|jpeg|jpg|pjpeg|gif|webp|svg\+xml|bmp|x-bmp|x-ms-bmp|x-icon|vnd\.microsoft\.icon|avif|apng)$/i

/** Whether an attachment's path names a file on disk (the computer's, or the runner's on the web). */
function isFilePath(path: string): boolean {
  return /^(\/|[A-Za-z]:[\\/])/.test(path)
}

/** Where a file on this computer can be drawn small: the app's `thumbnail://` protocol. */
function thumbnailUrl(path: string): string | null {
  return isFilePath(path) ? thumbnailProtocolUrl(path) : null
}

/**
 * Every way an image attachment can be drawn, best first: the image itself, the PNG thumbnail
 * made when it was attached, then (a file on disk) the OS thumbnail. The tile tries the next one
 * when one fails to decode, so a picture shows unless none of them works. `onDisk` replaces the
 * last one: `null` where there is no `thumbnail://` (the web app, WEB-09), which asks the runner
 * for its picture instead.
 */
export function imageSources(
  attachment: Pick<FileAttachment, 'type' | 'mimeType' | 'base64' | 'thumbnailBase64' | 'path'>,
  onDisk: string | null = thumbnailUrl(attachment.path),
): string[] {
  if (attachment.type !== 'image') return []
  const sources: string[] = []
  const mime = attachment.mimeType?.toLowerCase() ?? ''
  if (attachment.base64 && CHROMIUM_IMAGE_MIME.test(mime)) {
    // `image/jpg` and friends are not MIME types Chromium knows: name the bytes as they are
    const named = /^image\/(jpg|pjpeg)$/.test(mime) ? 'image/jpeg' : mime
    sources.push(`data:${named};base64,${attachment.base64}`)
  }
  if (attachment.thumbnailBase64) sources.push(`data:image/png;base64,${attachment.thumbnailBase64}`)
  if (onDisk) sources.push(onDisk)
  return sources
}

/** The sources this host can draw: no `thumbnail://` in the browser (WEB-09). */
function hostImageSources(attachment: Parameters<typeof imageSources>[0]): string[] {
  return thumbnailsFromRunner() ? imageSources(attachment, null) : imageSources(attachment)
}

function AttachmentBubble({ attachment, onPreview, onRemove, disabled }: AttachmentBubbleProps) {
  const { t } = useTranslation()
  const isImage = attachment.type === 'image'
  const hasThumbnail = !!attachment.thumbnailBase64
  const ownSources = React.useMemo(() => hostImageSources(attachment), [attachment])
  // The source being tried: a failed decode moves on to the next one
  const [sourceIndex, setSourceIndex] = React.useState(0)
  React.useEffect(() => setSourceIndex(0), [ownSources])
  // In the browser the runner's picture of the file comes last, asked for only when the
  // attachment's own bytes do not draw (WEB-09); on the desktop `thumbnail://` is already last.
  const fromRunner = useFileThumbnail(
    isImage && thumbnailsFromRunner() && sourceIndex >= ownSources.length && isFilePath(attachment.path) ? attachment.path : null,
    128,
  )
  const sources = React.useMemo(() => (fromRunner ? [...ownSources, fromRunner] : ownSources), [ownSources, fromRunner])
  const imageSrc = sources[sourceIndex] ?? null
  // Full size in the preview: the image itself when it decodes, else the best that did
  const previewSrc = sources[0] && sourceIndex === 0 ? sources[0] : imageSrc

  return (
    <div className="group relative shrink-0 select-none pt-1.5 pr-1.5">
      {/* Remove button - appears on hover (always visible on touch via data-touch-reveal) */}
      {!disabled && (
        <button
          // Inside the composer <form>: never a submit button
          type="button"
          onClick={onRemove}
          aria-label={`${t('common.remove')}: ${attachment.name}`}
          data-touch-reveal="true"
          className={cn(
            "absolute top-0 right-0 z-10",
            // 20px dot, 24px hit area (36px on touch layouts)
            "h-5 w-5 rounded-full before:absolute before:-inset-0.5 before:content-[''] @max-mobile/shell:before:-inset-2",
            "bg-floating text-secondary shadow-elev-1",
            "flex items-center justify-center",
            "opacity-0 transition-opacity group-hover:opacity-100 group-hover:duration-instant group-focus-within:opacity-100",
            "hover:text-foreground"
          )}
        >
          <X className="h-3 w-3" />
        </button>
      )}

      {isImage ? (
        /* IMAGE: Square thumbnail only */
        imageSrc ? (
          // Click (or Enter) opens it full size, as Claude's composer does
          <ImageContextMenu image={{ filePath: attachment.path, src: previewSrc ?? undefined, name: attachment.name }}>
          <button
            type="button"
            onClick={onPreview}
            aria-label={t('attachments.openImage', { name: attachment.name })}
            title={attachment.name}
            className="block h-16 w-16 cursor-zoom-in overflow-hidden rounded-lg bg-sunken shadow-elev-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            data-testid="composer-image-attachment"
          >
            <img
              key={imageSrc}
              src={imageSrc}
              alt={attachment.name}
              draggable={false}
              className="h-full w-full object-cover"
              onError={() => setSourceIndex(i => i + 1)}
            />
          </button>
          </ImageContextMenu>
        ) : (
          <div
            className="flex h-16 w-16 items-center justify-center rounded-lg bg-sunken shadow-elev-0"
            title={attachment.name}
            data-testid="composer-image-attachment-placeholder"
          >
            <ImageIcon className="h-5 w-5 text-tertiary" />
          </div>
        )
      ) : (
        /* DOCUMENT: Tile with thumbnail/icon + 2-line text */
        <div className="flex h-16 items-center gap-2.5 rounded-lg bg-sunken pl-1.5 pr-3 shadow-elev-0">
          {/* A4-like preview */}
          <div className="flex h-12 w-9 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-raised shadow-elev-0">
            {hasThumbnail ? (
              <img
                src={`data:image/png;base64,${attachment.thumbnailBase64}`}
                alt={attachment.name}
                className="h-full w-full object-cover object-top"
              />
            ) : (
              <FileTypeIcon type={attachment.type} mimeType={attachment.mimeType} className="h-5 w-5" />
            )}
          </div>
          {/* One-line filename that keeps its extension ("q3-planning-no….md"; wrapping broke names
              mid-word), then the type */}
          <div className="flex min-w-0 max-w-[132px] flex-col">
            <FileName name={attachment.name} />
            <span className="text-caption font-normal text-tertiary">
              {getFileTypeLabel(attachment.type, attachment.mimeType, attachment.name)}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

/** A filename on one line: the stem truncates, the extension stays visible. */
function FileName({ name }: { name: string }) {
  const dot = name.lastIndexOf('.')
  const hasExtension = dot > 0 && name.length - dot <= 8
  const stem = hasExtension ? name.slice(0, dot) : name
  const extension = hasExtension ? name.slice(dot) : ''
  return (
    <span className="flex min-w-0 text-label-sm font-medium text-foreground" title={name}>
      <span className="truncate">{stem}</span>
      {extension && <span className="shrink-0">{extension}</span>}
    </span>
  )
}
