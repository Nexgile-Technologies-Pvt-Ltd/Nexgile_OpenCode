/**
 * "Make something new" (ART-29, #262): a tile's Start opens a chat whose first message carries the
 * type the person picked (`SendMessageOptions.artifactType`). The server adds this note to that
 * turn's context (model-facing, not stored or shown): the agent reads the type's guide with
 * `create_artifact { type }` (the quickstart: nothing is made) and then makes the artifact.
 *
 * ART-58 (#295): a Start can also name a template (the gallery's Templates, always an html page) and
 * a design style (the dialog's Style row). The note then has the agent read that template, and the
 * style's card, first, and make the artifact in that style. Unknown names are dropped.
 */

import { isArtifactType, type ArtifactType } from '@nexgile/core/types'
import { getDesignStyle, type DesignStyleId } from './design-styles.ts'
import { getDesignTemplate } from './design-templates.ts'

export interface QuickstartChoice {
  /** A template id (`DESIGN_TEMPLATES`) */
  template?: unknown
  /** A design style id or name (`DESIGN_STYLES`) */
  style?: unknown
}

/** The template a Start named, when it is one (its id). */
export function parseQuickstartTemplate(value: unknown): string | null {
  return typeof value === 'string' ? getDesignTemplate(value)?.id ?? null : null
}

/** The style a Start named, when it is one (its id). */
export function parseQuickstartStyle(value: unknown): DesignStyleId | null {
  return typeof value === 'string' && value.trim() ? getDesignStyle(value)?.id ?? null : null
}

/** The types a design style applies to (the Style row of the Start dialog). */
export const STYLED_TYPES: ReadonlySet<ArtifactType> = new Set(['slides', 'design', 'data', 'html'])

/** How the style is applied in each type's content. */
function styleLine(type: ArtifactType, style: DesignStyleId): string {
  switch (type) {
    case 'slides':
    case 'design':
      return `Draw it in the "${style}" design style: set the content's "theme" to "${style}" (or "${style}-dark" for a dark ${type === 'slides' ? 'deck' : 'design'}).`
    case 'data':
      return `Draw it in the "${style}" design style: set the dashboard's "style" to "${style}".`
    default:
      return `Draw it in the "${style}" design style: call create_artifact with type "html" and style "${style}" for its card, and link kit:styles/${style}.css (in place of any other style link).`
  }
}

/** The type a message was started with, when it is a real type (anything else is dropped). */
export function parseQuickstartType(value: unknown): ArtifactType | null {
  return isArtifactType(value) ? value : null
}

/** The turn's note for a tile's Start, or null without a valid type. */
export function artifactQuickstartTurnNote(value: unknown, choice: QuickstartChoice = {}): string | null {
  const template = parseQuickstartTemplate(choice.template)
  // A template is a page: the start is an html artifact whatever type came with it
  const type = template ? 'html' : parseQuickstartType(value)
  if (!type) return null
  const style = STYLED_TYPES.has(type) ? parseQuickstartStyle(choice.style) : null
  const lines = ['<system-reminder>', `<artifact_quickstart type="${type}"${template ? ` template="${template}"` : ''}${style ? ` style="${style}"` : ''} />`]
  if (template) {
    lines.push(
      `The person started this chat from the "${template}" template of the Artifacts gallery: they want one html page made from that template, about what they wrote.`,
      `First call create_artifact with only type "html" and template "${template}" (nothing is made; the template's source comes back), then make the page from it with create_artifact, type "html".`,
    )
  } else {
    lines.push(
      `The person started this chat from the "${type}" tile of Make something new: they want one ${type} artifact about what they wrote.`,
      `First call create_artifact with only type "${type}" (nothing is made; the type's guide comes back), then make the artifact with create_artifact, type "${type}".`,
    )
  }
  if (STYLED_TYPES.has(type)) lines.push(style ? `${styleLine(type, style)} The person chose it, so keep it.` : 'Choose the design style from the subject and the audience.')
  lines.push('</system-reminder>')
  return lines.join('\n')
}
