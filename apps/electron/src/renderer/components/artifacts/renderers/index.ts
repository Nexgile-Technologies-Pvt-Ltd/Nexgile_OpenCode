/**
 * Every artifact renderer the app registers (ART-16 #249). Each type issue adds one import line
 * here for its registration module, which calls `registerArtifactRenderer(type, Component)` from
 * `@nexgile/ui/artifacts/registry`. Imported once by the renderer entry (main.tsx), so the viewer,
 * the side panel and the chat card all know the same types.
 *
 * A type with no line here shows the viewer's "Can't show this type" state with Download.
 */

import { registerDocAndCodeRenderers } from '@nexgile/ui/artifacts/renderers/doc-and-code'
import { registerSlidesAndDataRenderers } from '@nexgile/ui/artifacts/renderers/slides-and-data'
import { registerSvgAndMermaidRenderers } from '@nexgile/ui/artifacts/renderers/svg-and-mermaid'

registerDocAndCodeRenderers()
registerSvgAndMermaidRenderers()
registerSlidesAndDataRenderers()
