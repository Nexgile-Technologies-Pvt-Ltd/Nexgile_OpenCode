/**
 * The read-only `nexgile-preview:` protocol (ART-05, #238): a previewed page's relative files load
 * from its own folder and nowhere else. See `html-preview-request.ts` for what it serves.
 *
 * - The renderer asks for a grant for the page's folder (RPC `file:grantHtmlPreviewFolder`) and puts
 *   `nexgile-preview://<grant>/` in the page's `<base>`; the frame's policy allows that scheme for
 *   styles, scripts, images, fonts and media, and nothing from the network.
 * - A link in the page that leads to `nexgile-preview:` never navigates the app window: the scheme is
 *   on url-safety's blocked list.
 */
import { protocol, type CustomScheme } from 'electron'
import { HTML_PREVIEW_SCHEME, HtmlPreviewGrants, answerHtmlPreviewRequest } from './html-preview-request'
import { mainLog } from './logger'

/** Registered with the app's other privileged schemes, before the app is ready. */
export const HTML_PREVIEW_SCHEME_PRIVILEGES: CustomScheme = {
  scheme: HTML_PREVIEW_SCHEME,
  privileges: {
    // Standard: the page's relative paths resolve against `nexgile-preview://<grant>/`.
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
}

/** The folders granted in this run of the app. */
export const htmlPreviewGrants = new HtmlPreviewGrants()

/** Registers the handler on the default session; call after app.whenReady(). */
export function registerHtmlPreviewHandler(): void {
  protocol.handle(HTML_PREVIEW_SCHEME, request =>
    answerHtmlPreviewRequest(request, htmlPreviewGrants, { warn: message => mainLog.warn(message) }).catch(error => {
      mainLog.error('[html-preview] protocol error:', error)
      return new Response('Preview error', { status: 500 })
    }),
  )
}
