/**
 * The source of a long file in `ShikiCodeViewer` (#1181). Highlighting it in one step stops the page for as long as it
 * takes, and an element for each line and token costs gigabytes: 55,000 lines of JSON stopped the page for 20 seconds,
 * 720,000 lines of text took 8 GB.
 *
 * So the text is in the page in blocks of `BLOCK_LINES` lines, each one piece of plain text: the browser's own search
 * finds all of it, it can be selected and copied, and the browser lays out only the blocks near the window
 * (`content-visibility`). A block gets its colours when it comes near the window. The grammar needs the text before a
 * block, so the blocks are read in order, a few at a time, with a turn for the page in between.
 */
import * as React from 'react'
import { getSingletonHighlighter, type ThemedToken } from 'shiki'
import { readableCodeColors } from '../../lib/code-colors'
import { codeSurfaces, useCodeLook } from '../../lib/code-surface'
import { cn } from '../../lib/utils'
import { tokenizeChunks } from '../artifacts/renderers/code-tokens'

/** From here on a file is drawn in blocks. */
export const LONG_CODE_LINES = 2_000
export const LONG_CODE_CHARS = 200_000

const BLOCK_LINES = 100
/** 13px at a line height of 1.6, as the short files */
const LINE_HEIGHT = 20.8
/** A file longer than this stays plain: reading its grammar would take a minute and more. */
const MAX_COLOURED_LINES = 100_000
/** A longer line stays plain */
const MAX_COLOURED_LINE = 2_000
/** Browsers stop an element at about 17 million pixels (Firefox) or 33 million (the others) */
export const MAX_SHOWN_LINES = 800_000
/** The same limit sideways: a minified file is one line of megabytes */
export const MAX_SHOWN_LINE = 100_000
/** How far beyond the window blocks get their colours */
const COLOUR_MARGIN = '1000px 0px'

export function isLongCode(code: string, lineCount: number): boolean {
  return lineCount > LONG_CODE_LINES || code.length > LONG_CODE_CHARS
}

/** The lines that are drawn, and whether any of them, or any after them, was cut. */
export function shownLines(all: readonly string[]): { lines: readonly string[]; cutLines: boolean; cutLine: boolean } {
  const cutLines = all.length > MAX_SHOWN_LINES
  const lines = cutLines ? all.slice(0, MAX_SHOWN_LINES) : all
  const cutLine = lines.some(line => line.length > MAX_SHOWN_LINE)
  return { lines: cutLine ? lines.map(line => (line.length > MAX_SHOWN_LINE ? `${line.slice(0, MAX_SHOWN_LINE)}…` : line)) : lines, cutLines, cutLine }
}

/** The text of each block. Each line ends, also the last one of a block, so an empty one there keeps its height. */
export function codeBlocks(lines: readonly string[]): string[] {
  const blocks: string[] = []
  for (let i = 0; i < lines.length; i += BLOCK_LINES) blocks.push(`${lines.slice(i, i + BLOCK_LINES).join('\n')}\n`)
  return blocks
}

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/g

/** The width of the widest line in characters; one of Chinese, Japanese or Korean takes two, a tab up to eight. */
export function widestLine(lines: readonly string[]): number {
  let most = 0
  for (const line of lines) {
    if (line.length * 8 <= most) continue
    const width = line.length + (line.match(WIDE)?.length ?? 0) + (line.split('\t').length - 1) * 7
    if (width > most) most = width
  }
  return most
}

/** The box the file scrolls in: the nearest one around it that is smaller than what it holds; null for the window. */
function scrollBox(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll|overlay/.test(getComputedStyle(node).overflowY)) return node
  }
  return null
}

function lineNumbers(first: number, count: number): string {
  let text = ''
  for (let i = 0; i < count; i++) text += (i ? '\n' : '') + (first + i)
  return text
}

const CodeBlockText = React.memo(function CodeBlockText({ text, lines, tokens }: { text: string; lines: number; tokens?: ThemedToken[][] }) {
  return (
    <div style={{ contentVisibility: 'auto', height: `${lines * LINE_HEIGHT}px` }}>
      {tokens
        ? tokens.map((line, i) => (
          <React.Fragment key={i}>
            {line.map((token, j) => <span key={j} style={token.color ? { color: token.color } : undefined}>{token.content}</span>)}
            {'\n'}
          </React.Fragment>
        ))
        : text}
    </div>
  )
})

export interface LongCodeProps {
  /** As `shownLines` gives them */
  lines: readonly string[]
  startLine: number
  /** Indexes of the lines a link points at; -1 for none */
  focusFrom: number
  focusTo: number
  /** Shiki's name of the language */
  lang: string
  shikiTheme: string
  lineNumberColor: string
  borderColor: string
  backgroundColor: string
  /** Under the last line */
  note?: React.ReactNode
  onReady?: () => void
}

export function LongCode({ lines, startLine, focusFrom, focusTo, lang, shikiTheme, lineNumberColor, borderColor, backgroundColor, note, onReady }: LongCodeProps) {
  const rootRef = React.useRef<HTMLDivElement>(null)
  const codeRef = React.useRef<HTMLDivElement>(null)
  const focusRef = React.useRef<HTMLDivElement>(null)
  const markRef = React.useRef<HTMLDivElement>(null)
  const look = useCodeLook()
  const blocks = React.useMemo(() => codeBlocks(lines), [lines])
  const linesOf = (block: number) => Math.min(BLOCK_LINES, lines.length - block * BLOCK_LINES)
  const widest = React.useMemo(() => widestLine(lines), [lines])

  // Which blocks are near the window, and the tokens of those that were read. Only blocks near the window hold elements
  const [near, setNear] = React.useState<ReadonlySet<number>>(() => new Set())
  const tokensRef = React.useRef<ThemedToken[][][]>([])
  // An object, new each time: after a switch of the theme as many blocks are read as before, with other tokens
  const [tokensRead, setTokensRead] = React.useState({ blocks: 0 })

  React.useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !codeRef.current) return
    const elements = Array.from(codeRef.current.children)
    const indexes = new Map(elements.map((element, index) => [element, index]))
    const observer = new IntersectionObserver(entries => {
      setNear(current => {
        const next = new Set(current)
        for (const entry of entries) {
          const index = indexes.get(entry.target)
          if (index === undefined) continue
          if (entry.isIntersecting) next.add(index)
          else next.delete(index)
        }
        return next
      })
    }, { root: scrollBox(rootRef.current), rootMargin: COLOUR_MARGIN })
    for (const element of elements) observer.observe(element)
    return () => observer.disconnect()
  }, [blocks])

  const lastNear = near.size ? Math.max(...near) : 0
  const lastNearRef = React.useRef(lastNear)
  lastNearRef.current = lastNear
  const marked = focusFrom >= 0
  React.useEffect(() => {
    tokensRef.current = []
    setTokensRead({ blocks: 0 })
    if (lang === 'text' || lines.length > MAX_COLOURED_LINES) return
    const stop = new AbortController()
    void (async () => {
      try {
        // Measured after the first wait: when the theme was switched, the page has its new colours only then
        const highlighter = await getSingletonHighlighter({ langs: [lang], themes: [shikiTheme] })
        const colorReplacements = await readableCodeColors(shikiTheme, codeSurfaces([rootRef.current, markRef.current]))
        await tokenizeChunks(highlighter as never, lines, {
          lang,
          theme: shikiTheme,
          colorReplacements,
          chunkLines: BLOCK_LINES,
          maxLineLength: MAX_COLOURED_LINE,
          signal: stop.signal,
          onChunk: (index, tokens) => {
            tokensRef.current[index] = tokens
            // Drawn again when a block somebody looks at has its colours
            if (index <= lastNearRef.current) setTokensRead({ blocks: index + 1 })
          },
        })
      } catch (error) {
        console.warn(`Shiki highlighting failed for language "${lang}":`, error)
      }
    })()
    return () => stop.abort()
  }, [lines, lang, shikiTheme, look, marked])

  React.useEffect(() => {
    if (onReady) requestAnimationFrame(() => onReady())
  }, [onReady])

  React.useEffect(() => {
    if (focusFrom >= 0) focusRef.current?.scrollIntoView({ block: focusTo > focusFrom ? 'start' : 'center' })
  }, [focusFrom, focusTo, blocks])

  const row = 'font-mono text-[0.8125rem] whitespace-pre'
  return (
    <div ref={rootRef} className="relative min-h-full flex" data-long-code={blocks.length} data-coloured={tokensRead.blocks}>
      <div
        className={cn(row, 'sticky left-0 z-[1] shrink-0 select-none text-right pl-2 pr-6 py-4')}
        style={{ backgroundColor, borderRight: `1px solid ${borderColor}`, minWidth: '60px', color: lineNumberColor, lineHeight: `${LINE_HEIGHT}px`, width: `calc(${String(startLine + lines.length - 1).length}ch + 2rem)` }}
      >
        {blocks.map((_, block) => (
          <div key={block} style={{ contentVisibility: 'auto', height: `${linesOf(block) * LINE_HEIGHT}px` }}>
            {lineNumbers(startLine + block * BLOCK_LINES, linesOf(block))}
          </div>
        ))}
        {focusFrom >= 0 && (
          <div
            ref={focusRef}
            aria-current="location"
            data-focus-line={startLine + focusFrom}
            className="absolute inset-x-0 bg-accent/15 pr-6 font-semibold"
            style={{ color: 'var(--text-primary)', top: `calc(1rem + ${focusFrom * LINE_HEIGHT}px)`, height: `${(focusTo - focusFrom + 1) * LINE_HEIGHT}px` }}
          >
            {lineNumbers(startLine + focusFrom, focusTo - focusFrom + 1)}
          </div>
        )}
      </div>
      <div className="relative flex-1 min-w-0 p-4 overflow-x-auto">
        {focusFrom >= 0 && (
          <div
            ref={markRef}
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bg-accent/15"
            style={{ top: `calc(1rem + ${focusFrom * LINE_HEIGHT}px)`, height: `${(focusTo - focusFrom + 1) * LINE_HEIGHT}px` }}
          />
        )}
        <div ref={codeRef} className={cn(row, 'relative')} style={{ lineHeight: `${LINE_HEIGHT}px`, minWidth: `${widest}ch` }}>
          {blocks.map((text, block) => (
            <CodeBlockText
              key={block}
              text={text}
              lines={linesOf(block)}
              tokens={near.has(block) ? tokensRef.current[block] : undefined}
            />
          ))}
        </div>
        {note}
      </div>
    </div>
  )
}
