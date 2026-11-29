/**
 * The artifact frame methods (WEB-02, WEB-13). The desktop sets the colour scheme of its
 * out-of-process artifact frames and keeps their form state through its main process (DevTools
 * emulation per frame). In the web the frames are on the frames origin (`host/frames.ts`), where a
 * page cannot set one frame's colour scheme: the frames keep the `data-theme`, `data-art-theme` and
 * `color-scheme` the viewer gives them, and a page's `prefers-color-scheme` follows the browser, not
 * the viewer's Show in light / dark (measured in Chromium by `e2e/dev-runner/frames.e2e.ts`; said in
 * `docs/cloud/features-in-the-browser.md`). Typed values are not kept across versions yet (ART-39
 * in the web is a follow-up): these answer as the artifact page does (`artifact-web.tsx`), nothing
 * set and no state kept, which the viewer handles.
 */
import type { WebHostMethods } from './types'

export const frameThemeMethods: WebHostMethods = () => ({
  setArtifactFrameTheme: async () => false,
  collectArtifactFrameFormState: async () => null,
  restoreArtifactFrameFormState: async () => null,
})
