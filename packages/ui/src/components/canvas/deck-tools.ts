/**
 * What the artifact tools (server side, `create_artifact` / `update_artifact`) use of the canvas:
 * the compiler, the deck rules (ART-33, #266), the design rules (ART-42, #275), slide-targeted
 * edits and the design system's deck theme (ART-32, #265). Pure: no React, no DOM, so the app's
 * main process can import it.
 */

export { compileCanvasSpec, CANVAS_THEMES, type CanvasTheme, type CompiledCanvas } from './canvas-spec'
export { checkDeck, deckCheckText, type DeckCheck, type DeckFinding } from './deck-rules'
export { measureDesignCanvas, designCheckText, type DesignRuleFinding } from './design-rules'
export { applyCanvasEdits, deckSlideIds, CanvasEditError, type CanvasEdit, type CanvasEditErrorCode } from './slide-edits'
export { canvasThemeFromArtifactTheme, hexColour } from './design-theme'
