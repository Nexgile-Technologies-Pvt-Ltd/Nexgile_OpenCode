/**
 * ImagePreviewOverlay - In-app image preview for the link interceptor and markdown blocks.
 */

import * as React from 'react'
import { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, Expand, ExternalLink, FolderOpen, Image, Minus, PanelRight, Plus, RotateCcw, X } from 'lucide-react'
import { FullscreenOverlayBase } from './FullscreenOverlayBase'
import { ImageContextMenu } from './ImageContextMenu'
import { fileTooLargeOf, useLoadErrorBanner, type FileTooLargeDetail } from './load-error'
import { RICH_BLOCK_DEFAULTS } from './rich-block-interaction-spec'
import { useRichBlockInteractions } from './useRichBlockInteractions'
import { usePlatform } from '../../context/PlatformContext'
import { cn } from '../../lib/utils'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '../ui/StyledDropdown'
import { displayFileName } from '../../lib/file-name'
import { modShortcut } from '../../lib/shortcut-label'

interface PreviewItem {
  src: string
  label?: string
}

export interface ImagePreviewOverlayProps {
  isOpen: boolean
  onClose: () => void
  filePath: string
  items?: PreviewItem[]
  initialIndex?: number
  title?: string
  loadDataUrl: (path: string) => Promise<string>
  theme?: 'light' | 'dark'
  /** Reuse the viewer inside the chat's side panel. */
  embedded?: boolean
}

export function ImagePreviewOverlay({
  isOpen,
  onClose,
  filePath,
  items,
  initialIndex = 0,
  title,
  loadDataUrl,
  theme = 'light',
  embedded = false,
}: ImagePreviewOverlayProps) {
  const { t } = useTranslation()
  const { onOpenFileExternal, onRevealInFinder, fileManagerName, openFileLabel, revealLabel, onOpenImageInSidePanel } = usePlatform()
  const resolvedItems = useMemo<PreviewItem[]>(() => {
    if (items && items.length > 0) return items
    return [{ src: filePath }]
  }, [items, filePath])

  const [activeIdx, setActiveIdx] = useState(initialIndex)
  const [contentCache, setContentCache] = useState<Record<string, string>>({})
  const [dimensionsCache, setDimensionsCache] = useState<Record<string, { width: number; height: number }>>({})
  const [error, setError] = useState<string | null>(null)
  // WEB-09: the web app did not read it (one answer cannot carry it)
  const [tooLarge, setTooLarge] = useState<FileTooLargeDetail | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({})
  const inPanel = embedded

  const containerRef = React.useRef<HTMLDivElement>(null)
  const galleryRef = React.useRef<HTMLDivElement>(null)

  const {
    scale,
    translate,
    isDragging,
    isAnimating,
    setIsAnimating,
    zoomByStep,
    zoomToPreset,
    zoomToFit,
    reset,
    surface,
  } = useRichBlockInteractions({
    isOpen,
    containerRef,
    minScale: 0.01,
    keyboardShortcuts: !inPanel,
  })

  const activeItem = resolvedItems[activeIdx]
  const activeDataUrl = activeItem ? contentCache[activeItem.src] : null
  const activeDimensions = activeItem ? dimensionsCache[activeItem.src] : null
  const activePath = activeItem?.src || filePath
  const filename = displayFileName(activePath) || 'image.png'
  const displayName = title || activeItem?.label || filename
  const localFile = /^(\/|[a-z]:[\\/]|\\\\)/i.test(activePath)
  // In a browser the first button downloads the file (`openFileLabel`): one Download is enough
  const openDownloads = localFile && !!onOpenFileExternal && !!openFileLabel

  useEffect(() => {
    if (isOpen) {
      const bounded = Math.max(0, Math.min(initialIndex, resolvedItems.length - 1))
      setActiveIdx(bounded)
      reset()
    }
  }, [isOpen, initialIndex, resolvedItems.length, reset])

  useEffect(() => {
    if (!isOpen) return
    reset()
  }, [activeIdx, isOpen, reset])

  useEffect(() => {
    if (!isOpen || resolvedItems.length < 2) return
    let cancelled = false
    void (async () => {
      for (const item of resolvedItems) {
        if (cancelled) return
        try {
          const url = await loadDataUrl(item.src)
          if (!cancelled) setThumbnails(previous => ({ ...previous, [item.src]: url }))
        } catch {
          // Keep the thumbnail button available so the main viewer can show the load error.
        }
      }
    })()
    return () => { cancelled = true }
  }, [isOpen, resolvedItems, loadDataUrl])

  useEffect(() => {
    if (!isOpen || resolvedItems.length < 2 || expanded) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="menu"]')) return
      if (document.querySelector('[role="menu"][data-state="open"]')) return
      if (inPanel && (!target || !galleryRef.current?.contains(target))) return
      event.preventDefault()
      setActiveIdx(index => Math.max(0, Math.min(resolvedItems.length - 1, index + (event.key === 'ArrowRight' ? 1 : -1))))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, resolvedItems.length, inPanel, expanded])

  useEffect(() => {
    galleryRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeIdx, isOpen])

  useEffect(() => {
    if (!isOpen || !activeDimensions || !containerRef.current) return
    const bounds = containerRef.current.getBoundingClientRect()
    if (activeDimensions.width > bounds.width * 0.9 || activeDimensions.height > bounds.height * 0.9) {
      zoomToFit(activeDimensions)
    }
  }, [isOpen, activeDimensions, zoomToFit, inPanel])

  useEffect(() => {
    if (!isOpen || !activeItem?.src) return
    if (contentCache[activeItem.src]) {
      setError(null)
      setIsLoading(false)
      return
    }

    let cancelled = false
    setIsLoading(true)
    setError(null)
    setTooLarge(null)

    loadDataUrl(activeItem.src)
      .then((url) => {
        if (!cancelled) {
          const img = new window.Image()
          img.onload = () => {
            if (cancelled) return
            if (!img.naturalWidth || !img.naturalHeight) return
            setContentCache((prev) => ({ ...prev, [activeItem.src]: url }))
            setDimensionsCache(prev => ({
              ...prev,
              [activeItem.src]: { width: img.naturalWidth, height: img.naturalHeight },
            }))
            setIsLoading(false)
          }
          img.onerror = () => {
            if (cancelled) return
            setError(t('preview.image.couldNotDisplayThisImage'))
            setIsLoading(false)
          }
          img.src = url
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t('preview.image.failedToLoadImage'))
          setTooLarge(fileTooLargeOf(err))
          setIsLoading(false)
        }
      })

    return () => { cancelled = true }
  }, [isOpen, activeItem?.src, loadDataUrl, contentCache])

  const errorBanner = useLoadErrorBanner({ label: t('preview.image.loadFailed'), message: error, tooLarge, filePath: activePath })
  const buttonClass = 'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-foreground/5 px-3 @max-[520px]/image-preview:px-2 text-label-sm font-medium hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40'
  const menuStyle = { zIndex: 'var(--z-floating-menu, 400)' }
  const header = (
    <div className="@container/image-preview shrink-0">
    <div data-testid="image-preview-toolbar" className="flex min-h-12 min-w-0 items-center gap-2 py-1 border-b border-foreground/5 bg-background px-3">
      <div className="flex min-w-0 flex-1 items-center gap-2 @max-[520px]/image-preview:hidden" title={displayName}>
        <span className={`${buttonClass} pointer-events-none`}><Image className="size-4" /><span className="@max-[520px]/image-preview:sr-only">{t('preview.image.image')}</span></span>
        <span className={`min-w-0 truncate text-label-sm text-secondary ${inPanel ? 'hidden' : '@max-[700px]/image-preview:hidden'}`}>{displayName}</span>
      </div>
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 @max-[520px]/image-preview:gap-1" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <div className="flex shrink-0 items-center rounded-full bg-foreground/5">
        <button type="button" className={cn(buttonClass, 'w-6 rounded-r-none bg-transparent px-0 @max-[520px]/image-preview:px-0')} aria-label={t('overlay.zoomOut', { shortcut: modShortcut('−') })} title={t('overlay.zoomOut', { shortcut: modShortcut('−') })} disabled={!activeDataUrl || scale <= 0.01} onClick={() => zoomByStep('out')}><Minus className="size-4" /></button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(buttonClass, 'rounded-none bg-transparent px-2')} aria-label={t('overlay.zoomPresets')}>
              {Math.round(scale * 100)}%<ChevronDown className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent align="end" style={menuStyle}>
            <StyledDropdownMenuItem onSelect={() => zoomToFit(activeDimensions ?? null)}>{t('overlay.zoomToFit')}</StyledDropdownMenuItem>
            <StyledDropdownMenuItem onSelect={() => zoomByStep('in')}>{t('overlay.zoomIn', { shortcut: modShortcut('+') })}</StyledDropdownMenuItem>
            <StyledDropdownMenuItem onSelect={() => zoomByStep('out')}>{t('overlay.zoomOut', { shortcut: modShortcut('−') })}</StyledDropdownMenuItem>
            {RICH_BLOCK_DEFAULTS.zoomPresets.map(preset => (
              <StyledDropdownMenuItem key={preset} onSelect={() => zoomToPreset(preset)}>
                <span className="flex-1">{preset}%</span>{Math.round(scale * 100) === preset && <Check className="size-4" />}
              </StyledDropdownMenuItem>
            ))}
          </StyledDropdownMenuContent>
        </DropdownMenu>
        <button type="button" className={cn(buttonClass, 'w-6 rounded-l-none bg-transparent px-0 @max-[520px]/image-preview:px-0')} aria-label={t('overlay.zoomIn', { shortcut: modShortcut('+') })} title={t('overlay.zoomIn', { shortcut: modShortcut('+') })} disabled={!activeDataUrl || scale >= RICH_BLOCK_DEFAULTS.maxScale} onClick={() => zoomByStep('in')}><Plus className="size-4" /></button>
        </div>
        <button type="button" className={cn(buttonClass, 'w-8 px-0 @max-[520px]/image-preview:px-0')} aria-label={t('preview.image.resetTo100')} title={t('preview.image.resetTo100')} disabled={!activeDataUrl || (scale === 1 && translate.x === 0 && translate.y === 0)} onClick={reset}><RotateCcw className="size-4" /></button>
        <div className="flex shrink-0 items-center rounded-full bg-foreground/5">
          {localFile && onOpenFileExternal && (
            <button type="button" className={cn(buttonClass, 'rounded-r-none bg-transparent')} onClick={() => onOpenFileExternal(activePath)}>
              {openDownloads ? <Download className="size-4" /> : <ExternalLink className="size-4" />}<span className={inPanel ? 'sr-only' : '@max-[520px]/image-preview:sr-only'}>{openFileLabel ?? t('common.open')}</span>
            </button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn(buttonClass, 'px-2 bg-transparent')} aria-label={t('preview.image.openOptions')} title={t('preview.image.openOptions')}><ChevronDown className="size-4" /></button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end" style={menuStyle}>
              {localFile && onRevealInFinder && <StyledDropdownMenuItem onSelect={() => onRevealInFinder(activePath)}><FolderOpen />{revealLabel ?? t('preview.image.revealIn', { manager: fileManagerName || 'file manager' })}</StyledDropdownMenuItem>}
              <StyledDropdownMenuItem onSelect={() => { void navigator.clipboard.writeText(activePath).catch(() => setError(t('preview.image.couldNotCopyTheImagePath'))) }}><Copy />{t('common.copyPath')}</StyledDropdownMenuItem>
            </StyledDropdownMenuContent>
          </DropdownMenu>
        </div>
        {!openDownloads && <button type="button" className={cn(buttonClass, 'w-8 px-0 @max-[520px]/image-preview:px-0')} aria-label={t('preview.image.downloadImage')} title={t('preview.image.downloadImage')} disabled={!activeDataUrl} onClick={() => {
          if (!activeDataUrl) return
          const link = document.createElement('a')
          link.href = activeDataUrl
          link.download = filename
          link.click()
        }}><Download className="size-4" /></button>}
        {(embedded || onOpenImageInSidePanel) && (
          <button type="button" className={cn(buttonClass, inPanel && 'w-8 px-0 @max-[520px]/image-preview:px-0')} disabled={!activeDataUrl}
            aria-label={inPanel ? t('preview.image.expandImage') : t('preview.image.openInSidePanel')} title={inPanel ? t('preview.image.expandImage') : t('preview.image.openInSidePanel')}
            onClick={() => {
              if (embedded) { setExpanded(!expanded); return }
              if (activeDataUrl && onOpenImageInSidePanel?.({ filePath: activePath, dataUrl: activeDataUrl, title: displayName })) onClose()
            }}>
            {inPanel ? <Expand className="size-4" /> : <><PanelRight className="size-4" /><span className="@max-[700px]/image-preview:hidden">{t('preview.image.openInSidePanel')}</span></>}
          </button>
        )}
        <button type="button" className={cn(buttonClass, 'w-8 px-0 @max-[520px]/image-preview:px-0')} onClick={onClose} aria-label={t('common.closeEsc')} title={t('common.closeEsc')}><X className="size-4" /></button>
      </div>
    </div>
    </div>
  )

  const content = (
    <div ref={galleryRef} className={cn('flex min-h-0 min-w-0 flex-col', inPanel ? 'flex-1' : 'h-[calc(100dvh-96px)]')}>
      <div className="relative flex min-h-0 flex-1">
      <div
        ref={containerRef}
        className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-4 select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring"
        {...surface}
        style={{
          cursor: isDragging ? 'grabbing' : 'default',
          overflow: 'hidden',
        }}
      >
        {!activeDataUrl && isLoading && (
          <div className="text-muted-foreground text-sm">{t('preview.loadingImage')}</div>
        )}
        {activeDataUrl && (
          <ImageContextMenu image={{ filePath: activePath, src: activeDataUrl, name: filename }} onNavigateAway={onClose}>
          <img
            data-testid="image-preview-active"
            src={activeDataUrl}
            alt={displayName}
            className="max-w-none shrink-0 rounded-sm"
            draggable={false}
            onTransitionEnd={() => setIsAnimating(false)}
            style={{
              transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
              transformOrigin: 'center center',
              transition: isAnimating ? 'transform 150ms ease-out' : 'none',
            }}
          />
          </ImageContextMenu>
        )}
      </div>
      {resolvedItems.length > 1 && <>
        <button type="button" aria-label={t('overlay.previousItem')} title={t('overlay.previousItem')}
          className="absolute left-4 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-foreground/20 bg-background/80 text-foreground shadow-minimal hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 disabled:cursor-not-allowed"
          disabled={activeIdx === 0} onClick={() => setActiveIdx(index => Math.max(0, index - 1))}><ChevronLeft className="size-6" /></button>
        <button type="button" aria-label={t('overlay.nextItem')} title={t('overlay.nextItem')}
          className="absolute right-4 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-foreground/20 bg-background/80 text-foreground shadow-minimal hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 disabled:cursor-not-allowed"
          disabled={activeIdx === resolvedItems.length - 1} onClick={() => setActiveIdx(index => Math.min(resolvedItems.length - 1, index + 1))}><ChevronRight className="size-6" /></button>
      </>}
      </div>
      {resolvedItems.length > 1 && (
        <div className="flex shrink-0 flex-col items-center gap-2 px-4 pt-2 pb-1">
          <span role="status" aria-label={t('preview.image.imagePosition')} className="text-label-sm tabular-nums text-muted-foreground">{activeIdx + 1}/{resolvedItems.length}</span>
          <div role="group" aria-label={t('preview.image.imageThumbnails')} className="flex max-w-full gap-2 overflow-x-auto p-1">
            {resolvedItems.map((item, index) => (
              <button key={`${item.src}-${index}`} type="button" aria-label={t('preview.image.showImage', { index: index + 1 })} aria-current={index === activeIdx ? 'true' : undefined}
                title={item.label || t('preview.image.image2', { index: index + 1 })}
                className={cn('flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', index === activeIdx ? 'border-accent ring-2 ring-accent' : 'border-foreground/15 opacity-60 hover:opacity-100')}
                onClick={() => setActiveIdx(index)}>
                {thumbnails[item.src] ? <img src={thumbnails[item.src]} alt="" className="size-full object-contain" draggable={false} /> : <Image className="size-5 text-muted-foreground" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )

  if (!isOpen) return null
  if (inPanel) return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {header}
      {errorBanner && <div role="alert" className="px-3 py-2 text-destructive"><p>{errorBanner.message}</p>{errorBanner.action}</div>}
      {content}
      {expanded && <ImagePreviewOverlay isOpen onClose={() => setExpanded(false)} filePath={activePath} title={displayName} loadDataUrl={loadDataUrl} theme={theme} />}
    </div>
  )

  return (
    <FullscreenOverlayBase
      isOpen={isOpen}
      onClose={onClose}
      align="center"
      className={`bg-background ${theme === 'dark' ? 'dark' : ''}`}
      accessibleTitle={t('preview.image.imagePreview')}
      error={errorBanner}
      header={header}
    >
      {content}
    </FullscreenOverlayBase>
  )
}
