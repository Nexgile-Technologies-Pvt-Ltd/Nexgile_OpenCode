/**
 * HTMLPreviewOverlay - Fullscreen overlay for viewing rendered HTML content.
 *
 * Uses PreviewOverlay as the base for consistent modal/fullscreen behavior.
 * Renders HTML in a sandboxed iframe: no script execution, unless `allowScripts` (then in the
 * page's own origin, see html-preview-frame.ts).
 * Links open in the system browser via Electron's will-navigate handler.
 *
 * Supports multiple items with arrow navigation in the header.
 * The iframe auto-sizes to its content height by reading contentDocument.scrollHeight
 * on load (possible because allow-same-origin is set), or from the size the scripted page reports.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Globe } from 'lucide-react'
import { PreviewOverlay } from './PreviewOverlay'
import { CopyButton } from './CopyButton'
import { ItemNavigator } from './ItemNavigator'
import { htmlPreviewSandbox, prepareHtmlPreview, readHtmlPreviewSize } from './html-preview-frame'
import { IsolatedFrame, isolatedFrameHost } from '../frames/IsolatedFrame'

interface PreviewItem {
  src: string
  label?: string
}

export interface HTMLPreviewOverlayProps {
  /** Whether the overlay is visible */
  isOpen: boolean
  /** Callback when the overlay should close */
  onClose: () => void
  /** Single HTML content (backward compat for link interceptor usage) */
  html?: string
  /** Multiple items for tabbed navigation */
  items?: PreviewItem[]
  /** Pre-loaded content cache (src → html string) */
  contentCache?: Record<string, string>
  /** Callback to load content for uncached items */
  onLoadContent?: (src: string) => Promise<string>
  /** Initial active item index (defaults to 0) */
  initialIndex?: number
  /** Optional title for the overlay header */
  title?: string
  /** Theme mode for dark/light styling */
  theme?: 'light' | 'dark'
  /**
   * Run the page's scripts, in its own origin with no network (UI Designer's previews, whose
   * script fills the screen and drives its tabs and toggles). Off by default.
   */
  allowScripts?: boolean
  /** More header buttons, before Copy HTML (UI Designer's Save to folder). */
  extraActions?: React.ReactNode
}

/**
 * The size of a script-free page, read from its `srcdoc` document once it has loaded (the desktop).
 * None for a scripted page (it reports its own size), and none in the web: there the frame is on
 * the frames origin and its host reports the size (`measure`, WEB-13), and reading its document is
 * refused (WebKit reports each refusal as an uncaught error of the page).
 */
export function measureLoadedFrame(iframe: Pick<HTMLIFrameElement, 'contentDocument'>, allowScripts: boolean): { width: number; height: number } | null {
  if (allowScripts || isolatedFrameHost()) return null
  try {
    const doc = iframe.contentDocument
    if (!doc?.body) return null
    doc.documentElement.style.overflow = 'hidden'
    doc.body.style.overflow = 'hidden'
    const origWidth = doc.body.style.width
    doc.body.style.width = 'fit-content'
    const naturalWidth = doc.body.scrollWidth
    doc.body.style.width = origWidth
    return { width: naturalWidth, height: doc.body.scrollHeight }
  } catch {
    // Cross-origin access denied
    return null
  }
}

export function HTMLPreviewOverlay({
  isOpen,
  onClose,
  html,
  items,
  contentCache: externalCache,
  onLoadContent,
  initialIndex = 0,
  title,
  theme,
  allowScripts = false,
  extraActions,
}: HTMLPreviewOverlayProps) {
  // Normalize: single html prop → single item, or use items array
  const { t } = useTranslation()
  const resolvedItems = React.useMemo<PreviewItem[]>(() => {
    if (items && items.length > 0) return items
    if (html) return [{ src: '__single__' }]
    return []
  }, [items, html])

  const [activeIdx, setActiveIdx] = React.useState(initialIndex)
  const iframeRef = React.useRef<HTMLIFrameElement>(null)
  const [contentSize, setContentSize] = React.useState<{ width: number; height: number } | null>(null)

  // Internal content cache (merges external + locally loaded)
  const [internalCache, setInternalCache] = React.useState<Record<string, string>>({})
  const [loadingItem, setLoadingItem] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)

  // Merge caches — external takes precedence, plus single html prop
  const mergedCache = React.useMemo(() => {
    const merged: Record<string, string> = { ...internalCache }
    if (externalCache) Object.assign(merged, externalCache)
    if (html) merged['__single__'] = html
    return merged
  }, [internalCache, externalCache, html])

  const activeItem = resolvedItems[activeIdx]
  const activeContent = activeItem ? mergedCache[activeItem.src] : undefined

  // Reset index when overlay opens
  React.useEffect(() => {
    if (isOpen) {
      setActiveIdx(initialIndex)
      setContentSize(null)
    }
  }, [isOpen, initialIndex])

  // Reset size when active item changes
  React.useEffect(() => {
    setContentSize(null)
    setLoadError(null)
  }, [activeIdx])

  // Load content for active item if not cached
  React.useEffect(() => {
    if (!isOpen || !activeItem?.src) return
    if (mergedCache[activeItem.src]) return
    if (!onLoadContent) return

    setLoadingItem(true)
    setLoadError(null)
    onLoadContent(activeItem.src)
      .then((content) => {
        setInternalCache((prev) => ({ ...prev, [activeItem.src]: content }))
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : t('preview.html.failedToLoadContent'))
      })
      .finally(() => setLoadingItem(false))
  }, [isOpen, activeItem?.src, mergedCache, onLoadContent])

  // Preprocess active HTML
  const processedHtml = React.useMemo(
    () => activeContent ? prepareHtmlPreview(activeContent, allowScripts) : null,
    [activeContent, allowScripts]
  )

  // A scripted page reports its size (the app cannot read a page of another origin), and so does the
  // frame host of a script-free page in the web (WEB-13, `measure`); a script-free srcdoc page on the
  // desktop runs nothing, so nothing posts there
  React.useEffect(() => {
    if (!isOpen) return
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return
      const size = readHtmlPreviewSize(event.data)
      if (size) setContentSize(size)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [isOpen])

  // Read iframe content dimensions after it loads
  const handleLoad = React.useCallback(() => {
    const iframe = iframeRef.current
    const size = iframe ? measureLoadedFrame(iframe, allowScripts) : null
    if (size) setContentSize(size)
  }, [allowScripts])

  const iframeHeight = contentSize
    ? `${contentSize.height}px`
    : 'calc(100vh - 200px)'

  // A scripted page shows at once: if its size report never comes, it keeps the default height. So
  // does a frame that cannot show the page (web): its error state is visible
  const [frameProblem, setFrameProblem] = React.useState(false)
  React.useEffect(() => setFrameProblem(false), [processedHtml])
  const measured = contentSize !== null || allowScripts || frameProblem

  // Header actions: item navigation + copy button
  const headerActions = (
    <div className="flex items-center gap-2">
      <ItemNavigator items={resolvedItems} activeIndex={activeIdx} onSelect={setActiveIdx} size="md" />
      {extraActions}
      <CopyButton content={activeContent || ''} label={t('preview.html.copyHtml')} className="bg-background shadow-minimal" />
    </div>
  )

  return (
    <PreviewOverlay
      isOpen={isOpen}
      onClose={onClose}
      theme={theme}
      typeBadge={{
        icon: Globe,
        label: 'HTML',
        variant: 'blue',
      }}
      title={title || activeItem?.label || t('preview.html.htmlPreview')}
      headerActions={headerActions}
    >
      <div className="px-6 pb-6">
        {loadingItem && !activeContent && (
          <div className="py-12 text-center text-muted-foreground text-sm">{t('common.loading')}</div>
        )}
        {loadError && !activeContent && (
          <div className="py-12 text-center text-destructive/70 text-sm">{loadError}</div>
        )}
        {processedHtml && (
          <div
            className="bg-white rounded-[12px] overflow-hidden shadow-minimal mx-auto"
            style={{
              maxWidth: contentSize?.width ? `${contentSize.width + 128}px` : undefined,
              padding: '24px 64px 36px',
              opacity: measured ? 1 : 0,
              transition: 'opacity 200ms ease-in',
            }}
          >
            <IsolatedFrame
              ref={iframeRef}
              sandbox={htmlPreviewSandbox(allowScripts)}
              scripts={allowScripts}
              measure={!allowScripts}
              component="HTMLPreviewOverlay"
              html={processedHtml}
              onLoad={handleLoad}
              onFrameProblem={() => setFrameProblem(true)}
              title={activeItem?.label || title || t('preview.html.htmlPreview')}
              className="w-full border-0"
              style={{ height: iframeHeight, minHeight: '400px' }}
            />
          </div>
        )}
      </div>
    </PreviewOverlay>
  )
}
