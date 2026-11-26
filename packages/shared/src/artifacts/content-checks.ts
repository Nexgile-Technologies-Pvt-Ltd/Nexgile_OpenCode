/**
 * What `create_artifact` and `update_artifact` check in an artifact's content before they
 * store a version (ART-18, #251), so a broken diagram goes back to the agent instead of
 * into the store:
 *
 * - `mermaid`: drawn with the same renderer as the `mermaid_validate` tool and the chat
 *   (beautiful-mermaid, on the source without its front matter and leading comments).
 * - `svg`: one well-formed `<svg>` root element (`svg.ts`).
 * - `data`: JSON that compiles as a dashboard (`data.ts`, ART-34): tiles, tables and the bindings
 *   between them. The Dashboard rules (`checkDashboard`) are advice for the result, not a refusal.
 * - `sheet`: JSON in the sheet format (`artifact-types/sheet`, ART-43): A1 cell keys, unique sheet
 *   names, formulas that parse. A formula's computed error (`#DIV/0!`, a circular reference) is the
 *   sheet's to show, not a refusal.
 * - `design`: canvas JSON (ART-42): `frames`, each an object with a unique id, or one frame's
 *   `elements`. The design rules (text size, safe area, contrast) are the viewer's findings.
 * - `whiteboard`: `{ nodes, edges }` (or the guide's `items` form) with unique ids, edges between
 *   nodes on the board and frames that exist (ART-50, `artifact-types/whiteboard`).
 * - `app`: one TSX module within 300 KB, with a default export and a design style the kit has
 *   (`app-source.ts`, ART-67). Its syntax and imports are checked where it is saved, by compiling it
 *   (server-core `artifacts/app-build.ts`), which gives each error's line and column.
 * - Every other type passes here; its own rules are its issue's.
 *
 * Runs where the artifact tools run (the server). Model-facing messages, so English.
 */
import type { ArtifactType } from '@nexgile/core/types'
import { normalizeMermaidSource, reservedFlowchartNode } from '@nexgile/session-tools-core'
import { checkSvg } from './svg.ts'
import { compileDataArtifact } from './data.ts'
import { parseFormula, parseSheetContent } from '../artifact-types/sheet/index.ts'
import { parseDesignContent } from '../artifact-types/design/index.ts'
import { parseWhiteboardContent } from '../artifact-types/whiteboard/whiteboard.ts'
import { checkAppSource } from './app-source.ts'

export type ArtifactContentCheck = { ok: true } | { ok: false; message: string }

/** Draws the diagram once; a diagram that does not draw comes back with the renderer's message. */
/** Mermaid diagram types that exist but that the app's renderer (beautiful-mermaid) does not draw. */
export const UNDRAWN_MERMAID_TYPES: readonly string[] = ['gantt', 'timeline', 'journey', 'pie', 'mindmap', 'quadrantChart', 'gitGraph', 'requirementDiagram', 'sankey-beta', 'block-beta', 'packet-beta', 'architecture-beta', 'kanban', 'radar-beta', 'treemap-beta', 'C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment', 'zenuml']

/** Whether the source is a real Mermaid type the app does not draw (gantt, pie, timeline…). */
export function isUndrawnMermaidType(code: string): boolean {
  const first = code.trimStart().split(/\s/, 1)[0] ?? ''
  return UNDRAWN_MERMAID_TYPES.includes(first)
}

/**
 * A flowchart line that ends in an arrow with nothing to point at (`A -->`, `A -- label -->`,
 * `A -->|label|`). The renderer draws it as the node alone, so a missing connection is silent;
 * Mermaid itself refuses it.
 */
export function danglingFlowchartEdge(code: string): { line: number; text: string } | undefined {
  const lines = code.split('\n')
  const first = lines.findIndex(line => line.trim() !== '' && !line.trim().startsWith('%%'))
  if (first < 0 || !/^(flowchart|graph)\b/i.test(lines[first]!.trim())) return undefined
  for (let i = first + 1; i < lines.length; i++) {
    const text = lines[i]!.replace(/%%.*$/, '').trim().replace(/;+$/, '').trim()
    if (/^\S.*?\s*(?:<?-{2,}[->xo]?|<?={2,}[=>xo]?|<?-\.+-[>xo]?)\s*(?:\|[^|]*\|)?$/.test(text)) return { line: i + 1, text }
  }
  return undefined
}

export async function checkMermaid(source: string): Promise<ArtifactContentCheck> {
  const code = normalizeMermaidSource(source)
  if (!code.trim()) return { ok: false, message: 'The Mermaid diagram is empty.' }
  const dangling = danglingFlowchartEdge(code)
  if (dangling) {
    return { ok: false, message: `The Mermaid diagram does not parse: line ${dangling.line} ("${dangling.text}") ends in an arrow with no node after it. Name the node it points to, or remove the arrow.` }
  }
  const reserved = reservedFlowchartNode(code)
  if (reserved) {
    return { ok: false, message: `The Mermaid diagram does not parse in Mermaid itself: line ${reserved.line} ("${reserved.text}") names a node \`end\`, a word Mermaid keeps for closing a subgraph, so its SVG and PNG exports fail. Name the node another way (done, End).` }
  }
  try {
    const { renderMermaidSVG } = await import('beautiful-mermaid')
    renderMermaidSVG(code)
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (isUndrawnMermaidType(code)) {
      return { ok: false, message: `The app does not draw this Mermaid diagram type (${message.split('\n')[0]?.trim()}). It draws flowchart (graph), sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram and xychart-beta: use one of those (a schedule as a flowchart LR of phases with dates in the labels).` }
    }
    return { ok: false, message: `The Mermaid diagram does not parse: ${message.split('\n')[0]?.trim() || 'unknown error'}. Check it with mermaid_validate and the syntax in ~/.nexgile-opencode/docs/mermaid.md.` }
  }
}

/** Compiles a `data` artifact; one that does not compile comes back with the path and the problem. */
export function checkDataArtifact(content: string): ArtifactContentCheck {
  let raw: unknown
  try {
    raw = JSON.parse(content)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, message: `The data artifact is not valid JSON: ${message}. Write it in the format in ~/.nexgile-opencode/docs/artifact-types/data.md.` }
  }
  try {
    compileDataArtifact(raw)
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, message: `The data artifact does not compile: ${message}. See the format in ~/.nexgile-opencode/docs/artifact-types/data.md.` }
  }
}

/** Reads a `sheet` artifact; one that does not read comes back with the path and the problem. */
export function checkSheetArtifact(content: string): ArtifactContentCheck {
  const parsed = parseSheetContent(content)
  if (!parsed.ok) {
    return { ok: false, message: `The sheet is not in the sheet format: ${parsed.error}. See ~/.nexgile-opencode/docs/artifact-types/sheet.md.` }
  }
  for (const sheet of parsed.content.sheets) {
    for (const [key, cell] of Object.entries(sheet.cells)) {
      if (cell.f === undefined) continue
      const expr = parseFormula(cell.f)
      if (expr instanceof Error) {
        return { ok: false, message: `The formula in ${sheet.name}!${key} (=${cell.f}) does not parse: ${expr.message}.` }
      }
    }
  }
  return { ok: true }
}

/** Reads a `design` artifact; one that does not read comes back with the problem. */
export function checkDesignArtifact(content: string): ArtifactContentCheck {
  const parsed = parseDesignContent(content)
  return parsed.ok ? { ok: true } : { ok: false, message: `The design is not in the design format: ${parsed.error}. See ~/.nexgile-opencode/docs/artifact-types/design.md.` }
}

/** Reads a `whiteboard` artifact (either form the guide gives); one that does not read comes back with the problem. */
export function checkWhiteboardArtifact(content: string): ArtifactContentCheck {
  const parsed = parseWhiteboardContent(content)
  return parsed.ok ? { ok: true } : { ok: false, message: `The board is not in the whiteboard format: ${parsed.error}. See ~/.nexgile-opencode/docs/artifact-types/whiteboard.md.` }
}

export async function validateArtifactContent(type: ArtifactType, content: string): Promise<ArtifactContentCheck> {
  switch (type) {
    case 'mermaid':
      return checkMermaid(content)
    case 'svg':
      return checkSvg(content)
    case 'data':
      return checkDataArtifact(content)
    case 'sheet':
      return checkSheetArtifact(content)
    case 'design':
      return checkDesignArtifact(content)
    case 'whiteboard':
      return checkWhiteboardArtifact(content)
    case 'app':
      return checkAppSource(content)
    default:
      return { ok: true }
  }
}
