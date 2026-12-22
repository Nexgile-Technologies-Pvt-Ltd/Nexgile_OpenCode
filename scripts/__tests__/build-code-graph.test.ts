/**
 * The CodeGraph engine as the desktop app and the cloud get it: what scripts/vendor-code-graph.ts packs, and that the
 * files electron-builder ships (scripts/build/common.ts copyCodeGraph and electron-builder.yml) run on their own.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ENGINE_ID, findCodeGraphHost, hostFlags, nodeRunsEngine, readGraphManifest } from '@nexgile/code-graph'
import { load } from 'js-yaml'
import { copyCodeGraph, type BuildConfig } from '../build/common.ts'
import { borrowedGrammars, ENGINE_PACKAGE, libraryManifest, reproducibleTar, shipsInEngine } from '../vendor-code-graph.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const SCOPE = '@nexgile-technologies-pvt-ltd'
type Resource = { from: string; to: string }

describe('packing the engine', () => {
  it('leaves out what a library does not load', () => {
    expect(['dist/index.js', 'dist/db/schema.sql', 'dist/extraction/wasm/tree-sitter-abap.wasm', 'dist/security/scan.js'].every(shipsInEngine)).toBe(true)
    expect(['dist/index.js.map', 'dist/index.d.ts', 'dist/security/rules/a.yaml', 'dist/viewer/index.html'].some(shipsInEngine)).toBe(false)
  })

  it('takes only the grammars the engine loads from elsewhere', () => {
    const table = "c: 'tree-sitter-c.wasm', objc: 'tree-sitter-objc.wasm'"
    expect(borrowedGrammars(table, ['tree-sitter-objc.wasm', 'tree-sitter-c.wasm', 'tree-sitter-elm.wasm', 'README.md'], ['tree-sitter-c.wasm'])).toEqual(['tree-sitter-objc.wasm'])
  })

  it('packs a library: no scripts, no libraries of the command line, every other one (also one it does not know)', () => {
    const manifest = libraryManifest({
      name: ENGINE_PACKAGE, version: '1.0.0', main: 'dist/index.js',
      dependencies: { ignore: '^7', 'web-tree-sitter': '^0', 'new-library': '^1', commander: '^14', '@clack/prompts': '^1', 'tree-sitter-wasms': '^0' },
    })
    expect(manifest.dependencies).toEqual({ ignore: '^7', 'web-tree-sitter': '^0', 'new-library': '^1' })
    expect(manifest).not.toHaveProperty('scripts')
  })

  it.skipIf(process.platform === 'win32')('writes an archive tar can read, the same each time and in any order', () => {
    const long = `package/${'folder/'.repeat(14)}file-with-a-name.js`
    const entries = [{ path: 'package/b.js', data: Buffer.from('bb') }, { path: long, data: Buffer.from('deep') }, { path: 'package/a.js', data: Buffer.alloc(1024, 'a') }]
    const tar = reproducibleTar(entries)
    expect(Buffer.from(reproducibleTar([...entries].reverse())).equals(Buffer.from(tar))).toBe(true)
    const list = spawnSync('tar', ['-tf', '-'], { input: tar, encoding: 'utf8' })
    expect(list.stdout.trim().split('\n')).toEqual(['package/a.js', 'package/b.js', long])
  })
})

describe('the engine in the desktop packages', () => {
  const config = load(readFileSync(join(ROOT, 'apps', 'electron', 'electron-builder.yml'), 'utf8')) as Record<'mac' | 'win' | 'linux', { extraResources: Resource[] }>

  it('is shipped on every platform, from the scope folder', () => {
    for (const platform of ['mac', 'win', 'linux'] as const) {
      const resources = config[platform].extraResources
      expect(resources).toContainEqual({ from: `node_modules/${SCOPE}`, to: `app/node_modules/${SCOPE}` })
      expect(resources).toContainEqual({ from: '../../packages/code-graph/host', to: 'app/resources/code-graph' })
      // electron-builder drops a node_modules folder at the root of `from`: the engine's libraries would be missing
      expect(resources.map(resource => resource.from)).not.toContain(`node_modules/${ENGINE_PACKAGE}`)
    }
  })

  describe('staged', () => {
    let app: string
    beforeAll(() => {
      app = realpathSync(mkdtempSync(join(tmpdir(), 'code-graph-app-')))
      copyCodeGraph({ rootDir: ROOT, electronDir: app } as BuildConfig)
      cpSync(join(ROOT, 'packages', 'code-graph', 'host'), join(app, 'resources', 'code-graph'), { recursive: true })
    })
    afterAll(() => rmSync(app, { recursive: true, force: true }))

    it('holds the engine with its libraries and nothing for developers', () => {
      const engine = join(app, 'node_modules', ENGINE_PACKAGE)
      const { dependencies } = JSON.parse(readFileSync(join(engine, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
      expect(readdirSync(join(engine, 'node_modules')).sort()).toEqual([...Object.keys(dependencies), 'tree-sitter-wasms'].sort())
      expect(existsSync(join(engine, 'node_modules', 'web-tree-sitter', 'tree-sitter.wasm'))).toBe(true)
      expect(existsSync(join(engine, 'node_modules', 'web-tree-sitter', 'debug'))).toBe(false)
      const files = readdirSync(engine, { recursive: true }) as string[]
      expect(files.filter(file => /\.(?:map|d\.ts)$/.test(file))).toEqual([])
    })

    // The app's own Electron where it is installed (CI), else the machine's Node.js
    const electron = (() => {
      try {
        const path = createRequire(join(ROOT, 'package.json'))('electron') as unknown
        return typeof path === 'string' && existsSync(path) ? path : null
      } catch {
        return null
      }
    })()
    const node = spawnSync('node', ['-p', 'process.versions.bun ? "" : process.version'], { encoding: 'utf8' }).stdout?.trim() ?? ''
    const command = electron ?? (nodeRunsEngine(node) ? 'node' : null)

    it.skipIf(!command)('builds a graph on its own', () => {
      const project = join(app, 'project')
      mkdirSync(project)
      writeFileSync(join(project, 'a.ts'), 'export function one() { return two() }\nexport function two() { return 2 }\n')
      writeFileSync(join(project, 'b.m'), '@implementation Cart\n- (int)total { return 1; }\n@end\n')
      const host = findCodeGraphHost([app])
      expect(host).toBe(join(app, 'resources', 'code-graph', 'host.cjs'))
      const run = spawnSync(command!, [...hostFlags(512), host!, 'build', JSON.stringify({ root: project, store: join(app, 'store'), engineId: ENGINE_ID })], {
        encoding: 'utf8',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        timeout: 60_000,
      })
      expect(run.stdout).toContain('"type":"done"')
      expect(readGraphManifest(join(app, 'store'))).toMatchObject({ files: 2 })
      // `one`, `two`, `Cart` and `total` at least: the borrowed Objective-C grammar was found too
      expect(readGraphManifest(join(app, 'store'))!.symbols).toBeGreaterThanOrEqual(6)
    }, 90_000)
  })
})
