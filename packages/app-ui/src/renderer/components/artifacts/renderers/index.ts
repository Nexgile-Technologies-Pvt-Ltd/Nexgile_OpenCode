/**
 * Every artifact renderer the app registers (ART-16 #249). Each type issue adds one import line
 * here for its registration module, which calls `registerArtifactRenderer(type, Component)` from
 * `@nexgile/ui/artifacts/registry`. Imported once by the renderer entry (main.tsx), so the viewer,
 * the side panel and the chat card all know the same types.
 *
 * A type with no line here shows the viewer's "Can't show this type" state with Download.
 */

import { registerArtifactRenderer } from '@nexgile/ui/artifacts/registry'
import { registerDocAndCodeRenderers } from '@nexgile/ui/artifacts/renderers/doc-and-code'
import { registerSlidesAndDataRenderers } from '@nexgile/ui/artifacts/renderers/slides-and-data'
import { registerSvgAndMermaidRenderers } from '@nexgile/ui/artifacts/renderers/svg-and-mermaid'
import { registerDesignRenderer } from '@nexgile/ui/artifacts/renderers/design'
import { registerSheetRenderer } from '@nexgile/ui/artifacts/renderers/sheet'
import { saveSheetCsv, saveSheetXlsx } from './sheet-files'
import { registerAppArtifactExporters } from '../artifact-exporters'
import { toast } from 'sonner'
import i18n from 'i18next'
import { HtmlArtifactRenderer } from './HtmlArtifactRenderer'
import { AppArtifactRenderer } from './AppArtifactRenderer'

registerDocAndCodeRenderers()
registerSvgAndMermaidRenderers()
// html (ART-18): the app's own PageFrame, so it lives here rather than in @nexgile/ui
registerArtifactRenderer('html', HtmlArtifactRenderer, { label: 'Page', extension: 'html' })
// app (ART-68): its built page in the same frame; Download gives the TSX
registerArtifactRenderer('app', AppArtifactRenderer, { label: 'App', extension: 'tsx' })
registerSlidesAndDataRenderers()
// Data dashboards follow write_artifact_data (ART-34): registered after the package's, so it wins
import { registerLiveDataRenderer } from './data-live'

registerLiveDataRenderer()
registerSheetRenderer({
  saveCsv: ({ fileName, text }) => saveSheetCsv(fileName, text),
  exportXlsx: ({ workspaceId, artifactId, version, content }) => saveSheetXlsx(workspaceId, artifactId, version, content),
  onExportRefused: (message) => toast.error(i18n.t('toast.exportFailed'), { description: message }),
})
registerDesignRenderer()
// Whiteboards (ART-50): the board's PDF button and the viewer's PNG / SVG / PDF exports
import { registerWhiteboardRenderer } from '@nexgile/ui/artifacts/renderers/whiteboard'
import { saveWhiteboardPdf } from './whiteboard-files'
import { isExportFormatAllowed } from '@nexgile/shared/artifacts/policy'
import { currentArtifactsPolicy } from '@/hooks/useArtifactsPolicy'

registerWhiteboardRenderer({
  savePdf: (board) => saveWhiteboardPdf(board),
  // ART-37: the board's own export buttons follow the organisation's export formats too
  exportAllowed: (format) => isExportFormatAllowed(currentArtifactsPolicy(), format),
})
// ART-36: every type's formats in the viewer's, card's and gallery's Export menus
registerAppArtifactExporters()
