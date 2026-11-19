/**
 * MarkdownSlidesBlock / MarkdownDesignBlock — render ```slides and ```design code blocks.
 *
 * The block holds a JSON spec (see components/canvas/canvas-spec.ts and the agent guide
 * resources/docs/slides-and-designs.md), or `{ "src": "/abs/path/spec.json" }` for large ones.
 *
 * Slides: the current slide with a thumbnail strip, slide navigation, Present (full-window
 * presenter), a fullscreen viewer with speaker notes, and export to PowerPoint / PNG / SVG.
 * Designs: every frame side by side, a pan/zoom canvas, and the same exports.
 *
 * Invalid JSON (for example while the block is still streaming) shows the code; a spec error shows
 * the reason so the agent can fix it.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { LayoutTemplate, Maximize2, Play, Presentation } from 'lucide-react'
import { cn } from '../../lib/utils'
import { CodeBlock } from './CodeBlock'
import {
  PreviewBlockAction,
  PreviewBlockError,
  PreviewBlockFrame,
  PreviewBlockHeader,
  PreviewBlockLoading,
  PreviewItemNavigator,
} from './PreviewBlockChrome'
import { useCanvasDocument } from '../canvas/useCanvasDocument'
import {
  CanvasExportMenu,
  CanvasFrameImage,
  DesignCanvasOverlay,
  SlidePresenter,
  SlidesOverlay,
} from '../canvas/CanvasViews'
import { frameLabel } from '../canvas/canvas-export'
import { SaveBlockAsArtifactAction } from './save-as-artifact'
import type { CanvasKind, CompiledCanvas } from '../canvas/canvas-spec'

class CanvasErrorBoundary extends React.Component<{ children: React.ReactNode; fallback: React.ReactNode }, { hasError: boolean }> {
  state = { hasError: false }
  static getDerivedStateFromError() { return { hasError: true } }
  componentDidCatch(error: Error) {
    console.warn('[MarkdownCanvasBlock] Render failed, falling back to CodeBlock:', error)
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children
  }
}

export interface MarkdownCanvasBlockProps {
  code: string
  className?: string
}

function CanvasBlock({ code, className, kind }: MarkdownCanvasBlockProps & { kind: CanvasKind }) {
  const { t } = useTranslation()
  const doc = useCanvasDocument(code, kind)
  const fallback = <CodeBlock code={code} language="json" mode="full" className={className} />

  if (doc.status === 'error' && doc.invalidJson) return fallback

  const icon = kind === 'slides' ? <Presentation /> : <LayoutTemplate />
  const fallbackTitle = kind === 'slides' ? t('canvas.slides') : t('canvas.design')

  if (doc.status !== 'ready') {
    return (
      <PreviewBlockFrame className={className}>
        <PreviewBlockHeader icon={icon} title={fallbackTitle} />
        {doc.status === 'loading'
          ? <PreviewBlockLoading>{t('common.loading')}</PreviewBlockLoading>
          : <PreviewBlockError>{t('canvas.invalidSpec', { message: doc.message })}</PreviewBlockError>}
      </PreviewBlockFrame>
    )
  }

  return (
    <CanvasErrorBoundary fallback={fallback}>
      {kind === 'slides'
        ? <SlidesView canvas={doc.canvas} images={doc.images} className={className} code={code} />
        : <DesignView canvas={doc.canvas} images={doc.images} className={className} code={code} />}
    </CanvasErrorBoundary>
  )
}

interface ViewProps {
  canvas: CompiledCanvas
  images: ReadonlyMap<string, string>
  className?: string
  /** The fence's source, for Save as artifact */
  code: string
}

function SlidesView({ canvas, images, className, code }: ViewProps) {
  const { t } = useTranslation()
  const [index, setIndex] = React.useState(0)
  const [fullscreen, setFullscreen] = React.useState(false)
  const [presenting, setPresenting] = React.useState(false)
  const frames = canvas.frames
  const active = Math.min(index, frames.length - 1)
  const frame = frames[active]!
  const items = React.useMemo(() => frames.map((f, i) => ({ label: frameLabel(canvas, f, i) })), [canvas, frames])

  return (
    <>
      <PreviewBlockFrame className={className} data-testid="slides-block">
        <PreviewBlockHeader icon={<Presentation />} title={canvas.title}>
          <PreviewItemNavigator items={items} activeIndex={active} onSelect={setIndex} />
          <PreviewBlockAction aria-label={t('canvas.present')} icon={<Play />} onClick={() => setPresenting(true)} />
          <CanvasExportMenu canvas={canvas} images={images} frameIndex={active} />
          <SaveBlockAsArtifactAction kind="slides" code={code} />
          <PreviewBlockAction aria-label={t('common.viewFullscreen')} icon={<Maximize2 />} onClick={() => setFullscreen(true)} />
        </PreviewBlockHeader>
        <div className="flex flex-col gap-2 p-3">
          <button
            type="button"
            aria-label={t('common.viewFullscreen')}
            onClick={() => setFullscreen(true)}
            className="mx-auto block w-full max-w-[720px] overflow-hidden rounded-md p-0 shadow-minimal"
          >
            <CanvasFrameImage canvas={canvas} images={images} frame={frame} className="w-full" />
          </button>
          {frames.length > 1 && (
            <div role="tablist" aria-label={t('canvas.slides')} className="flex gap-1.5 overflow-x-auto pb-1">
              {frames.map((f, i) => (
                <button
                  key={i}
                  type="button"
                  role="tab"
                  aria-selected={i === active}
                  aria-label={t('canvas.goToSlide', { number: i + 1, name: f.name })}
                  onClick={() => setIndex(i)}
                  className={cn('w-24 shrink-0 overflow-hidden rounded-sm border border-subtle p-0', i === active && 'ring-2 ring-accent')}
                >
                  <CanvasFrameImage canvas={canvas} images={images} frame={f} className="w-full" />
                </button>
              ))}
            </div>
          )}
          <div className="text-caption text-tertiary tabular-nums">
            {t('canvas.slidePosition', { current: active + 1, total: frames.length })}
            {frame.notes ? ` · ${t('canvas.hasNotes')}` : ''}
          </div>
        </div>
      </PreviewBlockFrame>
      <SlidesOverlay
        canvas={canvas}
        images={images}
        isOpen={fullscreen && !presenting}
        onClose={() => setFullscreen(false)}
        index={active}
        onIndexChange={setIndex}
        onPresent={() => setPresenting(true)}
      />
      {presenting && (
        <SlidePresenter
          canvas={canvas}
          images={images}
          open={presenting}
          startIndex={active}
          onClose={last => { setIndex(last); setPresenting(false) }}
        />
      )}
    </>
  )
}

const DESIGN_PREVIEW_HEIGHT = 260

function DesignView({ canvas, images, className, code }: ViewProps) {
  const { t } = useTranslation()
  const [selected, setSelected] = React.useState(0)
  const [open, setOpen] = React.useState(false)
  const frames = canvas.frames
  const active = Math.min(selected, frames.length - 1)
  const tallest = Math.max(...frames.map(f => f.height))
  const scale = DESIGN_PREVIEW_HEIGHT / tallest

  return (
    <>
      <PreviewBlockFrame className={className} data-testid="design-block">
        <PreviewBlockHeader icon={<LayoutTemplate />} title={canvas.title}>
          <span className="px-1 text-label-sm text-tertiary tabular-nums">{t('canvas.frameCount', { count: frames.length })}</span>
          <CanvasExportMenu canvas={canvas} images={images} frameIndex={active} />
          <SaveBlockAsArtifactAction kind="design" code={code} />
          <PreviewBlockAction aria-label={t('canvas.openCanvas')} icon={<Maximize2 />} onClick={() => setOpen(true)} />
        </PreviewBlockHeader>
        <div className="flex items-end gap-6 overflow-x-auto p-4" style={{ backgroundImage: 'radial-gradient(var(--color-border-subtle, rgba(127,127,127,.25)) 1px, transparent 1px)', backgroundSize: '16px 16px' }}>
          {frames.map((f, i) => (
            <figure key={i} className="m-0 flex shrink-0 flex-col gap-1.5">
              <figcaption className="max-w-full truncate text-caption text-tertiary" style={{ width: f.width * scale }}>
                {f.name} · {f.width}×{f.height}
              </figcaption>
              <button
                type="button"
                aria-label={t('canvas.selectFrame', { name: f.name })}
                aria-pressed={i === active}
                onClick={() => setSelected(i)}
                onDoubleClick={() => { setSelected(i); setOpen(true) }}
                className={cn('block overflow-hidden rounded-sm p-0 shadow-minimal', i === active && 'ring-2 ring-accent')}
                style={{ width: f.width * scale, height: f.height * scale }}
              >
                <CanvasFrameImage canvas={canvas} images={images} frame={f} style={{ width: f.width * scale, height: f.height * scale }} />
              </button>
            </figure>
          ))}
        </div>
      </PreviewBlockFrame>
      <DesignCanvasOverlay
        canvas={canvas}
        images={images}
        isOpen={open}
        onClose={() => setOpen(false)}
        selected={active}
        onSelect={setSelected}
      />
    </>
  )
}

export function MarkdownSlidesBlock(props: MarkdownCanvasBlockProps) {
  return <CanvasBlock {...props} kind="slides" />
}

export function MarkdownDesignBlock(props: MarkdownCanvasBlockProps) {
  return <CanvasBlock {...props} kind="design" />
}
