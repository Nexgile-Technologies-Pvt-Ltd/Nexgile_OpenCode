/**
 * Make a clickable design and Make slides out of an open document (KNW-5). Both open the agent's drawer on a new chat with the request filled
 * in, which the person reads, adds to and sends; the editor tells the drawer which document it is. With the caret in a requirement, the
 * request names it.
 */
import type { EditorState } from '@tiptap/pm/state'
import { DRAWINGS_LIMITS, type DrawingKind } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import type { SpecDocumentContext } from '../editor/registries'
import { anchorAt } from '../sources/source-marks'
import { placesIn } from '../sources/useRequirementSources'
import { askForDrawing, drawingAgentOn } from './ask-agent'
import { DRAWN_KINDS } from './model'

/** Who may edit the document may have a drawing of it made; that its text is approved, and closed, is no matter for a drawing. */
export function mayDraw(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind' | 'allowed' | 'shared' | 'locked'>, agentOn: (orgId: string) => boolean = drawingAgentOn): boolean {
  return DRAWN_KINDS.includes(ctx.kind) && !ctx.shared && (ctx.allowed.includes('document.edit') || (ctx.locked === true && ctx.allowed.includes('suggestion.decide'))) && agentOn(ctx.orgId)
}

/** The requirement that the caret is in, by the number that the text gives it; null outside of one. */
export function requirementAtCaret(state: EditorState, kind: string): string | null {
  const placed = placesIn({ state }, kind)
  const at = anchorAt(placed, state.selection.from)
  if (at === null) return null
  const around = placed.findLast(({ anchor }) => anchor.kind === 'requirement' && anchor.line <= at.line && at.line <= anchor.endLine)
  return around && !around.anchor.repeated ? around.anchor.id : null
}

export function makeFromDocument(ctx: SpecDocumentContext, kind: DrawingKind): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  const requirement = kind === 'clickable' && ctx.editor && !ctx.editor.isDestroyed ? requirementAtCaret(ctx.editor.state, ctx.kind) : null
  const request =
    kind === 'slides' ? i18n.t('specs.drawings.ask.makeSlides', { max: DRAWINGS_LIMITS.slides }) : requirement === null ? i18n.t('specs.drawings.ask.make') : i18n.t('specs.drawings.ask.makeRequirement', { requirement })
  void askForDrawing({ orgId: ctx.orgId, projectId: ctx.projectId, request, from })
}
