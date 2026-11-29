/**
 * An `svg` artifact (ART-18, #251): the picture, cleaned (`@nexgile/shared/artifacts/svg`),
 * on the paper well, at the viewer's zoom (fit, 100% or a factor; fullscreen is the
 * viewer's). It is drawn in a frame with no scripts and no network (`svg-frame.ts`), in the
 * viewer's theme: the well follows it and the SVG's `currentColor` is the theme's ink.
 *
 * An SVG that does not parse shows why, and its source.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { sanitizeSvg } from '@nexgile/shared/artifacts/svg'
import { cn } from '../../../lib/utils'
import { ArtifactState } from '../ArtifactState'
import { IsolatedFrame } from '../../frames/IsolatedFrame'
import { useArtifactTheme } from '../artifact-theme'
import { svgDrawnSize, svgFrameDocument, svgNaturalSize } from './svg-frame'
import type { ArtifactRendererProps } from './types'
import './artifact-renderers.css'

const WELL_PADDING = 24

function useElementSize(ref: React.RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const read = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

export function SvgArtifactRenderer({ artifact, content, theme, zoom, surface }: ArtifactRendererProps) {
  const { t } = useTranslation()
  useArtifactTheme()
  const result = React.useMemo(() => sanitizeSvg(content), [content])
  const wellRef = React.useRef<HTMLDivElement>(null)
  const well = useElementSize(wellRef)
  const [ink, setInk] = React.useState('')
  React.useLayoutEffect(() => {
    if (wellRef.current) setInk(getComputedStyle(wellRef.current).color)
  }, [theme])

  if (!result.ok) {
    return (
      <div className={cn('artifact-visual', theme === 'dark' && 'dark')} data-artifact-svg="" data-art-theme={theme} data-state="invalid" data-theme={theme}>
        <ArtifactState kind="invalid" theme={theme} title={t('artifacts.svg.invalid')} error={result.message} source={content} />
      </div>
    )
  }

  const natural = svgNaturalSize(result.size)
  const available = {
    width: Math.max(1, well.width - WELL_PADDING * 2),
    height: Math.max(1, (surface === 'card' ? well.height : Math.max(240, Math.round((typeof window === 'undefined' ? 900 : window.innerHeight) * 0.72))) - WELL_PADDING * 2),
  }
  const drawn = well.width > 0 ? svgDrawnSize(natural, zoom, available) : null
  const page = ink ? svgFrameDocument(result.svg, { theme, ink }) : null

  return (
    <div
      className={cn('artifact-visual', theme === 'dark' && 'dark')}
      data-artifact-svg=""
      data-art-theme={theme}
      data-state="ready"
      data-theme={theme}
      data-zoom={String(zoom)}
      data-removed={result.removed.length}
    >
      <div
        ref={wellRef}
        className={cn('artifact-visual-well', zoom === 'fit' && 'is-fit')}
        role="region"
        aria-label={t('artifacts.svg.picture', { name: artifact.name })}
        tabIndex={zoom === 'fit' ? undefined : 0}
      >
        {drawn && page && (
          <IsolatedFrame
            title={artifact.name}
            sandbox=""
            scripts={false}
            component="SvgArtifactRenderer"
            stateTheme={theme}
            html={page}
            width={drawn.width}
            height={drawn.height}
            style={{ colorScheme: theme }}
            className="artifact-visual-frame"
          />
        )}
      </div>
      {result.removed.length > 0 && surface !== 'card' && (
        <p className="artifact-visual-note">{t('artifacts.svg.cleaned')}</p>
      )}
    </div>
  )
}
