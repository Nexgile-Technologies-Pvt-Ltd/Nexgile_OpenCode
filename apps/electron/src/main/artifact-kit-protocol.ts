/**
 * The read-only `kit:` protocol (ART-09, #242): artifact frames (Pages, inline HTML visuals) load the
 * bundled kit by name, `<script src="kit:chart.js">` or `<link rel="stylesheet" href="kit:fonts/fraunces.css">`,
 * with nothing fetched from the network.
 *
 * - Only files the kit's `manifest.json` lists resolve, by their exact safe path: `kit:../../main.js`, an
 *   absolute path, a backslash or an encoded segment names nothing (`resolveKitRequest`).
 * - Every file is checked against the manifest's sha256 before it is served (`createArtifactKitStore`); a
 *   changed file is refused, logged in the main log, and a script answers with a `console.error` that names
 *   the file, so the frame's own console says why the library is missing.
 * - A kit stylesheet is served self-contained, its fonts as `data:` URIs (`kitStylesheetText`), so a page's
 *   fonts need no second request; a font named directly (`url(kit:fonts/x.woff2)`) is served with
 *   `Access-Control-Allow-Origin: *` for the frame's opaque origin.
 * - GET only; nothing is ever written.
 *
 * Where the kit is: `<resources>/artifact-kit` (`bundledArtifactKitStore`). `NEXGILE_ARTIFACT_KIT_DIR`
 * points it at another copy, for the e2e test that tampers with a file. The renderer's CSP allows `kit:`
 * for scripts, styles and fonts (renderer/index.html), which srcdoc frames inherit.
 */
import { protocol, type CustomScheme } from 'electron'
import { ARTIFACT_KIT_PROTOCOL } from '@nexgile/shared/artifacts/kit-catalog'
import { bundledArtifactKitStore } from '@nexgile/shared/artifacts/kit'
import { answerKitRequest } from './artifact-kit-request'
import { mainLog } from './logger'

/** Registered with the app's other privileged schemes, before the app is ready. */
export const ARTIFACT_KIT_SCHEME_PRIVILEGES: CustomScheme = {
  scheme: ARTIFACT_KIT_PROTOCOL,
  privileges: {
    // Not `standard`: `kit:fonts/x.css` keeps its path as written (a standard scheme would read `fonts` as a host).
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
  },
}

/** Registers the `kit:` handler on the default session; call after app.whenReady(). */
export function registerArtifactKitHandler(): void {
  const log = { warn: (message: string) => mainLog.warn(message), error: (message: string) => mainLog.error(message) }
  protocol.handle(ARTIFACT_KIT_PROTOCOL, request =>
    answerKitRequest(request, bundledArtifactKitStore(), log).catch(error => {
      mainLog.error('[artifact-kit] protocol error:', error)
      return new Response('Artifact kit error', { status: 500 })
    }),
  )
  mainLog.info(`[artifact-kit] registered kit: protocol (${bundledArtifactKitStore().root ?? 'no kit found'})`)
}
