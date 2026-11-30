/**
 * The frames origin in development (WEB-13): `Bun.serve` with
 *
 *   GET|HEAD /frame.html    the frame host, with the headers of `headers.ts`
 *   GET|HEAD /kit/<file>    the artifact kit, through the desktop's `answerKitRequest`
 *   anything else           404
 *
 * `bun run --cwd apps/web frames` runs it alone; the package's `dev` script (`scripts/dev.ts`) runs it
 * beside Vite. It stages the kit into a temporary folder first (a few seconds: the app modules are
 * built from the installed packages), or serves `NEXGILE_ARTIFACT_KIT_DIR` as it is.
 *
 *   NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN   http://127.0.0.1:5181   where it listens, and the kit's origin
 *   NEXGILE_FRAMES_APP_ORIGINS         http://localhost:5180,http://127.0.0.1:5180
 *
 * It never sets a cookie and stores nothing.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArtifactKitStore, type ArtifactKitStore } from '@nexgile/shared/artifacts/kit'
import { answerKitRequest, type KitRequestLog } from '../../electron/src/main/artifact-kit-request'
import { frameHtml } from './frame-html'
import { DEV_APP_ORIGINS, DEV_FRAMES_ORIGIN, framesSecurityHeaders, isOrigin, kitFileHeaders, parseOrigins } from './headers'
import { stageArtifactKit } from './kit-stage'

export interface FramesServerOptions {
  framesOrigin: string
  appOrigins: readonly string[]
  kit: ArtifactKitStore
  /** Defaults to the frames origin's host and port; 0 picks a free port (tests). */
  hostname?: string
  port?: number
  log?: KitRequestLog
}

export interface FramesServer {
  url: string
  stop(): Promise<void>
}

const NOT_FOUND_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
}

/** The answer to one request of the frames origin (the dev server's `fetch`, tested on its own). */
export async function answerFramesRequest(
  request: Request,
  options: Pick<FramesServerOptions, 'framesOrigin' | 'appOrigins' | 'kit' | 'log'> & { page: string },
): Promise<Response> {
  const url = new URL(request.url)
  const method = request.method.toUpperCase()
  const known = url.pathname === '/frame.html' || url.pathname.startsWith('/kit/')
  if (!known) return new Response('Not found', { status: 404, headers: NOT_FOUND_HEADERS })
  if (method !== 'GET' && method !== 'HEAD') return new Response('Read-only', { status: 405, headers: { ...NOT_FOUND_HEADERS, Allow: 'GET, HEAD' } })

  if (url.pathname === '/frame.html') {
    const headers = framesSecurityHeaders(options.framesOrigin, options.appOrigins)
    return new Response(method === 'HEAD' ? null : options.page, { status: 200, headers: { ...headers, 'Content-Length': String(Buffer.byteLength(options.page)) } })
  }

  const kit = await answerKitRequest({ url: `kit:${url.pathname.slice('/kit/'.length)}`, method }, options.kit, options.log ?? console)
  const headers = new Headers(kit.headers)
  for (const [name, value] of Object.entries(kitFileHeaders())) headers.set(name, value)
  if (kit.status !== 200 || headers.has('X-Nexgile-Kit-Error')) headers.set('Cache-Control', 'no-cache')
  const body = method === 'HEAD' ? null : await kit.arrayBuffer()
  return new Response(body, { status: kit.status, headers })
}

export function startFramesServer(options: FramesServerOptions): FramesServer {
  const origin = new URL(options.framesOrigin)
  const page = frameHtml(options.appOrigins)
  const server = Bun.serve({
    hostname: options.hostname ?? origin.hostname,
    port: options.port ?? Number(origin.port || (origin.protocol === 'https:' ? 443 : 80)),
    fetch: request => answerFramesRequest(request, { ...options, page }),
  })
  return {
    url: `http://${server.hostname}:${server.port}`,
    stop: async () => { await server.stop(true) },
  }
}

/** The frames origin and the app origins the environment names, with the development defaults. */
export function framesEnvironment(env: Record<string, string | undefined> = process.env): { framesOrigin: string; appOrigins: string[] } {
  const framesOrigin = env.NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN || DEV_FRAMES_ORIGIN
  if (!isOrigin(framesOrigin)) throw new Error(`NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: ${JSON.stringify(framesOrigin)} is not an origin (scheme, host and port only)`)
  const appOrigins = env.NEXGILE_FRAMES_APP_ORIGINS ? parseOrigins(env.NEXGILE_FRAMES_APP_ORIGINS, 'NEXGILE_FRAMES_APP_ORIGINS') : [...DEV_APP_ORIGINS]
  if (appOrigins.length === 0) throw new Error('NEXGILE_FRAMES_APP_ORIGINS names no origin')
  if (appOrigins.includes(framesOrigin)) throw new Error(`NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN (${framesOrigin}) must not be one of the app origins: frames would run in the app's origin`)
  return { framesOrigin, appOrigins }
}

if (import.meta.main) {
  const { framesOrigin, appOrigins } = framesEnvironment()
  let staged: string | undefined
  let kitDir = process.env.NEXGILE_ARTIFACT_KIT_DIR
  if (!kitDir) {
    staged = kitDir = mkdtempSync(join(tmpdir(), 'nexgile-frames-kit-'))
    await stageArtifactKit(kitDir)
  }
  const server = startFramesServer({ framesOrigin, appOrigins, kit: createArtifactKitStore(kitDir) })
  console.log(`[frames] ${framesOrigin}/frame.html for ${appOrigins.join(', ')} (listening on ${server.url})`)
  const stop = async () => {
    await server.stop()
    if (staged) rmSync(staged, { recursive: true, force: true })
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}
