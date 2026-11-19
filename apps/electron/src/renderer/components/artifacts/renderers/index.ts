/**
 * Every artifact renderer the app registers (ART-16 #249). Each type issue adds one import line
 * here for its registration module, which calls `registerArtifactRenderer(type, Component)` from
 * `@nexgile/ui/artifacts/registry`. Imported once by the renderer entry (main.tsx), so the viewer,
 * the side panel and the chat card all know the same types.
 *
 * A type with no line here shows the viewer's "Can't show this type" state with Download.
 */

import { registerSlidesAndDataRenderers } from '@nexgile/ui/artifacts/renderers/slides-and-data'
import { registerSheetRenderer } from '@nexgile/ui/artifacts/renderers/sheet'
import { registerSheetExporters, saveSheetCsv, saveSheetXlsx } from './sheet-files'

registerSlidesAndDataRenderers()
registerSheetRenderer({
  saveCsv: ({ fileName, text }) => saveSheetCsv(fileName, text),
  exportXlsx: ({ workspaceId, artifactId, version, content }) => saveSheetXlsx(workspaceId, artifactId, version, content),
})
registerSheetExporters()
