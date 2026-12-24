/**
 * The page the thumbnailer captures for an artifact (ART-28, #261), per type and colour scheme.
 * Pure and environment-free, so Electron main can build it next to the capture window.
 *
 * - `html`: none here; the page itself is captured in the sandboxed page host, as pages are.
 * - `svg`: the image on the paper.
 * - `slides` / `design`: the first slide or frame, drawn by the canvas renderer.
 * - `data`: the title, the first KPI row and the first chart, drawn by the chart renderer.
 * - `sheet`: the top-left cells of the first sheet, computed (the ART-43 `sheets` form, or `columns`/`rows`).
 * - `mermaid`: the diagram, drawn by the kit's Mermaid (`kit:mermaid.js`, inlined by the host).
 * - `whiteboard`: the title and its sticky notes and text (`nodes` as stored since ART-50, or `items`).
 *
 * Every page has a no-network CSP; the only script is the kit's Mermaid for `mermaid`.
 */

import type { ArtifactType } from '@nexgile/core/types'
import { compileCanvasSpec } from '../../canvas/canvas-spec'
import { renderFrameSvg } from '../../canvas/canvas-svg'
import { canvasFontCss } from '../../canvas/canvas-fonts'
import { renderChartSvg } from '../../charts/chart-svg'
import { ARTIFACT_COLOR_TOKENS, ARTIFACT_STATIC_TOKENS } from '@nexgile/shared/artifacts/design-tokens'
import { CHART_INK, CHART_PAPER, chartPalette } from '../../charts/chart-palette'
import { compileDataArtifact, dashboardRows, kpiUnitParts } from '../../charts/data-artifact'
import { columnLetter, computeSheetContent, formatCellValue, parseSheetContent, sheetExtent } from '@nexgile/shared/artifact-types/sheet'
import { parseWhiteboardContent } from '@nexgile/shared/artifact-types/whiteboard'
import { renderWhiteboardSvg, WHITEBOARD_PALETTES } from '../whiteboard/whiteboard-svg'

/** The page size a thumbnail is captured at (16:10, as page thumbnails). */
export const THUMBNAIL_PAGE = { width: 1000, height: 625 } as const

export type ThumbnailScheme = 'light' | 'dark'

const FONT = ARTIFACT_STATIC_TOKENS['font-text']!

export const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const svgDataUrl = (svg: string) => `data:image/svg+xml;base64,${typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(svg))) : Buffer.from(svg, 'utf8').toString('base64')}`

function page(body: string, scheme: ThumbnailScheme, options: { script?: string; css?: string } = {}): string {
  const paper = CHART_PAPER[scheme]
  const ink = CHART_INK[scheme]
  const csp = `default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src ${options.script ? "'unsafe-inline'" : "'none'"}`
  return `<!doctype html>
<html lang="en" style="color-scheme: ${scheme}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>
  html, body { margin: 0; width: ${THUMBNAIL_PAGE.width}px; height: ${THUMBNAIL_PAGE.height}px; overflow: hidden; background: ${paper}; color: ${ink.text}; font-family: ${FONT}; }
  * { box-sizing: border-box; }
  ${options.css ?? ''}
</style>
</head>
<body>${body}${options.script ? `\n${options.script}` : ''}</body>
</html>`
}

function centeredImage(src: string, background: string): string {
  return `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:${background}"><img src="${src}" alt="" style="max-width:100%;max-height:100%;display:block"></div>`
}

function canvasPage(content: string, kind: 'slides' | 'design', scheme: ThumbnailScheme): string {
  const canvas = compileCanvasSpec(JSON.parse(content), kind)
  const frame = canvas.frames[0]
  if (!frame) throw new Error('no frames')
  const fontFaceCss = canvasFontCss(canvas)
  const svg = renderFrameSvg(frame, { fontFamily: canvas.theme.fontFamily, palette: canvas.theme.palette, ...(fontFaceCss && { fontFaceCss }) })
  // The frame fills the width: a slide shows whole, a tall design frame shows its top
  return page(`<img src="${svgDataUrl(svg)}" alt="" style="display:block;width:100%;height:auto">`, scheme, { css: `body { background: ${frame.background ?? canvas.theme.background}; }` })
}

function dataPage(content: string, scheme: ThumbnailScheme): string {
  const data = compileDataArtifact(JSON.parse(content))
  const ink = CHART_INK[scheme]
  const paper = CHART_PAPER[scheme]
  const palette = chartPalette(scheme)
  const rows = dashboardRows(data.tiles)
  const kpis = rows.find(row => row[0]?.kind === 'kpi') ?? []
  const chart = data.tiles.find(tile => tile.kind === 'chart')
  const card = `border:1px solid ${ink.grid};border-radius:12px;padding:18px 20px`
  const kpiHtml = kpis
    .slice(0, 4)
    .map(tile => {
      if (tile.kind !== 'kpi') return ''
      // A currency sign leads and a magnitude joins the number, as the dashboard shows them; a word sits after
      const unit = tile.value === '—' ? { prefix: '', suffix: '', word: '' } : kpiUnitParts(tile.unit)
      return `<div style="${card};flex:1;min-width:0"><div style="font-size:17px;opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(tile.label)}</div><div style="font-size:40px;font-weight:600;margin-top:6px">${escapeHtml(`${unit.prefix}${tile.value}${unit.suffix}`)}${unit.word ? `<span style="font-size:18px;opacity:.7;margin-left:6px">${escapeHtml(unit.word)}</span>` : ''}</div></div>`
    })
    .join('')
  let chartHtml = ''
  if (chart?.kind === 'chart') {
    const height = kpis.length > 0 ? 330 : 480
    const render = renderChartSvg({ ...chart.spec, title: undefined }, { x: 0, y: 0, w: 920, h: height }, { fontFamily: FONT, fontSize: 15, textColor: ink.text, gridColor: ink.grid, palette, slicesFromPalette: true, ground: paper }, { legend: true })
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="920" height="${height}" viewBox="0 0 920 ${height}">${render.svg}</svg>`
    chartHtml = `<div style="${card};margin-top:16px">${chart.spec.title ? `<div style="font-size:19px;font-weight:600;margin-bottom:8px">${escapeHtml(chart.spec.title)}</div>` : ''}<img src="${svgDataUrl(svg)}" alt="" style="display:block;width:100%;height:auto"></div>`
  }
  const body = `<div style="padding:28px 40px"><div style="font-size:26px;font-weight:600;margin-bottom:18px">${escapeHtml(data.title)}</div>${kpiHtml ? `<div style="display:flex;gap:16px">${kpiHtml}</div>` : ''}${chartHtml}</div>`
  return page(body, scheme)
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Above this many cells a poster shows values as stored, and formulas without a stored value as written: computing the workbook is not worth a thumbnail. */
const SHEET_COMPUTE_MAX_CELLS = 10_000

/** The ART-43 form: the first sheet's top-left cells as the grid shows them, under its column letters. */
function sheetCellsTable(raw: unknown): { columns: Array<{ key: string; label: string }>; rows: string[][] } | undefined {
  if (!isObject(raw) || !Array.isArray(raw.sheets)) return undefined
  const parsed = parseSheetContent(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  const sheet = parsed.content.sheets[0]!
  const cellCount = parsed.content.sheets.reduce((n, tab) => n + Object.keys(tab.cells).length, 0)
  const computed = cellCount <= SHEET_COMPUTE_MAX_CELLS ? computeSheetContent(parsed.content).get(sheet.name) : undefined
  const extent = sheetExtent(sheet)
  const cols = Math.min(extent.cols, 7)
  const columns = Array.from({ length: cols }, (_, c) => ({ key: String(c), label: columnLetter(c) }))
  const rows = Array.from({ length: Math.min(extent.rows, 14) }, (_, r) =>
    columns.map((_, c) => {
      const key = `${columnLetter(c)}${r + 1}`
      const cell = sheet.cells[key]
      if (!computed && cell?.f !== undefined && cell.v === undefined) return `=${cell.f}`
      return formatCellValue(computed ? computed.get(key) : cell?.v, cell?.fmt, { currency: cell?.cur })
    }),
  )
  return { columns, rows }
}

function sheetPage(content: string, scheme: ThumbnailScheme): string {
  const raw = JSON.parse(content) as unknown
  const spec: Json = isObject(raw) ? (sheetCellsTable(raw) as unknown as Json | undefined) ?? raw : {}
  const columns = (Array.isArray(spec.columns) ? spec.columns : []).slice(0, 7).map((c, i) =>
    isObject(c) ? { key: String(c.key ?? i), label: String(c.label ?? c.key ?? '') } : { key: String(i), label: String(c) },
  )
  const rows = (Array.isArray(spec.rows) ? spec.rows : []).slice(0, 14)
  const cell = (row: unknown, key: string, index: number) => {
    const value = Array.isArray(row) ? row[index] : isObject(row) ? row[key] : undefined
    return value === undefined || value === null ? '' : typeof value === 'object' ? '' : String(value)
  }
  const ink = CHART_INK[scheme]
  const head = ARTIFACT_COLOR_TOKENS[scheme].well
  const td = `border:1px solid ${ink.grid};padding:7px 10px;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px`
  const html = `<table style="border-collapse:collapse;margin:0;table-layout:fixed">
<thead><tr><th style="${td};background:${head};width:44px"></th>${columns.map(c => `<th style="${td};background:${head};text-align:left;font-weight:600">${escapeHtml(c.label)}</th>`).join('')}</tr></thead>
<tbody>${rows.map((row, r) => `<tr><td style="${td};background:${head};text-align:center;opacity:.7">${r + 1}</td>${columns.map((c, i) => `<td style="${td}">${escapeHtml(cell(row, c.key, i))}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  return page(html, scheme)
}

function mermaidPage(content: string, scheme: ThumbnailScheme): string {
  const body = `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;padding:24px"><pre class="mermaid" style="margin:0">${escapeHtml(content)}</pre></div>`
  const script = `<script src="kit:mermaid.js"></script>
<script>try { mermaid.initialize({ startOnLoad: true, securityLevel: 'strict', theme: '${scheme === 'dark' ? 'dark' : 'default'}' }) } catch (e) {}</script>`
  return page(body, scheme, { script, css: '.mermaid svg { max-width: 100%; max-height: 577px; height: auto; }' })
}

/** Sticky notes: the paper leaning toward a chart colour, so they read apart in both schemes. */
const sticky = (scheme: ThumbnailScheme, i: number) =>
  `color-mix(in srgb, ${ARTIFACT_COLOR_TOKENS[scheme][`chart-${[4, 3, 6, 5, 7][i % 5]}` as 'chart-1']} 22%, ${ARTIFACT_COLOR_TOKENS[scheme].paper})`

function whiteboardPage(content: string, scheme: ThumbnailScheme): string {
  const raw = JSON.parse(content) as unknown
  const spec = isObject(raw) ? raw : {}
  // Stored boards have `nodes` (ART-50: `kind`); the agent's first form has `items` (`type`)
  const items = (Array.isArray(spec.items) ? spec.items : Array.isArray(spec.nodes) ? spec.nodes : []).filter(isObject)
  const stickies = items.filter(item => (item.type ?? item.kind) === 'sticky' || (item.type ?? item.kind) === 'text').slice(0, 12)
  const notes = stickies
    .map((item, i) => `<div style="background:${sticky(scheme, i)};border-radius:6px;padding:14px;font-size:17px;line-height:1.3;height:120px;overflow:hidden">${escapeHtml(String(item.text ?? item.label ?? ''))}</div>`)
    .join('')
  const title = typeof spec.title === 'string' ? `<div style="font-size:26px;font-weight:600;margin-bottom:18px">${escapeHtml(spec.title)}</div>` : ''
  return page(`<div style="padding:28px 40px">${title}<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px">${notes}</div></div>`, scheme)
}

/**
 * The page to capture for an artifact's content in `scheme`, or undefined when the type is not
 * captured here (`html` goes through the page host; `doc` and `code` cards are drawn live).
 * Throws when the content cannot be read; the card then keeps its placeholder.
 */
export function artifactThumbnailPage(type: ArtifactType, content: string, scheme: ThumbnailScheme): string | undefined {
  switch (type) {
    case 'svg':
      return page(centeredImage(svgDataUrl(content), CHART_PAPER[scheme]), scheme)
    case 'slides':
    case 'design':
      return canvasPage(content, type, scheme)
    case 'data':
      return dataPage(content, scheme)
    case 'sheet':
      return sheetPage(content, scheme)
    case 'mermaid':
      return mermaidPage(content, scheme)
    case 'whiteboard':
      return whiteboardPage(content, scheme)
    default:
      return undefined
  }
}

// ── The render check's pages ─────────────────────────────────────────────────

/**
 * A page that takes the window's width, for the render check (ART-20): the check pictures it at 390
 * and 1280 px, so it must lay out as the viewer does at that width, not as a 1000 px thumbnail.
 */
function checkPage(body: string, scheme: ThumbnailScheme, css = ''): string {
  const paper = CHART_PAPER[scheme]
  const ink = CHART_INK[scheme]
  return `<!doctype html>
<html lang="en" style="color-scheme: ${scheme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'none'">
<style>
  html, body { margin: 0; background: ${paper}; color: ${ink.text}; font-family: ${FONT}; }
  * { box-sizing: border-box; }
  ${css}
</style>
</head>
<body>${body}</body>
</html>`
}

/**
 * A dashboard as the viewer lays it out (DataArtifactRenderer): every tile in order, KPI cards in a
 * grid of at least 150 px a card (`kpiColumns`), each chart and table at the page's width. The old
 * check drew the gallery thumbnail (one KPI row in a fixed flex row, its labels cut with an
 * ellipsis, the first chart only), so at 390 px the labels were cut and the numbers ran out of their
 * cards while the check said nothing, and a problem lower on the dashboard was never pictured.
 */
function dataCheckPage(content: string, scheme: ThumbnailScheme): string {
  const data = compileDataArtifact(JSON.parse(content))
  const ink = CHART_INK[scheme]
  const paper = CHART_PAPER[scheme]
  const tokens = ARTIFACT_COLOR_TOKENS[scheme]
  const palette = chartPalette(scheme)
  const parts: string[] = []
  if (data.description) parts.push(`<p class="lead">${escapeHtml(data.description)}</p>`)
  for (const row of dashboardRows(data.tiles)) {
    const first = row[0]!
    if (first.kind === 'kpi') {
      const cards = row.map(tile => {
        if (tile.kind !== 'kpi') return ''
        const unit = tile.value === '—' ? { prefix: '', suffix: '', word: '' } : kpiUnitParts(tile.unit)
        return `<div class="card kpi"><div class="label">${escapeHtml(tile.label)}</div><div class="value"><span class="number">${escapeHtml(`${unit.prefix}${tile.value}${unit.suffix}`)}</span>${unit.word ? `<span class="word">${escapeHtml(unit.word)}</span>` : ''}</div>${tile.delta || tile.note ? `<div class="label">${escapeHtml([tile.delta, tile.note].filter(Boolean).join(' '))}</div>` : ''}</div>`
      })
      parts.push(`<div class="kpis">${cards.join('')}</div>`)
    } else if (first.kind === 'chart') {
      // Drawn for a wide and a narrow card, as the viewer draws a chart at its card's width: one
      // drawing scaled down to a phone made its axis text unreadably small
      const drawn = (w: number, h: number, size: string) => {
        const render = renderChartSvg({ ...first.spec, title: undefined }, { x: 0, y: 0, w, h }, { fontFamily: FONT, fontSize: 13, textColor: ink.text, gridColor: ink.grid, palette, slicesFromPalette: true, ground: paper }, { legend: true })
        return `<img class="${size}" src="${svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${render.svg}</svg>`)}" alt="">`
      }
      parts.push(`<div class="card">${first.spec.title ? `<div class="title">${escapeHtml(first.spec.title)}</div>` : ''}${drawn(920, 340, 'wide')}${drawn(330, 260, 'narrow')}</div>`)
    } else if (first.kind === 'table') {
      const { columns, rows } = first.table
      parts.push(`<div class="card scroll">${first.title ? `<div class="title">${escapeHtml(first.title)}</div>` : ''}<table><thead><tr>${columns.map(c => `<th>${escapeHtml(String(c))}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 12).map(r => `<tr>${r.map(v => `<td>${escapeHtml(String(v))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
    }
  }
  const css = `
  body { padding: 20px 16px; background: ${tokens.well}; }
  .lead { margin: 0 0 12px; font-size: 15px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 12px; }
  .card { background: ${paper}; border: 1px solid ${ink.grid}; border-radius: 8px; padding: 14px 16px; margin-bottom: 12px; min-width: 0; }
  .kpis .card { margin: 0; }
  .label { font-size: 13px; font-weight: 500; color: ${tokens['ink-muted']}; overflow-wrap: anywhere; }
  .value { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 6px; margin-top: 6px; color: ${tokens.ink}; }
  .number { font-size: 28px; line-height: 34px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .word { font-size: 14px; color: ${tokens['ink-muted']}; }
  .title { font-size: 15px; font-weight: 600; color: ${tokens.ink}; margin-bottom: 8px; }
  img { display: block; width: 100%; height: auto; }
  img.narrow { display: none; }
  @media (max-width: 640px) { img.wide { display: none; } img.narrow { display: block; } }
  .scroll { overflow-x: auto; }
  table { border-collapse: collapse; font-size: 13px; color: ${tokens.ink}; }
  th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid ${ink.grid}; white-space: nowrap; }`
  return checkPage(parts.join('\n'), scheme, css)
}

/**
 * A whiteboard drawn by the renderer its PNG, SVG and PDF use (`renderWhiteboardSvg`): its frames,
 * notes in their colours, shapes and connectors where the board has them, at the page's width as the
 * viewer's Fit shows it. The old check drew the gallery thumbnail (a grid of plain notes, no frames,
 * no connectors, other colours), so it said nothing of the board the person sees.
 */
function whiteboardCheckPage(content: string, scheme: ThumbnailScheme): string {
  const parsed = parseWhiteboardContent(JSON.parse(content))
  if (!parsed.ok) throw new Error(parsed.error)
  const { svg } = renderWhiteboardSvg(parsed.content, WHITEBOARD_PALETTES[scheme])
  return checkPage(`<img src="${svgDataUrl(svg)}" alt="">`, scheme, 'img { display: block; width: 100%; height: auto; }')
}

/**
 * The page the render check (ART-20) pictures for a type the app draws: a dashboard and a whiteboard
 * as the viewer shows them (above), any other type as its gallery thumbnail.
 */
export function artifactCheckPage(type: ArtifactType, content: string, scheme: ThumbnailScheme): string | undefined {
  if (type === 'data') return dataCheckPage(content, scheme)
  if (type === 'whiteboard') return whiteboardCheckPage(content, scheme)
  return artifactThumbnailPage(type, content, scheme)
}
