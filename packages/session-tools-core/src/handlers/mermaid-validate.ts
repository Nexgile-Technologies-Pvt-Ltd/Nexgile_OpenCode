/**
 * Mermaid Validate Handler
 *
 * Validates Mermaid diagram syntax using beautiful-mermaid renderer.
 * No DOM required - works identically in Claude and Codex.
 */

import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { renderMermaidSVG } from 'beautiful-mermaid';
import { normalizeMermaidSource, reservedFlowchartNode } from '../validation.ts';

/** What the app draws, for a diagram whose type it does not (gantt, pie, timeline…). */
/** Mermaid types that exist but the renderer does not draw (as `UNDRAWN_MERMAID_TYPES` in shared's content checks). */
const UNDRAWN_TYPES: readonly string[] = ['gantt', 'timeline', 'journey', 'pie', 'mindmap', 'quadrantChart', 'gitGraph', 'requirementDiagram', 'sankey-beta', 'block-beta', 'packet-beta', 'architecture-beta', 'kanban', 'radar-beta', 'treemap-beta', 'C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment', 'zenuml']

export const UNSUPPORTED_TYPE_SUGGESTION = 'The app draws only flowchart (graph), sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram and xychart-beta. This type is not drawn anywhere in the app: use one of those (a schedule as a flowchart LR of phases with dates in the labels, or a table), not this type.'

/**
 * ART-62 (#304): a live run validated the flowchart the person asked for, then answered with a
 * Mermaid block in chat instead of the diagram artifact. The result says what comes next.
 */
export const VALID_MESSAGE = 'Diagram syntax is valid. A diagram the person asked for is a `mermaid` artifact: make it with `create_artifact` (when offered); a ```mermaid block in chat only illustrates an answer.';

/** The words for a flowchart node named `end`, which Mermaid (and so the exports) refuses. */
export const RESERVED_END_MESSAGE = (at: { line: number; text: string }) =>
  `Line ${at.line} ("${at.text}") names a node \`end\`, a word Mermaid keeps for closing a subgraph, so the diagram's SVG and PNG exports fail. Name the node another way (done, End).`;

export interface MermaidValidateArgs {
  code: string;
  render?: boolean;
}

/**
 * Handle the mermaid_validate tool call.
 *
 * Uses renderMermaidSVG from beautiful-mermaid to validate the same diagram
 * families the renderer accepts, including xychart-beta. YAML frontmatter is
 * stripped before validation because it is metadata rather than diagram syntax.
 * If rendering succeeds, the diagram is valid. If rendering throws, returns the
 * error message.
 */
export async function handleMermaidValidate(
  _ctx: SessionToolContext,
  args: MermaidValidateArgs
): Promise<ToolResult> {
  const { code } = args;

  const reserved = reservedFlowchartNode(normalizeMermaidSource(code));
  if (reserved) {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          valid: false,
          error: RESERVED_END_MESSAGE(reserved),
          suggestion: 'Name the node another way (done, End, closed).',
        }, null, 2),
      }],
      isError: true,
    };
  }

  try {
    // renderMermaidSVG throws if syntax/layout is invalid. Use the renderer path
    // rather than parseMermaid(), which only understands flowchart/state syntax.
    renderMermaidSVG(normalizeMermaidSource(code));

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          valid: true,
          message: VALID_MESSAGE,
        }, null, 2),
      }],
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown parse error';

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          valid: false,
          error: errorMessage,
          suggestion: UNDRAWN_TYPES.includes(normalizeMermaidSource(code).split(/\s/, 1)[0] ?? '')
            ? UNSUPPORTED_TYPE_SUGGESTION
            : 'Check the syntax against ~/.nexgile-opencode/docs/mermaid.md',
        }, null, 2),
      }],
      isError: true,
    };
  }
}
