/**
 * The frames origin's HTTP headers (WEB-13). The dev server sends them and `build.ts` writes them to
 * `dist-frames/_headers.json` for the deployment (OPS-02), so both serve the same.
 *
 * `frame.html` gets the policy every artifact frame has on the desktop (`ARTIFACT_FRAME_CSP`, with
 * the kit at `<frames origin>/kit/`), plus `frame-ancestors`: only the app may hold it. Nothing on
 * this origin ever sets a cookie. Kit files keep `answerKitRequest`'s
 * `Access-Control-Allow-Origin: *` (a module script from a frame's opaque origin needs it).
 */

/** Every powerful feature off for the frames. */
export const FRAMES_PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=()'

/**
 * Chrome's and Edge's firewall for a page (https://w3c.github.io/connection-allowlists/, since version 152): every
 * connection that is not to the frames origin is refused, also those that no content policy knows, which are WebRTC
 * (`webrtc=block` is the default), a name that is looked up in advance, and the page going elsewhere. Frames that the page
 * makes have the same rule. Firefox and Safari do not know the header.
 */
export const FRAMES_CONNECTION_ALLOWLIST = '(response-origin)'

/** `frame.html` is read again each time; kit names carry no hash, so an hour. */
export const FRAME_HTML_CACHE_CONTROL = 'no-cache'
export const KIT_CACHE_CONTROL = 'public, max-age=3600'

/** The frame's policy: the artifact frame policy with the kit on the frames origin, and the app as its only embedder. */
export function framesContentSecurityPolicy(framesOrigin: string, appOrigins: readonly string[]): string {
  const kit = `${framesOrigin}/kit/`
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${kit}`,
    `style-src 'unsafe-inline' ${kit}`,
    `font-src ${kit} data:`,
    'img-src data: blob:',
    'media-src data: blob:',
    'worker-src blob:',
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${appOrigins.join(' ')}`,
  ].join('; ')
}

/** The headers of `frame.html` (step 2 of the issue). */
export function framesSecurityHeaders(framesOrigin: string, appOrigins: readonly string[]): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': FRAME_HTML_CACHE_CONTROL,
    'Content-Security-Policy': framesContentSecurityPolicy(framesOrigin, appOrigins),
    'Connection-Allowlist': FRAMES_CONNECTION_ALLOWLIST,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Permissions-Policy': FRAMES_PERMISSIONS_POLICY,
  }
}

/** The headers every kit file gets on the frames origin, over what `answerKitRequest` sends. */
export function kitFileHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': KIT_CACHE_CONTROL,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  }
}

/**
 * The origins a value lists (`NEXGILE_FRAMES_APP_ORIGINS`: commas or spaces), each an `http(s)`
 * origin with no path. Throws naming the first that is not one.
 */
export function parseOrigins(value: string, variable: string): string[] {
  const origins = value.split(/[\s,]+/).filter(Boolean)
  for (const origin of origins) {
    if (!isOrigin(origin)) throw new Error(`${variable}: ${JSON.stringify(origin)} is not an origin (scheme, host and port only, such as https://app.example.com)`)
  }
  return [...new Set(origins)]
}

export function isOrigin(value: string): boolean {
  if (!/^https?:\/\/[^/\s"';,]+$/.test(value)) return false
  try {
    return new URL(value).origin === value
  } catch {
    return false
  }
}

/** The development defaults (the plan's port table: the web app on 5180, the frames on 5181). */
export const DEV_FRAMES_ORIGIN = 'http://127.0.0.1:5181'
export const DEV_APP_ORIGINS = ['http://localhost:5180', 'http://127.0.0.1:5180']
