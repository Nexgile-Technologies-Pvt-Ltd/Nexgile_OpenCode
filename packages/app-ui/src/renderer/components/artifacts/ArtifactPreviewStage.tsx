/**
 * Preview width in a creation's browser view (the Coding Agent's toolbar): the page drawn at a
 * phone's (390px), a tablet's (768px) or a desktop's (1280px) width on a stage, or at the
 * window's width (Fit). Phone + desktop draws it twice: the phone, then the desktop scaled to the
 * room left. A page wider than the window starts at its left edge, so all of it can be scrolled to.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { BOTH_GAP, DESKTOP_WIDTH, STAGE_PADDING, bothScale, previewFrameWidth, type PreviewWidth } from './artifact-browser-model'

export function ArtifactPreviewStage({
  width,
  theme,
  desktop,
  children,
}: {
  width: PreviewWidth
  theme: 'light' | 'dark'
  /** Phone + desktop: the desktop's copy of the page (read-only) */
  desktop: React.ReactNode | null
  /** The page as the viewer draws it (its paper, pins and edits) */
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const stageRef = React.useRef<HTMLDivElement>(null)
  const [size, setSize] = React.useState<{ width: number; height: number }>({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const measure = () => setSize({ width: stage.clientWidth, height: stage.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
    // The stage element changes between Fit and a set width
  }, [width])

  const frame = previewFrameWidth(width)
  if (frame === null) {
    return (
      <div ref={stageRef} className="h-full w-full" data-testid="artifact-preview-stage" data-preview-width="fit">
        {children}
      </div>
    )
  }

  const scale = width === 'both' ? bothScale(size.width) : 1
  const inner = Math.max(0, size.height - 2 * STAGE_PADDING)
  return (
    <div
      ref={stageRef}
      className="flex h-full w-full overflow-auto rounded-lg bg-foreground/[0.04]"
      style={{ justifyContent: width === 'both' ? 'flex-start' : 'safe center', gap: BOTH_GAP, padding: STAGE_PADDING }}
      data-testid="artifact-preview-stage"
      data-preview-width={width}
    >
      <div
        className="h-full shrink-0"
        style={{ width: frame }}
        aria-label={width === 'both' ? t('artifacts.browser.framePhone') : undefined}
        role={width === 'both' ? 'group' : undefined}
        data-testid="artifact-preview-frame"
        data-frame-width={frame}
      >
        {children}
      </div>
      {width === 'both' && desktop && (
        <div
          className="h-full shrink-0 overflow-hidden rounded-lg shadow-elev-1"
          style={{ width: Math.floor(DESKTOP_WIDTH * scale) }}
          role="group"
          aria-label={t('artifacts.browser.frameDesktop')}
          data-testid="artifact-preview-desktop"
          data-scale={scale.toFixed(3)}
        >
          <div
            className={cn('artifact-paper overflow-auto bg-[var(--art-paper)] text-[var(--art-ink)]')}
            data-art-theme={theme}
            style={{ width: DESKTOP_WIDTH, height: scale > 0 ? Math.floor(inner / scale) : inner, transform: `scale(${scale})`, transformOrigin: '0 0' }}
          >
            {desktop}
          </div>
        </div>
      )}
    </div>
  )
}
