/**
 * What `create_artifact` and `update_artifact` check in an artifact's content before they
 * store a version (ART-18, #251), so a broken diagram goes back to the agent instead of
 * into the store:
 *
 * - `mermaid`: drawn with the same renderer as the `mermaid_validate` tool and the chat
 *   (beautiful-mermaid, on the source without its front matter and leading comments).
 * - `svg`: one well-formed `<svg>` root element (`svg.ts`).
 * - Every other type passes here; its own rules are its issue's.
 *
 * Runs where the artifact tools run (the server). Model-facing messages, so English.
 */
import type { ArtifactType } from '@nexgile/core/types'
import { normalizeMermaidSource } from '@nexgile/session-tools-core'
import { checkSvg } from './svg.ts'

export type ArtifactContentCheck = { ok: true } | { ok: false; message: string }

/** Draws the diagram once; a diagram that does not draw comes back with the renderer's message. */
export async function checkMermaid(source: string): Promise<ArtifactContentCheck> {
  const code = normalizeMermaidSource(source)
  if (!code.trim()) return { ok: false, message: 'The Mermaid diagram is empty.' }
  try {
    const { renderMermaidSVG } = await import('beautiful-mermaid')
    renderMermaidSVG(code)
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, message: `The Mermaid diagram does not parse: ${message.split('\n')[0]?.trim() || 'unknown error'}. Check it with mermaid_validate and the syntax in ~/.nexgile/docs/mermaid.md.` }
  }
}

export async function validateArtifactContent(type: ArtifactType, content: string): Promise<ArtifactContentCheck> {
  switch (type) {
    case 'mermaid':
      return checkMermaid(content)
    case 'svg':
      return checkSvg(content)
    default:
      return { ok: true }
  }
}
