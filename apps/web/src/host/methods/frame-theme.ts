/**
 * The artifact frame methods (WEB-02, placeholders until WEB-13): the desktop sets the colour
 * scheme of out-of-process artifact frames and keeps their form state through its main process.
 * The web app's frames come with WEB-13; until then these answer as the artifact page does
 * (`artifact-web.tsx`): nothing set, no state kept.
 */
import type { WebHostMethods } from './types'

export const frameThemeMethods: WebHostMethods = () => ({
  setArtifactFrameTheme: async () => false,
  collectArtifactFrameFormState: async () => null,
  restoreArtifactFrameFormState: async () => null,
})
