/**
 * Highlighting a `code` artifact without holding up the page (ART-17, #250): the source is
 * split into chunks of `CODE_CHUNK_LINES` lines and tokenized one chunk at a time, each
 * continuing from the grammar state the last one ended in (Shiki's `getLastGrammarState`),
 * so a comment or string that spans chunks reads the same as in one pass, and no task runs
 * long on a 2,000-line file (about 5 ms a chunk of 20 lines). The renderer draws plain text
 * until a chunk's tokens arrive. The first chunk of a language also loads its grammar
 * (about 100 ms once, right after the file opens), never while the reader scrolls.
 */
import { bundledLanguages, createHighlighter, type Highlighter, type ThemedToken } from 'shiki'

export const CODE_CHUNK_LINES = 20

export type CodeTheme = 'github-light' | 'github-dark'

export const codeThemeFor = (theme: 'light' | 'dark'): CodeTheme => (theme === 'dark' ? 'github-dark' : 'github-light')

/** The source's lines; a final newline does not make an empty last line. */
export function splitCodeLines(content: string): string[] {
  const text = content.replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Shiki's name for `language` (it knows the common aliases), or `text` when it has none. */
export function shikiLanguageOf(language: string | undefined | null): string {
  const key = (language ?? '').trim().toLowerCase().replace(/^\./, '')
  if (key === 'c#') return 'csharp'
  if (key === 'c++') return 'cpp'
  if (key === 'f#') return 'fsharp'
  if (key === 'dockerfile' || key === 'docker') return 'docker'
  return key && key in bundledLanguages ? key : 'text'
}

let highlighter: Promise<Highlighter> | null = null

/** One highlighter for every code artifact, with the language loaded. */
export async function codeHighlighter(lang: string): Promise<Highlighter> {
  highlighter ??= createHighlighter({ themes: ['github-light', 'github-dark'], langs: [] })
  const hl = await highlighter
  if (lang !== 'text' && !hl.getLoadedLanguages().includes(lang)) await hl.loadLanguage(lang as never)
  return hl
}

export interface TokenizeChunksOptions {
  lang: string
  /** A theme the highlighter has loaded. */
  theme: string
  chunkLines?: number
  /** A longer line stays plain (a minified file is one line of megabytes). */
  maxLineLength?: number
  /** Called with each chunk's tokens, in order. */
  onChunk: (index: number, tokens: ThemedToken[][]) => void
  /** Stops between chunks. */
  signal?: AbortSignal
  /** How to wait between chunks; the next macrotask by default. */
  yieldBetween?: () => Promise<void>
}

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** Tokenizes `lines` chunk by chunk, giving the page a turn between chunks. */
export async function tokenizeChunks(hl: Highlighter, lines: readonly string[], options: TokenizeChunksOptions): Promise<void> {
  const size = options.chunkLines ?? CODE_CHUNK_LINES
  const wait = options.yieldBetween ?? nextTask
  let state: ReturnType<Highlighter['getLastGrammarState']> | undefined
  for (let start = 0, index = 0; start < lines.length; start += size, index++) {
    if (options.signal?.aborted) return
    const text = lines.slice(start, start + size).join('\n')
    const tokens = hl.codeToTokensBase(text, { lang: options.lang as never, theme: options.theme as never, grammarState: state, ...(options.maxLineLength ? { tokenizeMaxLineLength: options.maxLineLength } : {}) })
    state = options.lang === 'text' ? undefined : hl.getLastGrammarState(tokens)
    options.onChunk(index, tokens)
    if (start + size < lines.length) await wait()
  }
}

type Rgb = [number, number, number]

function parseHex(color: string): Rgb | null {
  const hex = color.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(hex)) return [0, 1, 2].map(i => Number.parseInt(hex[i]! + hex[i]!, 16)) as Rgb
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return [0, 2, 4].map(i => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb
  return null
}

function parseColor(color: string): Rgb | null {
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(color.trim())
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : parseHex(color)
}

const luminance = ([r, g, b]: Rgb) => {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4) }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

const toHex = (rgb: Rgb) => `#${rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`

/**
 * A token colour readable on `background` (WCAG AA, 4.5:1 for 13 px code): the theme's own
 * colour when it already is, else that colour moved toward black or white, in small steps,
 * until it is. Keeps the hue, so the highlighting still means the same.
 */
export function readableTokenColor(color: string, background: string, ratio = 4.5): string {
  const fg = parseColor(color)
  const bg = parseColor(background)
  if (!fg || !bg || contrastRatio(fg, bg) >= ratio) return color
  const target: Rgb = luminance(bg) > 0.5 ? [0, 0, 0] : [255, 255, 255]
  for (let step = 1; step <= 20; step++) {
    const t = step / 20
    const mixed: Rgb = [0, 1, 2].map(i => fg[i]! + (target[i]! - fg[i]!) * t) as Rgb
    if (contrastRatio(mixed, bg) >= ratio) return toHex(mixed)
  }
  return toHex(target)
}
