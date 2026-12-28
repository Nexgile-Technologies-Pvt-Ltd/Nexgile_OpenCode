import { plainClassDiagram, plainEntityDiagram, plainFlowchart, unreadStatement } from './mermaid-flowchart.ts'
import { plainSequence, plainStates, unreadOfSequence, unreadOfStates } from './mermaid-sequence.ts'

const MERMAID_DIAGRAM_PREFIXES = [
  'graph ',
  'flowchart ',
  'sequenceDiagram',
  'classDiagram',
  'stateDiagram',
  'stateDiagram-v2',
  'erDiagram',
  'journey',
  'gantt',
  'pie',
  'mindmap',
  'timeline',
  'xychart',
  'xychart-beta',
]

/** Remove Mermaid YAML frontmatter (`--- ... ---`) from the start of a diagram. */
export function stripMermaidFrontmatter(code: string): string {
  const withoutBom = code.replace(/^\uFEFF/, '')
  const leadingWhitespace = withoutBom.match(/^\s*/)?.[0] ?? ''
  const candidate = withoutBom.slice(leadingWhitespace.length)
  const lines = candidate.split(/\r?\n/)

  if (lines[0]?.trim() !== '---') return code

  const endIndex = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (endIndex === -1) return code

  return lines.slice(endIndex + 1).join('\n').trimStart()
}

/**
 * Normalize Mermaid before handing it to the native renderer.
 * Frontmatter is metadata, and leading comments/directives should not control
 * diagram-type detection for renderers that route by the first meaningful line.
 */
export function normalizeMermaidSource(code: string): string {
  return plainStatements(diagramLines(code)).join('\n').trimStart()
}

/** The lines from the one that names the kind of diagram on. */
function diagramLines(code: string): string[] {
  const lines = stripMermaidFrontmatter(code).split(/\r?\n/)
  while (lines.length > 0) {
    const first = lines[0]?.trim() ?? ''
    if (first.length === 0 || first.startsWith('%%')) {
      lines.shift()
      continue
    }
    break
  }
  return lines
}

/** The first statement of a flowchart, a sequence or states that the renderer would leave out or cut without a word, or null; null for any other kind. */
export function unreadMermaidStatement(code: string): string | null {
  const lines = diagramLines(code)
  const kind = lines[0]?.trim() ?? ''
  if (/^(?:graph|flowchart)\b/i.test(kind)) return unreadStatement(flowchartStatements(lines))
  if (/^sequenceDiagram\b/.test(kind)) return unreadOfSequence(lines)
  if (/^stateDiagram\b/.test(kind)) return unreadOfStates(lines)
  return null
}

/** The lines with the links and names the renderer knows (`mermaid-flowchart.ts`). */
function plainStatements(lines: string[]): string[] {
  const kind = lines[0]?.trim() ?? ''
  if (/^(?:graph|flowchart)\b/i.test(kind)) return plainFlowchart(flowchartStatements(lines))
  if (/^classDiagram\b/.test(kind)) return plainClassDiagram(lines)
  if (/^erDiagram\b/.test(kind)) return plainEntityDiagram(lines)
  if (/^sequenceDiagram\b/.test(kind)) return plainSequence(lines)
  if (/^stateDiagram\b/.test(kind)) return plainStates(lines)
  return lines
}

/**
 * A flowchart's lines with one statement each: `graph TD; A-->B; B-->C`. Mermaid takes a semicolon for the end of a
 * statement; the renderer refuses the first line with one and draws only the first statement of any other. A semicolon in
 * a label (`A[wait; then go]`, `"…"`, `|…|`) stays.
 */
export function flowchartStatements(lines: string[]): string[] {
  if (!/^\s*(?:graph|flowchart)\b/i.test(lines[0] ?? '')) return lines
  return lines.flatMap(line => {
    if (!line.includes(';') || line.trim().startsWith('%%')) return [line]
    const statements = ['']
    let depth = 0
    let quoted = false
    let onArrow = false
    for (const char of line) {
      if (char === '"') quoted = !quoted
      else if (!quoted && char === '|') onArrow = !onArrow
      else if (!quoted && '[({'.includes(char)) depth++
      else if (!quoted && '])}'.includes(char)) depth = Math.max(0, depth - 1)
      if (char === ';' && !quoted && !onArrow && depth === 0) statements.push('')
      else statements[statements.length - 1] += char
    }
    const written = statements.filter(statement => statement.trim() !== '')
    return written.length > 0 ? written : [line.replaceAll(';', '')]
  })
}

export function getFirstMermaidDiagramLine(code: string): string | null {
  const first = normalizeMermaidSource(code).split(/\r?\n/)[0]?.trim()
  return first && first.length > 0 ? first : null
}

export function looksLikeMermaidSource(code: string): boolean {
  const firstMeaningful = getFirstMermaidDiagramLine(code)
  if (!firstMeaningful) return false
  return MERMAID_DIAGRAM_PREFIXES.some(prefix => firstMeaningful.startsWith(prefix))
}

/**
 * The renderer's SVG without its web-font `@import`s. beautiful-mermaid adds one for its font
 * (Google Fonts), which a chat or an artifact must not fetch: the app already has Inter, and
 * an artifact loads nothing from the network.
 */
export function withoutMermaidFontImports(svg: string): string {
  return svg.replace(/@import\s+url\(\s*(['"]?)[^)'"]*\1\s*\)\s*;?/gi, '')
}
