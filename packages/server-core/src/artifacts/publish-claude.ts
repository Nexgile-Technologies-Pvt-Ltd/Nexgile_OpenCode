/**
 * Publish to Claude for every type that draws as a page (ART-41, #274): html, app (ART-74, #316),
 * doc, svg, mermaid, slides and data. Each is drawn to one standalone HTML page here, kit inlined and nothing loaded
 * from outside, then published through Claude Code's Artifact tool
 * (`@nexgile/shared/pages/claude-artifact`). The page:
 * - html: the offline page an HTML export writes (ART-36), its rows read-only;
 * - app: the same for its built page: the page its HTML export writes, byte for byte;
 * - doc: the document an HTML export writes;
 * - svg: the drawing, sanitised;
 * - mermaid: the diagram drawn to SVG by the desktop app;
 * - slides: each slide drawn to a picture by the desktop app, one after another;
 * - data: its KPIs as text, each chart drawn to SVG by the desktop app, its tables as tables.
 */

import type { ArtifactConfig } from '@nexgile/core/types'
import { isClaudePublishableType } from '@nexgile/shared/artifacts/bundle'
import { compileDataArtifact, withKpiUnit } from '@nexgile/shared/artifacts/data'
import { escapeHtml } from '@nexgile/shared/export'
import {
  ArtifactExportError,
  buildArtifactExportFiles,
  dataStore,
  offlineHtmlDocument,
  type ArtifactExportBuilders,
  type ArtifactExportFile,
  type ExportArtifactDeps,
} from './export'

const decoder = new TextDecoder()

/** A page of the parts, in the app's paper colours, light or dark as the viewer's system is. */
export function standalonePage(title: string, body: string, description?: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; --paper: #fbfaf7; --ink: #1d1d1b; --muted: #6b6a66; --rule: #e4e2dc; }
@media (prefers-color-scheme: dark) { :root { --paper: #1b1b1a; --ink: #ecebe7; --muted: #a3a29d; --rule: #34332f; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1100px; margin: 0 auto; padding: 32px 16px 48px; }
h1 { font-size: 1.6rem; margin: 0 0 4px; }
p.lede { color: var(--muted); margin: 0 0 24px; }
figure { margin: 0 0 24px; }
figure img, figure svg { display: block; width: 100%; height: auto; border: 1px solid var(--rule); border-radius: 8px; background: #fff; }
figcaption { color: var(--muted); font-size: 0.85rem; margin-top: 6px; }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 24px; }
.kpi { border: 1px solid var(--rule); border-radius: 8px; padding: 12px 14px; }
.kpi .label { color: var(--muted); font-size: 0.85rem; }
.kpi .value { font-size: 1.6rem; font-weight: 600; font-variant-numeric: tabular-nums; }
.table-wrap { overflow-x: auto; margin-bottom: 24px; }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
th, td { border-bottom: 1px solid var(--rule); padding: 6px 10px; text-align: left; }
th { font-weight: 600; }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
${description ? `<p class="lede">${escapeHtml(description)}</p>` : ''}
${body}
</main>
</body>
</html>
`
}

export const asText = (file: ArtifactExportFile) => decoder.decode(file.bytes)
export const asImage = (file: ArtifactExportFile, alt: string) => `<img src="data:${file.mime};base64,${Buffer.from(file.bytes).toString('base64')}" alt="${escapeHtml(alt)}">`

export function tableHtml(table: { columns: string[]; rows: (string | number)[][] }, caption?: string): string {
  const head = `<tr>${table.columns.map((c) => `<th scope="col">${escapeHtml(String(c))}</th>`).join('')}</tr>`
  const rows = table.rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(String(cell))}</td>`).join('')}</tr>`).join('')
  return `<div class="table-wrap"><table>${caption ? `<caption>${escapeHtml(caption)}</caption>` : ''}<thead>${head}</thead><tbody>${rows}</tbody></table></div>`
}

export interface StandaloneHtmlDeps extends Pick<ExportArtifactDeps, 'workspace' | 'service' | 'kit'> {
  builders?: ArtifactExportBuilders
}

/** One standalone HTML page of version `n` of `config` (whose content is `content`). */
export async function artifactStandaloneHtml(deps: StandaloneHtmlDeps, config: ArtifactConfig, n: number, content: string): Promise<string> {
  if (!isClaudePublishableType(config.type)) {
    throw new ArtifactExportError('format', `A ${config.type} artifact cannot be published to Claude; html, app, doc, svg, mermaid, slides and data can.`)
  }
  const source = { type: config.type, name: config.name, language: config.language, content }
  const builders: ArtifactExportBuilders = {
    store: () => dataStore(deps.workspace.rootPath, config.id),
    ...(deps.kit && { kit: deps.kit }),
    ...deps.builders,
  }
  switch (config.type) {
    // ART-74: an app's built page goes as its HTML export writes it (kit inlined, rows read-only)
    case 'html':
    case 'app':
      return deps.builders?.offlineHtml ? deps.builders.offlineHtml() : offlineHtmlDocument(deps, config, n)
    case 'doc': {
      const [file] = await buildArtifactExportFiles(source, 'html', builders)
      return asText(file!)
    }
    case 'svg':
    case 'mermaid': {
      const [file] = await buildArtifactExportFiles(source, 'svg', builders)
      return standalonePage(config.name, `<figure>${asText(file!)}</figure>`, config.description)
    }
    case 'slides': {
      const files = await buildArtifactExportFiles(source, 'png', builders)
      const slides = files.map((file, i) => `<figure>${asImage(file, file.words || `Slide ${i + 1}`)}<figcaption>Slide ${i + 1} of ${files.length}</figcaption></figure>`)
      return standalonePage(config.name, slides.join('\n'), config.description)
    }
    case 'data': {
      let compiled
      try {
        compiled = compileDataArtifact(JSON.parse(content) as unknown, config.name, await builders.store?.() as never)
      } catch (error) {
        throw new ArtifactExportError('invalid', `The dashboard cannot be read: ${error instanceof Error ? error.message : String(error)}`)
      }
      const kpis = compiled.tiles.flatMap((tile) => (tile.kind === 'kpi'
        ? [`<div class="kpi"><div class="label">${escapeHtml(tile.label)}</div><div class="value">${escapeHtml(withKpiUnit(tile.value, tile.unit))}</div>${tile.delta ? `<div class="label">${escapeHtml(tile.delta)}</div>` : ''}</div>`]
        : []))
      const hasCharts = compiled.tiles.some((tile) => tile.kind === 'chart')
      const charts = hasCharts ? (await buildArtifactExportFiles(source, 'svg', builders)).map((file) => `<figure>${asText(file)}</figure>`) : []
      const tables = compiled.tiles.flatMap((tile) => (tile.kind === 'table' ? [tableHtml(tile.table, tile.title)] : []))
      const body = [kpis.length > 0 ? `<div class="kpis">${kpis.join('')}</div>` : '', ...charts, ...tables].filter(Boolean).join('\n')
      return standalonePage(compiled.title || config.name, body, compiled.description ?? config.description)
    }
    default:
      throw new ArtifactExportError('format', `A ${config.type} artifact cannot be published to Claude.`)
  }
}
