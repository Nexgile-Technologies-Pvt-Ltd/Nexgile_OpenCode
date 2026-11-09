import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { usePlatform } from '../../../context/PlatformContext'
import { ImagePreviewOverlay } from '../../overlay/ImagePreviewOverlay'

/**
 * Thumbnail of a `computer_use` screenshot under its work-log row, so the transcript shows
 * what the agent saw. Click to open it full size.
 */
export function ComputerUseScreenshot({ path, depth = 0 }: { path: string; depth?: number }) {
  const { t } = useTranslation()
  const { onReadFileDataUrl } = usePlatform()
  const [src, setSrc] = React.useState<string | null>(null)
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => {
    if (!onReadFileDataUrl) return
    let cancelled = false
    onReadFileDataUrl(path)
      .then(url => { if (!cancelled) setSrc(url) })
      .catch(() => { if (!cancelled) setSrc(null) })
    return () => { cancelled = true }
  }, [path, onReadFileDataUrl])

  if (!src || !onReadFileDataUrl) return null
  const alt = t('chat.computerUseScreenshot')

  return (
    <div className="pb-1.5 pt-0.5" style={{ paddingLeft: 28 + depth * 16 }}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block overflow-hidden rounded-md border border-subtle bg-sunken"
      >
        <img src={src} alt={alt} className="block max-h-40 max-w-[320px] object-contain" />
      </button>
      {open && (
        <ImagePreviewOverlay
          isOpen={open}
          onClose={() => setOpen(false)}
          filePath={path}
          title={alt}
          loadDataUrl={onReadFileDataUrl}
        />
      )}
    </div>
  )
}
