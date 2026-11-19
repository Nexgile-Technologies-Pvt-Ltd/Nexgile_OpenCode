/**
 * The answer to one `kit:` request (ART-09, #242), with no Electron import so it is unit-tested under bun.
 * `artifact-kit-protocol.ts` registers it. See that file for what the protocol promises.
 */
import { isSafeKitPath } from '@nexgile/shared/artifacts/kit-catalog'
import { kitContentType, kitReaderOf, kitStylesheetText, type ArtifactKitStore } from '@nexgile/shared/artifacts/kit'

export interface KitRequestLog {
  warn(message: string): void
  error(message: string): void
}

/**
 * The kit path a `kit:` request names, or undefined when it names nothing the kit could hold. Accepts
 * `kit:chart.js`, `kit:/chart.js` and `kit://chart.js`; refuses `..`, `.`, empty segments, backslashes,
 * colons, percent-encoding and control characters, and drops a query or fragment.
 */
export function resolveKitRequest(url: string): string | undefined {
  const match = /^kit:\/*(.*)$/i.exec(url.trim())
  if (!match) return undefined
  const file = match[1]!.split(/[?#]/)[0]!
  return isSafeKitPath(file) ? file : undefined
}

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
}

export async function answerKitRequest(request: { url: string; method?: string }, kit: ArtifactKitStore, log: KitRequestLog): Promise<Response> {
  if (request.method && request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('The artifact kit is read-only', { status: 405, headers: HEADERS })
  }
  const file = resolveKitRequest(request.url)
  if (!file) {
    log.warn(`[artifact-kit] refused ${request.url.slice(0, 200)}: not a kit path`)
    return new Response('Not in the artifact kit', { status: 404, headers: HEADERS })
  }

  const result = await kit.read(file)
  if (!result.ok) {
    if (result.reason === 'integrity' || result.reason === 'missing') log.error(`[artifact-kit] ${result.message}`)
    else log.warn(`[artifact-kit] ${result.message}`)
    // A script's failure is said in the frame's own console, by name; the library itself is not served.
    if (/\.js$/i.test(file)) {
      return new Response(`console.error(${JSON.stringify(`Nexgile artifact kit: ${result.message}.`)});`, {
        status: 200,
        headers: { ...HEADERS, 'Content-Type': 'text/javascript; charset=utf-8', 'X-Nexgile-Kit-Error': result.reason },
      })
    }
    return new Response(result.message, { status: result.reason === 'not-listed' || result.reason === 'no-kit' ? 404 : 500, headers: HEADERS })
  }

  if (/\.css$/i.test(result.file)) {
    const css = await kitStylesheetText(result.file, kitReaderOf(kit, failure => log.error(`[artifact-kit] ${failure.message}`)))
    return new Response(css ?? '', { status: 200, headers: { ...HEADERS, 'Content-Type': kitContentType(result.file) } })
  }
  return new Response(new Uint8Array(result.bytes), { status: 200, headers: { ...HEADERS, 'Content-Type': kitContentType(result.file) } })
}
