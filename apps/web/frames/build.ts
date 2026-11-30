/**
 * The frames site for deployment (WEB-13): `apps/web/dist-frames/`
 *
 *   frame.html          the frame host, built with this environment's app origins
 *   kit/<file>          every file the kit manifest lists, each body as `answerKitRequest` serves it
 *                       (a stylesheet with its fonts inlined, the same text the desktop serves)
 *   _headers.json       path pattern → headers, for the host that serves it (OPS-02)
 *
 * It fails when a kit file's sha256 differs from the manifest, and when an `https:` frames origin is
 * built without `NEXGILE_FRAMES_APP_ORIGINS` or with a development origin in it: a staging or
 * production frames site must accept content only from that environment's app. Both values are
 * fixed at build time, so the site is built once per environment (OPS-03).
 *
 *   bun run --cwd apps/web build:frames      # also run by the root `web:build`
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createArtifactKitStore, kitContentType } from '@nexgile/shared/artifacts/kit'
import { answerKitRequest } from '../../electron/src/main/artifact-kit-request'
import { frameHtml } from './frame-html'
import { framesSecurityHeaders, kitFileHeaders } from './headers'
import { framesEnvironment } from './dev-server'
import { stageArtifactKit } from './kit-stage'

export const DIST_FRAMES = resolve(import.meta.dir, '..', 'dist-frames')

/** The frames origin and app origins of a build, with the rules for a deployed one. */
export function framesBuildConfig(env: Record<string, string | undefined> = process.env): { framesOrigin: string; appOrigins: string[] } {
  const config = framesEnvironment(env)
  if (config.framesOrigin.startsWith('https:')) {
    if (!env.NEXGILE_FRAMES_APP_ORIGINS) {
      throw new Error(`NEXGILE_FRAMES_APP_ORIGINS is not set: a frames site for ${config.framesOrigin} must name the app origin of its environment (for production https://app.<domain>), or it would accept only the development origins`)
    }
    const local = config.appOrigins.filter(origin => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(origin))
    if (local.length) {
      throw new Error(`NEXGILE_FRAMES_APP_ORIGINS names ${local.join(', ')}: a frames site for ${config.framesOrigin} must accept content only from its environment's app origin`)
    }
  }
  return config
}

export interface FramesBuildOptions {
  outDir: string
  framesOrigin: string
  appOrigins: readonly string[]
  /** A kit already put together (`stageArtifactKit`); by default one is staged in a temporary folder. */
  kitDir?: string
}

export interface FramesBuildResult {
  files: string[]
  headers: Record<string, Record<string, string>>
}

export async function buildFramesSite(options: FramesBuildOptions): Promise<FramesBuildResult> {
  const staged = options.kitDir ? undefined : mkdtempSync(join(tmpdir(), 'nexgile-frames-build-'))
  try {
    const kitDir = options.kitDir ?? staged!
    if (staged) await stageArtifactKit(staged)
    const store = createArtifactKitStore(kitDir)
    const manifest = await store.manifest()
    if (!manifest) throw new Error(`No valid artifact kit manifest in ${kitDir}`)

    const problems: string[] = []
    const bodies: Array<{ file: string; bytes: Uint8Array }> = []
    const log = { warn: (message: string) => problems.push(message), error: (message: string) => problems.push(message) }
    for (const entry of manifest.files) {
      const read = await store.read(entry.file)
      if (!read.ok) {
        problems.push(read.message)
        continue
      }
      const response = await answerKitRequest({ url: `kit:${entry.file}`, method: 'GET' }, store, log)
      if (response.status !== 200 || response.headers.has('X-Nexgile-Kit-Error')) {
        problems.push(`kit:${entry.file} was answered ${response.status}`)
        continue
      }
      bodies.push({ file: entry.file, bytes: new Uint8Array(await response.arrayBuffer()) })
    }
    if (problems.length) throw new Error(`The artifact kit does not match its manifest, nothing was written:\n  ${problems.join('\n  ')}`)

    rmSync(options.outDir, { recursive: true, force: true })
    mkdirSync(join(options.outDir, 'kit'), { recursive: true })
    const files: string[] = []
    writeFileSync(join(options.outDir, 'frame.html'), frameHtml(options.appOrigins))
    files.push('frame.html')
    for (const { file, bytes } of bodies) {
      const to = join(options.outDir, 'kit', ...file.split('/'))
      mkdirSync(dirname(to), { recursive: true })
      writeFileSync(to, bytes)
      files.push(`kit/${file}`)
    }

    // Every pattern that matches a path applies (as a `_headers` file is read): `/kit/*` for all kit
    // files, then each file's own type (a module script needs a JavaScript type with nosniff)
    const headers: Record<string, Record<string, string>> = {
      '/frame.html': framesSecurityHeaders(options.framesOrigin, options.appOrigins),
      '/kit/*': kitFileHeaders(),
    }
    for (const { file } of bodies) headers[`/kit/${file}`] = { 'Content-Type': kitContentType(file) }
    writeFileSync(join(options.outDir, '_headers.json'), `${JSON.stringify(headers, null, 2)}\n`)
    files.push('_headers.json')
    return { files, headers }
  } finally {
    if (staged) rmSync(staged, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  try {
    const { framesOrigin, appOrigins } = framesBuildConfig()
    const result = await buildFramesSite({ outDir: DIST_FRAMES, framesOrigin, appOrigins, kitDir: process.env.NEXGILE_ARTIFACT_KIT_DIR || undefined })
    console.log(`✓ Frames site for ${framesOrigin} (app ${appOrigins.join(', ')}): ${result.files.length} files → apps/web/dist-frames/`)
  } catch (error) {
    console.error(`✗ Frames site: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
