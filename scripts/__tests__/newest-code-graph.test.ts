/**
 * The nxgraph version a build ships (scripts/build/newest-code-graph.ts): which one it chooses, against a registry that
 * answers as GitHub Packages does, and that a version which does not work leaves the repository as it was.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { load } from 'js-yaml'
import { chooseEngine, replaceEngine } from '../build/newest-code-graph.ts'
import { ENGINE_PACKAGE, heldVersion, reproducibleTar, takeEngine } from '../vendor-code-graph.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const TOKEN = 'a-token-that-may-read'
const COMMIT = '0123456789abcdef0123456789abcdef01234567'

/** The files of a package as `npm publish` sends them. */
function tarball(files: Record<string, string>): Uint8Array {
  return gzipSync(reproducibleTar(Object.entries(files).map(([path, text]) => ({ path: `package/${path}`, data: Buffer.from(text) }))))
}

const engine = (version: string) => tarball({
  'package.json': JSON.stringify({ name: ENGINE_PACKAGE, version, main: 'dist/index.js', dependencies: { 'tree-sitter-wasms': '^0.1.11' } }),
  LICENSE: 'MIT',
  'dist/index.js': `exports.version = '${version}'`,
  'dist/index.d.ts': 'export const version: string',
  'dist/extraction/extraction-version.js': 'exports.EXTRACTION_VERSION = 741;',
  'dist/extraction/grammars.js': "const files = { objc: 'tree-sitter-objc.wasm' }",
  'dist/extraction/wasm/tree-sitter-c.wasm': 'c',
})
const grammars = tarball({ 'package.json': JSON.stringify({ name: 'tree-sitter-wasms', version: '0.1.13' }), LICENSE: 'Unlicense', 'out/tree-sitter-objc.wasm': 'objc', 'out/tree-sitter-elm.wasm': 'elm' })

let registry: ReturnType<typeof Bun.serve>
let url: string
let answers = true

beforeAll(() => {
  const packages: Record<string, Record<string, Uint8Array>> = {
    [ENGINE_PACKAGE]: { '1.9.0': engine('1.9.0'), '1.10.0': engine('1.10.0') },
    'tree-sitter-wasms': { '0.1.13': grammars },
  }
  registry = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const [name = '', file] = decodeURIComponent(new URL(request.url).pathname).slice(1).split('/-/')
      const versions = packages[name]
      if (!answers) return new Response('out of order', { status: 500 })
      if (!versions) return new Response('not found', { status: 404 })
      if (name === ENGINE_PACKAGE && request.headers.get('authorization') !== `Bearer ${TOKEN}`) return new Response('unauthorized', { status: 401 })
      if (file) return new Response(Buffer.from(versions[file.replace('.tgz', '')]!))
      return Response.json({
        name,
        'dist-tags': { latest: Object.keys(versions).at(-1) },
        versions: Object.fromEntries(Object.entries(versions).map(([version, data]) => [version, {
          name,
          version,
          ...(version === '1.10.0' ? { gitHead: COMMIT } : {}),
          dependencies: name === ENGINE_PACKAGE ? { 'tree-sitter-wasms': '^0.1.11' } : {},
          dist: { tarball: `${url}/${name}/-/${version}.tgz`, integrity: `sha512-${createHash('sha512').update(data).digest('base64')}` },
        }])),
      })
    },
  })
  url = `http://127.0.0.1:${registry.port}`
})
afterAll(() => registry.stop(true))

/** A workspace with packages/code-graph as this repository has it, holding version 1.9.0. */
let root: string
const before = process.env.npm_config_registry
const inPackage = (...path: string[]) => join(root, 'packages', 'code-graph', ...path)
const installed = () => (JSON.parse(readFileSync(join(root, 'node_modules', ENGINE_PACKAGE, 'package.json'), 'utf8')) as { version: string }).version

beforeEach(() => {
  answers = true
  root = realpathSync(mkdtempSync(join(tmpdir(), 'newest-code-graph-')))
  mkdirSync(inPackage('src'), { recursive: true })
  mkdirSync(inPackage('vendor'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({ private: true, workspaces: ['packages/*'] }))
  writeFileSync(join(root, 'bunfig.toml'), '[install]\nlinker = "hoisted"\n')
  writeFileSync(inPackage('package.json'), JSON.stringify({ name: '@nexgile/code-graph', optionalDependencies: {} }))
  writeFileSync(inPackage('src', 'engine.json'), JSON.stringify({ version: '1.0.0' }))
  // Where bun install finds the grammars, which come from the public registry
  process.env.npm_config_registry = url
})
afterEach(() => {
  if (before === undefined) delete process.env.npm_config_registry
  else process.env.npm_config_registry = before
  rmSync(root, { recursive: true, force: true })
})

/** An environment without the machine's own GitHub sign-in. */
const env = (more: Record<string, string> = {}) => ({ PATH: '', NODE_AUTH_TOKEN: TOKEN, ...more })
const choose = (more: Record<string, string> = {}, required = false) => chooseEngine({ env: env(more), registry: url, root, required })

describe('the version a build ships', () => {
  it('is the newest published one', async () => {
    expect(await choose()).toEqual({ version: '1.10.0', fetch: { version: '1.10.0', commit: COMMIT } })
  })

  it('is the repository\'s when that is the newest', async () => {
    for (const version of ['1.10.0', '1.11.0']) {
      writeFileSync(inPackage('src', 'engine.json'), JSON.stringify({ version }))
      expect(await choose()).toEqual({ version, fetch: null })
    }
  })

  it('is the one NXGRAPH_VERSION names, also an older one', async () => {
    writeFileSync(inPackage('src', 'engine.json'), JSON.stringify({ version: '1.10.0' }))
    expect(await choose({ NXGRAPH_VERSION: '1.9.0' })).toEqual({ version: '1.9.0', fetch: { version: '1.9.0', commit: null } })
    await expect(choose({ NXGRAPH_VERSION: '3.0.0' })).rejects.toThrow('no published version 3.0.0')
  })

  it('is the repository\'s without asking anyone when NXGRAPH_VERSION says so', async () => {
    answers = false
    expect(await choose({ NXGRAPH_VERSION: 'repository', NODE_AUTH_TOKEN: '' }, true)).toEqual({ version: '1.0.0', fetch: null })
  })

  it('is the repository\'s, with the reason, when a build that does not ship cannot ask', async () => {
    expect(await choose({ NODE_AUTH_TOKEN: '' })).toMatchObject({ version: '1.0.0', fetch: null, notAsked: expect.stringContaining('read:packages') })
    expect(await choose({ NODE_AUTH_TOKEN: 'another' })).toMatchObject({ version: '1.0.0', notAsked: expect.stringContaining('401') })
    answers = false
    expect(await choose()).toMatchObject({ version: '1.0.0', notAsked: expect.stringContaining('500') })
  })

  it('is never an older one by accident in a build that ships', async () => {
    await expect(choose({ NODE_AUTH_TOKEN: '' }, true)).rejects.toThrow('read:packages')
    await expect(choose({ NODE_AUTH_TOKEN: 'another' }, true)).rejects.toThrow('401')
    answers = false
    await expect(choose({}, true)).rejects.toThrow('500')
  })
})

describe('taking a version', () => {
  const take = (version: string, commit: string | null = null) => () => takeEngine({ version, commit }, TOKEN, url, root)
  const state = () => ({
    lock: readFileSync(join(root, 'bun.lock'), 'utf8'),
    manifest: readFileSync(inPackage('package.json'), 'utf8'),
    engine: readFileSync(inPackage('src', 'engine.json'), 'utf8'),
    vendor: readdirSync(inPackage('vendor')),
  })

  it('packs it into the repository, installs it and leaves no token behind', async () => {
    await replaceEngine(root, take('1.10.0', COMMIT), () => expect(installed()).toBe('1.10.0'))
    expect(heldVersion(root)).toBe('1.10.0')
    const { engine: written, vendor, lock, manifest } = state()
    const info = JSON.parse(written) as { file: string; sha256: string; bytes: number }
    expect(info).toMatchObject({ package: ENGINE_PACKAGE, commit: COMMIT, extractionVersion: 741 })
    expect(vendor).toEqual([info.file.replace('vendor/', '')])
    const archive = readFileSync(inPackage(info.file))
    expect([createHash('sha256').update(archive).digest('hex'), archive.length]).toEqual([info.sha256, info.bytes])
    const module = join(root, 'node_modules', ENGINE_PACKAGE)
    expect(existsSync(join(module, 'dist', 'index.d.ts'))).toBe(false)
    expect(readdirSync(join(module, 'node_modules', 'tree-sitter-wasms', 'out'))).toEqual(['tree-sitter-objc.wasm'])
    for (const text of [written, lock, manifest]) expect(text).not.toContain(TOKEN)
  }, 60_000)

  it('puts the version before back when the new one fails', async () => {
    await replaceEngine(root, take('1.9.0'), () => {})
    const held = state()
    await expect(replaceEngine(root, take('1.10.0'), () => { throw new Error('a test failed') })).rejects.toThrow('a test failed')
    expect(state()).toEqual(held)
    expect(installed()).toBe('1.9.0')
    await expect(replaceEngine(root, take('9.9.9'), () => {})).rejects.toThrow('bun install failed')
    expect(state()).toEqual(held)
  }, 60_000)
})

describe('the builds that ship the engine', () => {
  const read = (...path: string[]) => readFileSync(join(ROOT, ...path), 'utf8')

  it('take the newest version before they bundle anything', () => {
    const build = read('scripts', 'build.ts')
    expect(build.indexOf('await takeNewestCodeGraph({ required: args.release })')).toBeGreaterThan(0)
    expect(build.indexOf('await takeNewestCodeGraph(')).toBeLessThan(build.indexOf('await buildElectronApp('))
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
    const packaging = Object.entries(scripts).filter(([, command]) => command.includes('electron-builder '))
    expect(packaging.length).toBeGreaterThan(0)
    for (const [, command] of packaging) expect(command).toStartWith('bun run code-graph:latest && ')
    const image = read('infra', 'runner', 'build-image.sh')
    expect(image.indexOf('bun run code-graph:latest')).toBeGreaterThan(0)
    expect(image.indexOf('bun run code-graph:latest')).toBeLessThan(image.indexOf('exec docker'))
  })

  it('take it in GitHub Actions too: a release asks once for all its platforms', () => {
    type Step = { name?: string; run?: string; if?: string; env?: Record<string, string> }
    type Job = { permissions?: Record<string, string>; outputs?: Record<string, string>; steps: Step[] }
    const jobs = (file: string) => (load(read('.github', 'workflows', file)) as { jobs: Record<string, Job> }).jobs
    const token = '${{ secrets.GITHUB_TOKEN }}'

    const { prepare, build } = jobs('release.yml')
    expect(prepare!.outputs!.nxgraph).toBe('${{ steps.nxgraph.outputs.version }}')
    expect(prepare!.steps.find(step => step.name === 'Newest nxgraph')!.env).toEqual({ NODE_AUTH_TOKEN: token, NXGRAPH_VERSION: '${{ vars.NXGRAPH_VERSION }}' })
    expect(build!.steps.find(step => step.run?.includes('scripts/build.ts'))!.env).toMatchObject({ NODE_AUTH_TOKEN: token, NXGRAPH_VERSION: '${{ needs.prepare.outputs.nxgraph }}' })

    const { images } = jobs('cloud-deploy.yml')
    const newest = images!.steps.findIndex(step => step.run === 'bun run code-graph:latest --required')
    expect(images!.steps[newest]!.if).toContain("'cloud-runner'")
    expect(newest).toBeLessThan(images!.steps.findIndex(step => step.name === 'Build'))
    for (const job of [prepare, build, images]) expect(job!.permissions).toMatchObject({ contents: 'read', packages: 'read' })
  })
})
