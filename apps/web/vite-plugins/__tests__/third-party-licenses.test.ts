/**
 * OPS-14 (#475): the web build's notices (apps/web/vite-plugins/third-party-licenses.ts). The plugin is run on a
 * fixture repository (scripts/__tests__/fixtures/licenses/tree.ts) the way Vite runs it: the main build and a worker
 * hand it their chunks, then `closeBundle` writes the metafile and the four files. The development server's middleware
 * answers the same four addresses.
 *
 * The last case checks a real `vite build`'s output (apps/web/dist) and runs only with NEXGILE_WEB_BUILD_TESTS=1,
 * after `bun run web:build` (Cloud CI's web job); without it, it is skipped with the reason printed.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Plugin } from 'vite'
import { packageDirsFromMetafiles, parseThirdPartyList, readPackageLicence, REPO_ROOT } from '../../../../scripts/licenses/collect'
import { CLOUD, REPO, writeTree } from '../../../../scripts/__tests__/fixtures/licenses/tree'
import { devNoticesMiddleware, WEB_NOTICE_FILES, webThirdPartyLicenses, writeWebNotices } from '../third-party-licenses'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-web-notices-'))
  writeTree(root, REPO)
  writeTree(root, CLOUD)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

type Hooks = { configResolved: (config: unknown) => void; generateBundle: (output: unknown, bundle: unknown) => void; closeBundle: (this: unknown) => void }
const hooks = (plugin: Plugin) => plugin as unknown as Hooks

/** Runs the plugins as `vite build` does: configResolved, each build's generateBundle, then closeBundle */
function build(bundle: Record<string, unknown>, worker: Record<string, unknown>): { outDir: string; info: string[] } {
  const notices = webThirdPartyLicenses({ root })
  const main = hooks(notices.plugin())
  const workerPlugin = hooks(notices.workerPlugin())
  const outDir = join(root, 'apps', 'web', 'dist')
  const config = { root: join(root, 'apps', 'web', 'src'), build: { outDir: '../dist' } }
  main.configResolved(config)
  workerPlugin.configResolved(config)
  workerPlugin.generateBundle({}, worker)
  main.generateBundle({}, bundle)
  const info: string[] = []
  main.closeBundle.call({ info: (message: string) => info.push(message) })
  return { outDir, info }
}

const chunk = (...files: string[]) => ({ type: 'chunk', moduleIds: files.map(file => join(root, file)) })

describe('the web build writes its notices', () => {
  it('LICENSE.txt, NOTICE.txt and TRADEMARK.txt are the repository files, and the list is the packages of the bundle and its workers', () => {
    const { outDir, info } = build(
      { 'index.js': chunk('apps/web/src/main.tsx', 'node_modules/plain-pkg/index.js'), 'favicon.svg': { type: 'asset', originalFileNames: ['public/favicon.svg'] } },
      { 'worker.js': chunk('node_modules/lib-a/node_modules/nested-pkg/index.js') },
    )
    expect(Object.keys(WEB_NOTICE_FILES)).toEqual(['LICENSE.txt', 'NOTICE.txt', 'TRADEMARK.txt', 'THIRD_PARTY_LICENSES.txt'])
    expect(readFileSync(join(outDir, 'LICENSE.txt'), 'utf8')).toBe(readFileSync(join(root, 'LICENSE'), 'utf8'))
    expect(readFileSync(join(outDir, 'NOTICE.txt'), 'utf8')).toBe(readFileSync(join(root, 'NOTICE'), 'utf8'))
    expect(readFileSync(join(outDir, 'TRADEMARK.txt'), 'utf8')).toBe(readFileSync(join(root, 'TRADEMARK.md'), 'utf8'))
    const list = parseThirdPartyList(readFileSync(join(outDir, 'THIRD_PARTY_LICENSES.txt'), 'utf8'))
    // The worker's nested-pkg 2.0.0 is listed; lib-a, @scope/scoped and agpl-pkg are in the tree but not bundled
    expect(list.map(entry => `${entry.name}@${entry.version} ${entry.licence}`)).toEqual(['nested-pkg@2.0.0 MIT', 'plain-pkg@1.2.3 MIT'])
    const meta = JSON.parse(readFileSync(join(outDir, 'meta', 'web-bundle.json'), 'utf8')) as { inputs: Record<string, object> }
    expect(Object.keys(meta.inputs)).toEqual(['apps/web/src/main.tsx', 'apps/web/src/public/favicon.svg', 'node_modules/lib-a/node_modules/nested-pkg/index.js', 'node_modules/plain-pkg/index.js'])
    expect(info).toEqual(['THIRD_PARTY_LICENSES.txt: 2 packages'])
  })

  it('fails the build when a bundled package fails the licence policy, naming it and its licence', () => {
    expect(() => build({ 'index.js': chunk('node_modules/agpl-pkg/index.js') }, {})).toThrow('agpl-pkg 1.0.0: denied licence "AGPL-3.0" (pulled in by @fixture/web > lib-a > agpl-pkg)')
    expect(existsSync(join(root, 'apps', 'web', 'dist', 'THIRD_PARTY_LICENSES.txt'))).toBe(false)
  })

  it('needs the metafile', () => {
    expect(() => writeWebNotices(join(root, 'out'), root)).toThrow('apps/web/dist/meta/web-bundle.json is missing')
  })
})

describe('the development server', () => {
  /** Calls the middleware as Connect does; resolves with the answer, or with null when it passed the request on. */
  function request(method: string, url: string): Promise<{ status: number; type: string; body: string } | null> {
    const middleware = devNoticesMiddleware(root)
    return new Promise((done, fail) => {
      const headers: Record<string, string> = {}
      const res = {
        statusCode: 0,
        setHeader: (name: string, value: string) => void (headers[name.toLowerCase()] = value),
        end: (body?: string | Buffer) => done({ status: res.statusCode, type: headers['content-type'] ?? '', body: body === undefined ? '' : body.toString() }),
      }
      middleware({ method, url } as never, res as never, ((error?: unknown) => (error ? fail(error) : done(null))) as never)
    })
  }

  it('answers the four files: the repository\'s, and the production dependencies of apps/web', async () => {
    for (const [file, source] of [['LICENSE.txt', 'LICENSE'], ['NOTICE.txt', 'NOTICE'], ['TRADEMARK.txt', 'TRADEMARK.md']] as const) {
      expect(await request('GET', `/${file}?v=1`)).toEqual({ status: 200, type: 'text/plain; charset=utf-8', body: readFileSync(join(root, source), 'utf8') })
    }
    const list = await request('GET', '/THIRD_PARTY_LICENSES.txt')
    expect(list?.status).toBe(200)
    expect(list?.body).toContain('Development server')
    expect(parseThirdPartyList(list!.body).map(entry => entry.name)).toContain('plain-pkg')
    expect((await request('HEAD', '/NOTICE.txt'))?.body).toBe('')
  })

  it('is a plugin of the development server only', () => {
    const plugin = webThirdPartyLicenses({ root }).devPlugin()
    expect([plugin.name, plugin.apply]).toEqual(['nexgile:web-notices-dev', 'serve'])
    const used: unknown[] = []
    ;(plugin.configureServer as (server: unknown) => void)({ middlewares: { use: (fn: unknown) => void used.push(fn) } })
    expect(used.length).toBe(1)
  })

  it('passes every other request on', async () => {
    for (const [method, url] of [['GET', '/'], ['GET', '/legal/notices'], ['GET', '/LICENSE'], ['POST', '/NOTICE.txt'], ['GET', '/assets/NOTICE.txt']]) expect(await request(method!, url!)).toBeNull()
  })
})

describe('a real build (NEXGILE_WEB_BUILD_TESTS=1, after bun run web:build)', () => {
  const enabled = process.env.NEXGILE_WEB_BUILD_TESTS === '1'
  if (!enabled) console.log('skipped: the real build case needs NEXGILE_WEB_BUILD_TESTS=1 and apps/web/dist from `bun run web:build`')

  it.skipIf(!enabled)("lists every package of the bundle's module list, and the notices are the repository's", () => {
    const dist = join(REPO_ROOT, 'apps', 'web', 'dist')
    for (const [file, source] of Object.entries(WEB_NOTICE_FILES)) {
      if (source) expect({ file, same: readFileSync(join(dist, file)).equals(readFileSync(join(REPO_ROOT, source))) }).toEqual({ file, same: true })
    }
    const bundled = new Set<string>()
    for (const dir of packageDirsFromMetafiles([join(dist, 'meta', 'web-bundle.json')], REPO_ROOT, [join(REPO_ROOT, 'apps', 'web')]).keys()) {
      const pkg = readPackageLicence(dir)
      bundled.add(`${pkg.name}@${pkg.version}`)
    }
    const listed = new Set(parseThirdPartyList(readFileSync(join(dist, 'THIRD_PARTY_LICENSES.txt'), 'utf8')).map(entry => `${entry.name}@${entry.version}`))
    expect([...listed].sort()).toEqual([...bundled].sort())
    // React and the fonts the app serves are in every build
    for (const name of ['react', 'react-dom', '@fontsource-variable/inter']) expect([...listed].some(entry => entry.startsWith(`${name}@`))).toBe(true)
  })
})
