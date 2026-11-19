/**
 * A `code` artifact (ART-17, #250): its source with line numbers, a language badge and a
 * word-wrap switch, highlighted by Shiki chunk by chunk (`code-tokens.ts`).
 *
 * Long files stay smooth: the lines are drawn in chunks of `CODE_CHUNK_LINES`, and only the
 * chunks near the window are in the page; the others keep their height as an empty box
 * (measured once drawn), so the scroll bar is right and nothing jumps.
 *
 * The viewer (ART-16) owns Copy (the source) and Download (`codeFileName`); this only draws
 * `content`.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ThemedToken } from 'shiki'
import { cn } from '../../../lib/utils'
import { ensureArtifactFonts, useArtifactTheme } from '../artifact-theme'
import { CODE_CHUNK_LINES, codeHighlighter, codeThemeFor, readableTokenColor, shikiLanguageOf, splitCodeLines, tokenizeChunks } from './code-tokens'
import { scrollParent } from './scroll-parent'
import type { ArtifactRendererProps } from './types'
import './artifact-renderers.css'

const LINE_HEIGHT = 20
/** How far beyond the window chunks are drawn. */
const DRAW_MARGIN = '600px 0px'
/** A card shows the start of the file only. */
const CARD_LINES = 12

type ChunkTokens = ReadonlyArray<ThemedToken[] | undefined>

/** Token colours as drawn on this background: the theme's own, nudged to 4.5:1 where it falls short. */
const readable = new Map<string, string>()
function tokenColor(color: string | undefined, background: string): string | undefined {
  if (!color || !background) return color
  const key = `${color}|${background}`
  let fixed = readable.get(key)
  if (fixed === undefined) {
    fixed = readableTokenColor(color, background)
    readable.set(key, fixed)
  }
  return fixed
}

/**
 * A computed colour as `#rrggbb`. A colour the contrast maths cannot read (`oklch()`, `color()`)
 * is converted by the browser, which paints it as one pixel.
 */
let pixel: CanvasRenderingContext2D | null | undefined
function asRgb(color: string): string {
  if (!color || /^rgba?\(/i.test(color)) return color
  if (pixel === undefined) pixel = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!pixel) return color
  pixel.clearRect(0, 0, 1, 1)
  pixel.fillStyle = color
  pixel.fillRect(0, 0, 1, 1)
  const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data
  return `#${[r, g, b].map(v => (v ?? 0).toString(16).padStart(2, '0')).join('')}`
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * A chunk's lines as HTML: built as one string and set at once, so drawing a chunk while
 * scrolling makes no React element per token (a 20-line chunk has hundreds) and leaves little
 * garbage behind. Every piece of text is escaped; colours come from the theme's tokens.
 */
export function codeChunkHtml(lines: readonly string[], first: number, tokens: ChunkTokens | undefined, background: string): string {
  let html = ''
  for (let i = 0; i < lines.length; i++) {
    const lineTokens = tokens?.[i]
    let text = ''
    if (lineTokens && lineTokens.length > 0) {
      // Neighbouring tokens of one colour share a span: fewer elements to lay out
      let runColor: string | undefined
      let run = ''
      const flush = () => {
        if (run) text += runColor ? `<span style="color:${escapeHtml(runColor)}">${escapeHtml(run)}</span>` : escapeHtml(run)
        run = ''
      }
      for (const token of lineTokens) {
        const color = token.color ? tokenColor(token.color, background) : undefined
        if (color !== runColor && run) flush()
        runColor = color
        run += token.content
      }
      flush()
    } else {
      text = lines[i] ? escapeHtml(lines[i]!) : '\u200b'
    }
    html += `<div class="artifact-code-line"><span class="artifact-code-ln" aria-hidden="true">${first + i + 1}</span><span class="artifact-code-text">${text}</span></div>`
  }
  return html
}

const CodeChunk = React.memo(function CodeChunk({ index, lines, tokens, drawn, height, background, register }: {
  index: number
  lines: readonly string[]
  tokens?: ChunkTokens
  drawn: boolean
  height: number
  background: string
  register: (index: number, element: HTMLDivElement | null) => void
}) {
  const ref = React.useCallback((element: HTMLDivElement | null) => register(index, element), [index, register])
  // Built the first time the chunk is drawn, and kept while its lines, tokens and background stay
  const built = React.useRef<{ lines: readonly string[]; tokens?: ChunkTokens; background: string; html: string } | null>(null)
  let html = ''
  if (drawn) {
    const last = built.current
    if (!last || last.lines !== lines || last.tokens !== tokens || last.background !== background) {
      built.current = { lines, tokens, background, html: codeChunkHtml(lines, index * CODE_CHUNK_LINES, tokens, background) }
    }
    html = built.current!.html
  }
  return (
    <div
      ref={ref}
      className="artifact-code-chunk"
      data-chunk={index}
      style={drawn ? undefined : { height }}
      dangerouslySetInnerHTML={drawn ? { __html: html } : undefined}
    />
  )
})

export function CodeArtifactRenderer({ artifact, content, theme, surface }: ArtifactRendererProps) {
  const { t } = useTranslation()
  useArtifactTheme()
  // The kit faces the tokens name (Fraunces, IBM Plex Sans and Mono); the system fallbacks elsewhere
  React.useEffect(() => ensureArtifactFonts(), [])
  const rootRef = React.useRef<HTMLDivElement>(null)
  const allLines = React.useMemo(() => splitCodeLines(content), [content])
  const lines = React.useMemo(() => (surface === 'card' ? allLines.slice(0, CARD_LINES) : allLines), [allLines, surface])
  const lang = shikiLanguageOf(artifact.language)
  const [wrap, setWrap] = React.useState(false)

  const chunks = React.useMemo(() => {
    const out: string[][] = []
    for (let i = 0; i < lines.length; i += CODE_CHUNK_LINES) out.push(lines.slice(i, i + CODE_CHUNK_LINES))
    return out
  }, [lines])

  // Tokens per chunk, arriving in order; handed to React at most once a frame.
  const [tokens, setTokens] = React.useState<ReadonlyArray<ChunkTokens | undefined>>([])
  const [highlighted, setHighlighted] = React.useState(false)
  React.useEffect(() => {
    const controller = new AbortController()
    const pending: Array<ChunkTokens | undefined> = []
    let frame = 0
    const flush = () => {
      frame = 0
      setTokens([...pending])
    }
    setTokens([])
    setHighlighted(false)
    void (async () => {
      try {
        const hl = await codeHighlighter(lang)
        await tokenizeChunks(hl, lines, {
          lang,
          theme: codeThemeFor(theme),
          signal: controller.signal,
          onChunk: (index, chunkTokens) => {
            pending[index] = chunkTokens
            if (!frame) frame = requestAnimationFrame(flush)
          },
        })
        if (controller.signal.aborted) return
        cancelAnimationFrame(frame)
        flush()
        setHighlighted(true)
      } catch {
        // Highlighting is a nicety: the plain source stays readable.
        if (!controller.signal.aborted) setHighlighted(true)
      }
    })()
    return () => {
      controller.abort()
      cancelAnimationFrame(frame)
    }
  }, [lines, lang, theme])

  // Which chunks are near the window. The first two draw at once so the top shows straight away.
  const [drawn, setDrawn] = React.useState<ReadonlySet<number>>(() => new Set([0, 1]))
  const heights = React.useRef(new Map<number, number>())
  const elements = React.useRef(new Map<number, HTMLDivElement>())
  const intersection = React.useRef<IntersectionObserver | null>(null)
  const resize = React.useRef<ResizeObserver | null>(null)

  React.useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setDrawn(new Set(chunks.map((_, i) => i)))
      return
    }
    const near = new Set<number>([0, 1])
    intersection.current = new IntersectionObserver(
      entries => {
        let changed = false
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.chunk)
          if (entry.isIntersecting && !near.has(index)) { near.add(index); changed = true }
          if (!entry.isIntersecting && near.has(index)) { near.delete(index); changed = true }
        }
        if (changed) setDrawn(new Set(near))
      },
      { root: scrollParent(rootRef.current), rootMargin: DRAW_MARGIN },
    )
    resize.current = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
      for (const entry of entries) {
        const element = entry.target as HTMLElement
        if (element.childElementCount > 0) heights.current.set(Number(element.dataset.chunk), element.getBoundingClientRect().height)
      }
    })
    for (const element of elements.current.values()) {
      intersection.current.observe(element)
      resize.current?.observe(element)
    }
    return () => {
      intersection.current?.disconnect()
      resize.current?.disconnect()
      intersection.current = null
      resize.current = null
    }
  }, [chunks])

  // Wrapping changes every drawn height: forget them.
  React.useEffect(() => { heights.current.clear() }, [wrap, content])

  const register = React.useCallback((index: number, element: HTMLDivElement | null) => {
    const previous = elements.current.get(index)
    if (previous && previous !== element) {
      intersection.current?.unobserve(previous)
      resize.current?.unobserve(previous)
      elements.current.delete(index)
    }
    if (element) {
      elements.current.set(index, element)
      intersection.current?.observe(element)
      resize.current?.observe(element)
    }
  }, [])

  // The page's background, for readable token colours.
  const [background, setBackground] = React.useState('')
  React.useLayoutEffect(() => {
    if (rootRef.current) setBackground(asRgb(getComputedStyle(rootRef.current).backgroundColor))
  }, [theme])

  const label = artifact.language?.trim() || t('artifacts.code.plainText')
  const digits = String(lines.length).length
  // The longest line in columns (a tab is 4), for the lines' width
  const columns = React.useMemo(() => lines.reduce((most, line) => Math.max(most, line.replace(/\t/g, '    ').length), 0), [lines])

  return (
    <div
      ref={rootRef}
      className={cn('artifact-code', theme === 'dark' && 'dark')}
      data-artifact-code=""
      data-art-theme={theme}
      data-surface={surface}
      data-theme={theme}
      data-wrap={wrap ? 'true' : 'false'}
      data-highlighted={highlighted ? 'true' : 'false'}
      data-language={lang}
    >
      {surface !== 'card' && (
        <div className="artifact-code-bar">
          <span className="artifact-code-language">{label}</span>
          <span>{t('artifacts.code.lines', { count: allLines.length })}</span>
          <span className="artifact-code-spacer" />
          <button type="button" className="artifact-code-wrap" aria-pressed={wrap} onClick={() => setWrap(on => !on)}>
            {t('artifacts.code.wrap')}
          </button>
        </div>
      )}
      <div
        className="artifact-code-scroll"
        role="region"
        aria-label={t('artifacts.code.source', { name: artifact.name })}
        tabIndex={0}
        style={{ ['--ln-width' as string]: `${Math.max(2, digits)}ch` }}
      >
        <div className="artifact-code-lines" style={{ ['--code-width' as string]: `calc(${Math.max(2, digits)}ch + 28px + ${columns}ch + 24px)` }}>
          {chunks.map((chunkLines, index) => (
            <CodeChunk
              key={index}
              index={index}
              lines={chunkLines}
              tokens={tokens[index]}
              drawn={drawn.has(index)}
              height={heights.current.get(index) ?? chunkLines.length * LINE_HEIGHT}
              background={background}
              register={register}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
