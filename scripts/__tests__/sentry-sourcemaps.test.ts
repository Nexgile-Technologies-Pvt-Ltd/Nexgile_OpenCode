/**
 * DSK-08 (#484): source maps for crash reports. scripts/build/sentry-sourcemaps.ts decides whether a
 * build uploads its maps and runs `sentry-cli sourcemaps inject` and `upload`, here against a stand-in
 * sentry-cli that records how it was called; scripts/release/check-source-maps.ts fails a packaged app
 * that has a map; electron-builder.yml and the Release workflow keep both in place. No network.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
import * as yaml from 'js-yaml'
import {
  appVersion, findSourceMaps, planSourceMapUpload, removeSourceMaps, SOURCE_MAP_TARGETS, SourceMapUploadError,
  sentryCliCommand, sentryCliPaths, targetsWithoutMaps, uploadSourceMaps, type Env, type RunCommand,
} from '../build/sentry-sourcemaps'
import { checkSourceMaps, main } from '../release/check-source-maps'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')
/** Not a real token: only checks where the value goes */
const TOKEN = 'sntrys_stand-in-token-for-tests'
const UPLOAD_ENV: Env = { SENTRY_AUTH_TOKEN: TOKEN, SENTRY_ORG: 'nexgile', SENTRY_PROJECT: 'desktop', NEXGILE_SENTRY_DSN: 'https://key@o1.ingest.example/1' }

let dir: string
beforeEach(() => {
  // The real path: on macOS the temp folder is reached through a link (/var is /private/var), and the upload runs sentry-cli in the real path
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'dsk08-maps-')))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function write(path: string, content = 'x'): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

/** A built apps/electron/dist with a map beside every target */
function builtDist(options: { without?: string[] } = {}): string {
  const dist = join(dir, 'dist')
  for (const target of SOURCE_MAP_TARGETS) {
    if (target === 'renderer') {
      write(join(dist, 'renderer', 'assets', 'index-abc.js'), 'console.log(1)\n//# sourceMappingURL=index-abc.js.map\n')
      if (!options.without?.includes(target)) write(join(dist, 'renderer', 'assets', 'index-abc.js.map'), '{}')
    } else {
      write(join(dist, target), `//# sourceMappingURL=${target}.map\n`)
      if (!options.without?.includes(target)) write(join(dist, `${target}.map`), '{}')
    }
  }
  return dist
}

/** A sentry-cli stand-in: appends {args, cwd, token, org, project} to a log, exits as told per subcommand */
function fakeCli(exits: { inject?: number; upload?: number } = {}): { cli: string[]; calls: () => Array<Record<string, unknown>> } {
  const log = join(dir, 'calls.jsonl')
  const script = join(dir, 'fake-sentry-cli.js')
  writeFileSync(script, `
const fs = require('fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), token: process.env.SENTRY_AUTH_TOKEN ?? null, org: process.env.SENTRY_ORG ?? null, project: process.env.SENTRY_PROJECT ?? null }) + '\\n')
process.exit(${JSON.stringify(exits)}[args[1]] ?? 0)
`)
  return {
    cli: [process.execPath, script],
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []),
  }
}

describe('planSourceMapUpload', () => {
  const version = '0.16.0-rc.1'

  it('uploads with a token, an organisation and a project, for the app version', () => {
    expect(planSourceMapUpload(UPLOAD_ENV, { release: true, version })).toEqual({ action: 'upload', org: 'nexgile', project: 'desktop', release: version })
    expect(planSourceMapUpload({ ...UPLOAD_ENV, NEXGILE_SENTRY_DSN: undefined }, { release: false, version })).toEqual({ action: 'upload', org: 'nexgile', project: 'desktop', release: version })
  })

  it('skips without a token and says why, except a release that bakes in a DSN, which fails', () => {
    const noToken = { ...UPLOAD_ENV, SENTRY_AUTH_TOKEN: '  ' }
    const release = planSourceMapUpload(noToken, { release: true, version })
    expect(release.action).toBe('fail')
    expect((release as { reason: string }).reason).toContain('NEXGILE_SENTRY_DSN is set but SENTRY_AUTH_TOKEN is not')
    const dev = planSourceMapUpload(noToken, { release: false, version })
    expect(dev).toEqual({ action: 'skip', reason: 'SENTRY_AUTH_TOKEN is not set: source maps are not uploaded.' })
    const noDsn = planSourceMapUpload({}, { release: true, version })
    expect(noDsn.action).toBe('skip')
    expect((noDsn as { reason: string }).reason).toContain('crash reporting is off')
  })

  it('fails a release and skips any other build when the token comes without SENTRY_ORG or SENTRY_PROJECT', () => {
    const plan = planSourceMapUpload({ SENTRY_AUTH_TOKEN: TOKEN }, { release: true, version })
    expect(plan).toEqual({ action: 'fail', reason: 'SENTRY_AUTH_TOKEN is set but SENTRY_ORG and SENTRY_PROJECT are not (docs/release.md, "Built into the app").' })
    expect(planSourceMapUpload({ SENTRY_AUTH_TOKEN: TOKEN, SENTRY_ORG: 'nexgile' }, { release: true, version })).toEqual({
      action: 'fail', reason: 'SENTRY_AUTH_TOKEN is set but SENTRY_PROJECT is not (docs/release.md, "Built into the app").',
    })
    expect(planSourceMapUpload({ SENTRY_AUTH_TOKEN: TOKEN, SENTRY_PROJECT: 'desktop' }, { release: false, version }).action).toBe('skip')
  })

  it('never puts the token in a reason, and fails without a version', () => {
    for (const env of [UPLOAD_ENV, { SENTRY_AUTH_TOKEN: TOKEN }, {}]) {
      for (const release of [true, false]) expect(JSON.stringify(planSourceMapUpload(env, { release, version }))).not.toContain(TOKEN)
    }
    expect(planSourceMapUpload(UPLOAD_ENV, { release: true, version: ' ' }).action).toBe('fail')
  })

  it('names the release after the version app.getVersion() reports', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'package.json'), 'utf8')) as { version: string }
    expect(appVersion(join(REPO_ROOT, 'apps', 'electron'))).toBe(pkg.version)
  })
})

describe('uploadSourceMaps', () => {
  const plan = { action: 'upload', org: 'nexgile', project: 'desktop', release: '0.16.0' } as const

  it('injects debug IDs, then uploads every target for the release from dist, with the token only in the environment', async () => {
    const dist = builtDist()
    const fake = fakeCli()
    const lines: string[] = []
    let clock = 1_000
    const result = await uploadSourceMaps({ distDir: dist, plan, release: true, env: UPLOAD_ENV, cli: fake.cli, log: line => lines.push(line), now: () => (clock += 21_340) })
    expect(result).toEqual({ uploaded: true, seconds: 21.3 })
    const calls = fake.calls()
    // Each bundle goes with its map: sentry-cli only finds maps among the paths it is given
    const paths = [
      'main.cjs', 'main.cjs.map', 'bootstrap-preload.cjs', 'bootstrap-preload.cjs.map', 'browser-toolbar-preload.cjs',
      'browser-toolbar-preload.cjs.map', 'browser-page-preload.cjs', 'browser-page-preload.cjs.map', 'renderer',
    ]
    expect(sentryCliPaths()).toEqual(paths)
    expect(calls.map(call => call.args)).toEqual([
      ['sourcemaps', 'inject', ...paths],
      ['sourcemaps', 'upload', '--release', '0.16.0', '--org', 'nexgile', '--project', 'desktop', ...paths],
    ])
    for (const call of calls) {
      expect(call.cwd).toBe(dist)
      expect(call.token).toBe(TOKEN)
      expect([call.org, call.project]).toEqual(['nexgile', 'desktop'])
      expect(JSON.stringify(call.args)).not.toContain(TOKEN)
    }
    expect(lines.at(-1)).toBe('Source maps: uploaded for release 0.16.0 in 21.3 s')
    expect(lines.join('\n')).not.toContain(TOKEN)
  })

  it('fails a release build when the upload fails, and only warns for another build', async () => {
    const dist = builtDist()
    const failing = fakeCli({ upload: 3 })
    const error = await uploadSourceMaps({ distDir: dist, plan, release: true, env: UPLOAD_ENV, cli: failing.cli, log: () => {} }).catch(e => e)
    expect(error).toBeInstanceOf(SourceMapUploadError)
    expect(error.message).toBe('sentry-cli sourcemaps upload failed (exit code 3): release 0.16.0 has no source maps in Sentry.')
    const lines: string[] = []
    const dev = await uploadSourceMaps({ distDir: dist, plan, release: false, env: UPLOAD_ENV, cli: fakeCli({ upload: 3 }).cli, log: line => lines.push(line) })
    expect(dev.uploaded).toBe(false)
    expect(lines.at(-1)).toBe(`WARNING: ${dev.warning}`)
  })

  it('does not upload when the injection fails', async () => {
    const dist = builtDist()
    const fake = fakeCli({ inject: 1 })
    const error = await uploadSourceMaps({ distDir: dist, plan, release: true, env: UPLOAD_ENV, cli: fake.cli, log: () => {} }).catch(e => e)
    expect(error.message).toBe('sentry-cli sourcemaps inject failed (exit code 1): source maps are not uploaded.')
    expect(fake.calls().map(call => call.args[1])).toEqual(['inject'])
  })

  it('runs nothing when a bundle has no map, and names it', async () => {
    const dist = builtDist({ without: ['main.cjs', 'renderer'] })
    const fake = fakeCli()
    const error = await uploadSourceMaps({ distDir: dist, plan, release: true, env: UPLOAD_ENV, cli: fake.cli, log: () => {} }).catch(e => e)
    expect(error.message).toBe(`no source map for main.cjs, renderer in ${dist}: source maps are not uploaded.`)
    expect(fake.calls()).toEqual([])
    rmSync(join(dist, 'browser-page-preload.cjs'))
    expect(targetsWithoutMaps(dist)).toEqual(['main.cjs', 'browser-page-preload.cjs (not built)', 'renderer'])
  })

  it('skips without running anything, or fails a release, as planned', async () => {
    const fake = fakeCli()
    const lines: string[] = []
    expect(await uploadSourceMaps({ distDir: dir, plan: { action: 'skip', reason: 'SENTRY_AUTH_TOKEN is not set: source maps are not uploaded.' }, release: true, cli: fake.cli, log: line => lines.push(line) }))
      .toEqual({ uploaded: false })
    expect(lines).toEqual(['Source maps: SENTRY_AUTH_TOKEN is not set: source maps are not uploaded.'])
    await expect(uploadSourceMaps({ distDir: dir, plan: { action: 'fail', reason: 'no org' }, release: true, cli: fake.cli, log: () => {} })).rejects.toThrow('no org')
    expect(fake.calls()).toEqual([])
  })

  it('finds the installed sentry-cli', async () => {
    const cli = sentryCliCommand(REPO_ROOT)
    expect(cli[0]).toBe(process.execPath)
    expect(existsSync(cli[1]!)).toBe(true)
    const proc = Bun.spawn({ cmd: [...cli, '--version'], stdout: 'pipe', stderr: 'pipe' })
    expect(await new Response(proc.stdout).text()).toMatch(/^sentry-cli 2\.\d+\.\d+/)
    expect(await proc.exited).toBe(0)
  })
})

/**
 * A stand-in for the three Sentry API calls `sentry-cli sourcemaps upload` makes: the chunk-upload
 * options, the chunks (multipart), and the artifact bundle's assembly. Keeps the chunks by SHA-1.
 */
function fakeSentryApi(options: { assembleState?: 'created' | 'error' } = {}) {
  const chunks = new Map<string, Uint8Array>()
  const seen: { authorization: Set<string>; assemble?: { checksum: string; chunks: string[]; projects: string[]; version?: string } } = { authorization: new Set() }
  const base = '/api/0/organizations/nexgile'
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname
      seen.authorization.add(req.headers.get('authorization') ?? '')
      if (path === `${base}/chunk-upload/` && req.method === 'GET') {
        return Response.json({
          url: `http://127.0.0.1:${server.port}${base}/chunk-upload/`, chunkSize: 8 * 1024 * 1024, chunksPerRequest: 64,
          maxFileSize: 2 ** 31, maxRequestSize: 32 * 1024 * 1024, concurrency: 1, hashAlgorithm: 'sha1', compression: [], accept: ['release_files', 'artifact_bundles'],
        })
      }
      if (path === `${base}/chunk-upload/`) {
        for (const file of (await req.formData()).getAll('file')) {
          const bytes = new Uint8Array(await (file as Blob).arrayBuffer())
          chunks.set(new Bun.CryptoHasher('sha1').update(bytes).digest('hex'), bytes)
        }
        return new Response(null, { status: 200 })
      }
      if (path === `${base}/artifactbundle/assemble/`) {
        seen.assemble = await req.json()
        return options.assembleState === 'error'
          ? Response.json({ state: 'error', missingChunks: [], detail: 'stand-in assembly failure' })
          : Response.json({ state: 'created', missingChunks: [] })
      }
      return Response.json({ detail: 'not found' }, { status: 404 })
    },
  })
  const bundle = () => {
    const parts = seen.assemble!.chunks.map(sha => chunks.get(sha)!)
    const zip = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
    let offset = 0
    for (const part of parts) zip.set(part, (offset += part.length) - part.length)
    return unzipSync(zip)
  }
  return { url: `http://127.0.0.1:${server.port}/`, seen, bundle, stop: () => server.stop(true) }
}

/** A dist with real bundles and maps, small enough for the test */
function realDist(): string {
  const dist = join(dir, 'real-dist')
  const map = (source: string) => JSON.stringify({ version: 3, sources: [source], sourcesContent: ['throw new Error("x")\n'], names: [], mappings: 'AAAA' })
  for (const target of SOURCE_MAP_TARGETS) {
    const file = target === 'renderer' ? join(dist, 'renderer', 'assets', 'index-abc.js') : join(dist, target)
    const name = file.split('/').at(-1)!
    write(file, `"use strict";throw new Error("x");\n//# sourceMappingURL=${name}.map\n`)
    write(`${file}.map`, map(`../src/${name.replace(/\.c?js$/, '')}.ts`))
  }
  return dist
}

describe('uploadSourceMaps with the real sentry-cli', () => {
  const plan = { action: 'upload', org: 'nexgile', project: 'desktop', release: '0.16.0' } as const
  /** runCommand without sentry-cli's report in the test output */
  const run: RunCommand = async (cmd, options) => {
    const proc = Bun.spawn({ cmd, cwd: options.cwd, env: options.env, stdout: 'pipe', stderr: 'pipe' })
    await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
    return { exitCode: await proc.exited }
  }
  const env = (url: string): Env => ({ ...process.env, ...UPLOAD_ENV, SENTRY_URL: url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' })

  it('uploads one artifact bundle for the release whose bundles and maps carry the debug IDs written into dist', async () => {
    const api = fakeSentryApi()
    try {
      const dist = realDist()
      const result = await uploadSourceMaps({ distDir: dist, plan, release: true, env: env(api.url), run, cli: sentryCliCommand(REPO_ROOT), log: () => {} })
      expect(result.uploaded).toBe(true)
      expect([...api.seen.authorization]).toEqual([`Bearer ${TOKEN}`])
      expect(api.seen.assemble).toMatchObject({ projects: ['desktop'], version: '0.16.0' })
      const manifest = JSON.parse(new TextDecoder().decode(api.bundle()['manifest.json'])) as { files: Record<string, { url: string; type: string; headers: Record<string, string> }> }
      const byUrl = new Map(Object.values(manifest.files).map(file => [file.url, file]))
      // A folder's files are named relative to it (~/assets/...); Sentry matches them by debug ID, not by name
      const url = (target: string) => `~/${target.replace(/^renderer\//, '')}`
      const targets = ['main.cjs', 'bootstrap-preload.cjs', 'browser-toolbar-preload.cjs', 'browser-page-preload.cjs', 'renderer/assets/index-abc.js']
      expect([...byUrl.keys()].sort()).toEqual(targets.flatMap(target => [url(target), url(`${target}.map`)]).sort())
      for (const target of targets) {
        const debugId = readFileSync(join(dist, target), 'utf8').match(/\/\/# debugId=([0-9a-f-]{36})/)?.[1]
        expect(debugId, target).toBeDefined()
        expect(byUrl.get(url(target))!.headers['debug-id']).toBe(debugId!)
        expect(byUrl.get(url(`${target}.map`))!.headers['debug-id']).toBe(debugId!)
        expect(JSON.parse(readFileSync(join(dist, `${target}.map`), 'utf8')).debug_id).toBe(debugId!)
      }
    } finally {
      api.stop()
    }
  }, 60_000)

  it('fails a release build when Sentry cannot assemble the upload', async () => {
    const api = fakeSentryApi({ assembleState: 'error' })
    try {
      const error = await uploadSourceMaps({ distDir: realDist(), plan, release: true, env: env(api.url), run, cli: sentryCliCommand(REPO_ROOT), log: () => {} }).catch(e => e)
      expect(error).toBeInstanceOf(SourceMapUploadError)
      expect(error.message).toStartWith('sentry-cli sourcemaps upload failed (exit code 1)')
    } finally {
      api.stop()
    }
  }, 60_000)
})

describe('source map files', () => {
  it('finds maps in nested folders without following symbolic links, and removes them', () => {
    const staged = join(dir, 'staged')
    write(join(staged, 'typescript-language-server', 'lib', 'cli.mjs'))
    write(join(staged, 'typescript-language-server', 'lib', 'cli.mjs.map'))
    write(join(staged, '@vscode', 'ripgrep', 'node_modules', 'agent-base', 'dist', 'index.js.map'))
    write(join(dir, 'outside', 'kept.js.map'))
    // Making a symbolic link needs a privilege Windows does not grant by default (Git's ln copies the folder instead)
    if (process.platform !== 'win32') Bun.spawnSync(['ln', '-s', join(dir, 'outside'), join(staged, 'linked')])
    const maps = ['@vscode/ripgrep/node_modules/agent-base/dist/index.js.map', 'typescript-language-server/lib/cli.mjs.map']
    expect(findSourceMaps(staged)).toEqual(maps)
    expect(removeSourceMaps(staged)).toEqual(maps)
    expect(findSourceMaps(staged)).toEqual([])
    expect(existsSync(join(staged, 'typescript-language-server', 'lib', 'cli.mjs'))).toBe(true)
    expect(existsSync(join(dir, 'outside', 'kept.js.map'))).toBe(true)
    expect(findSourceMaps(join(dir, 'missing'))).toEqual([])
  })
})

describe('check-source-maps', () => {
  function unpacked(app: string, files: string[]): void {
    for (const file of files) write(join(dir, 'release', app, file))
  }

  it('passes an unpacked app without maps and fails one with them, naming the first five', () => {
    unpacked('linux-unpacked', ['resources/app/dist/main.cjs', 'resources/app/dist/renderer/assets/index.js'])
    expect(checkSourceMaps({ releaseDir: join(dir, 'release'), platform: 'linux', arch: 'x64' })).toEqual({ checked: ['linux-x64'], problems: [] })
    unpacked('linux-unpacked', Array.from({ length: 7 }, (_, i) => `resources/app/dist/renderer/assets/chunk-${i}.js.map`))
    expect(checkSourceMaps({ releaseDir: join(dir, 'release'), platform: 'linux', arch: 'x64' }).problems).toEqual([
      'linux-x64: 7 source maps in linux-unpacked: resources/app/dist/renderer/assets/chunk-0.js.map, resources/app/dist/renderer/assets/chunk-1.js.map, resources/app/dist/renderer/assets/chunk-2.js.map, resources/app/dist/renderer/assets/chunk-3.js.map, resources/app/dist/renderer/assets/chunk-4.js.map, and 2 more',
    ])
  })

  it('checks the macOS and Windows layouts, and every app found without a platform', () => {
    unpacked('mac-arm64/Nexgile Code.app', ['Contents/Resources/app/dist/main.cjs.map'])
    unpacked('win-unpacked', ['resources/app/dist/main.cjs'])
    const all = checkSourceMaps({ releaseDir: join(dir, 'release') })
    expect(all.checked).toEqual(['darwin-arm64', 'win32-x64'])
    expect(all.problems).toEqual(['darwin-arm64: 1 source map in mac-arm64/Nexgile Code.app: Contents/Resources/app/dist/main.cjs.map'])
    expect(checkSourceMaps({ releaseDir: join(dir, 'release'), platform: 'win32' })).toEqual({ checked: ['win32-x64'], problems: [] })
  })

  it('fails when no unpacked app is there or the layout is unknown, and returns exit codes', () => {
    expect(checkSourceMaps({ releaseDir: join(dir, 'release'), platform: 'linux', arch: 'arm64' }).problems[0]).toStartWith('no unpacked app found (looked for ')
    expect(checkSourceMaps({ releaseDir: dir, platform: 'freebsd' }).problems).toEqual(['no known unpacked app layout for freebsd-*'])
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    const logs = spyOn(console, 'log').mockImplementation(() => {})
    try {
      unpacked('linux-unpacked', ['resources/app/dist/main.cjs'])
      expect(main(['--platform=linux', '--arch', 'x64', `--release-dir=${join(dir, 'release')}`])).toBe(0)
      expect(logs.mock.calls.at(-1)?.[0]).toBe('✓ No source map in linux-x64')
      unpacked('linux-unpacked', ['resources/app/dist/main.cjs.map'])
      expect(main(['--platform=linux', `--release-dir=${join(dir, 'release')}`])).toBe(1)
      expect(main(['--bogus'])).toBe(1)
      expect(errors.mock.calls.map(call => String(call[0]))).toContain('✗ Unknown option --bogus')
    } finally {
      errors.mockRestore()
      logs.mockRestore()
    }
  })
})

describe('the repository', () => {
  const builder = yaml.load(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'electron-builder.yml'), 'utf8')) as Record<string, any>
  const release = yaml.load(readFileSync(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8')) as {
    jobs: { build: { steps: Array<{ name?: string; run?: string; env?: Record<string, string> }> } }
  }

  it('leaves source maps out of every platform: !**/*.map comes after the last dist/**/*', () => {
    // electron-builder applies the root files list, then the platform's; a later dist/**/* adds the maps back
    for (const platform of ['mac', 'win', 'linux']) {
      const patterns = [...builder.files, ...(builder[platform].files ?? [])] as string[]
      expect(patterns.lastIndexOf('!**/*.map'), platform).toBeGreaterThan(patterns.lastIndexOf('dist/**/*'))
    }
  })

  it('gives the build step the Sentry names and checks every build for maps after the notices', () => {
    const steps = release.jobs.build.steps
    const build = steps.findIndex(step => step.name?.startsWith('Build'))
    expect(steps[build]!.env).toMatchObject({
      NEXGILE_SENTRY_DSN: '${{ secrets.NEXGILE_SENTRY_DSN }}',
      SENTRY_AUTH_TOKEN: '${{ secrets.SENTRY_AUTH_TOKEN }}',
      SENTRY_ORG: '${{ vars.SENTRY_ORG }}',
      SENTRY_PROJECT: '${{ vars.SENTRY_PROJECT }}',
    })
    const check = steps.findIndex(step => step.name === 'Check no source map ships')
    expect(check).toBeGreaterThan(steps.findIndex(step => step.name === 'Check licences and notices'))
    expect(steps[check]!.run).toBe('bun run scripts/release/check-source-maps.ts --platform=${{ matrix.platform }} --arch=${{ matrix.arch }}')
    // Only the build step sees the token
    for (const [i, step] of steps.entries()) if (i !== build) expect(JSON.stringify(step.env ?? {})).not.toContain('SENTRY_AUTH_TOKEN')
  })

  it('bundles the main process and the preloads with source maps', () => {
    expect(readFileSync(join(REPO_ROOT, 'scripts', 'electron-build-main.ts'), 'utf8')).toContain('"--outfile=apps/electron/dist/main.cjs",\n      "--metafile=apps/electron/dist/meta/main.json",\n      // DSK-08: main.cjs.map, for readable crash reports (scripts/build/sentry-sourcemaps.ts)\n      "--sourcemap",')
    expect(readFileSync(join(REPO_ROOT, 'scripts', 'electron-build-preload.ts'), 'utf8')).toContain('"--sourcemap",')
  })
})
