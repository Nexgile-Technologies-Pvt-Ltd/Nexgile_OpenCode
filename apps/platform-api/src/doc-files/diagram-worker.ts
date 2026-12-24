/**
 * Draws one Mermaid diagram after the other as a PNG (SGN-3), in a thread of its own that `diagrams.ts` ends when a
 * drawing takes too long. `beautiful-mermaid` makes the SVG, as in the web app, and resvg the picture. Neither opens a
 * connection: the web font the SVG asks for is taken out, and the fonts are files of the image.
 */
import { createRequire } from 'node:module'
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import { renderMermaidSVG } from 'beautiful-mermaid'
import { normalizeMermaidSource, withoutMermaidFontImports } from '@nexgile/shared/utils/mermaid-source'
import { fontBytes, type FontFile } from './fonts.ts'
import { eastAsianLanguage } from './scripts.ts'
import { withPlainColours } from './svg-colours.ts'

declare const self: Worker

const COLOURS = { bg: '#ffffff', fg: '#1f2937', line: '#6b7280', accent: '#374151', muted: '#4b5563', surface: '#f9fafb', border: '#9ca3af' } as const
const FONTS = ['sans', 'sansBold', 'arabic', 'japanese', 'chinese', 'emoji'] as const satisfies readonly FontFile[]
/** Pixels drawn for one of the diagram's own, so it stays sharp in print. */
const SCALE = 2
const MAX_SIDE = 4000

let ready: Promise<Uint8Array[]> | null = null
async function prepare(): Promise<Uint8Array[]> {
  await initWasm(Bun.file(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')).arrayBuffer())
  return Promise.all(FONTS.map(fontBytes))
}

async function draw(source: string): Promise<{ png: Uint8Array; width: number; height: number }> {
  const fonts = await (ready ??= prepare())
  // the first font that has a character draws it, and a Han character looks different in Chinese and in Japanese
  const [japanese, chinese] = [FONTS.indexOf('japanese'), FONTS.indexOf('chinese')]
  const fontBuffers = eastAsianLanguage(source) === 'zh' ? fonts.with(japanese, fonts[chinese]!).with(chinese, fonts[japanese]!) : fonts
  const svg = withPlainColours(withoutMermaidFontImports(renderMermaidSVG(normalizeMermaidSource(source), { ...COLOURS, font: 'Noto Sans', transparent: true })))
  const options = { font: { fontBuffers, defaultFontFamily: 'Noto Sans', sansSerifFamily: 'Noto Sans' }, background: 'white' }
  const size = new Resvg(svg, options)
  const { width, height } = size
  size.free()
  if (!(width > 0 && height > 0)) throw new Error('the diagram is empty')
  const image = new Resvg(svg, { ...options, fitTo: { mode: 'zoom', value: Math.min(SCALE, MAX_SIDE / Math.max(width, height)) } })
  const png = image.render().asPng()
  image.free()
  return { png, width, height }
}

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    self.postMessage(await draw(event.data))
  } catch {
    // the parser's words may quote the document
    self.postMessage(null)
  }
}
