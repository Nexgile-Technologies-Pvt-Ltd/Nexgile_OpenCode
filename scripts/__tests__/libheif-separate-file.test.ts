/**
 * DSK-14 (#441): libheif-js (LGPL-3.0) is never bundled into main.cjs. The owner approved it only as its own file
 * that a person can replace: every build of main.cjs aliases `libheif-js/wasm-bundle` to the shim
 * (apps/electron/src/main/shims/libheif-js.cjs), the asset copy puts the library at
 * dist/resources/libheif/libheif-bundle.js, and the shim loads it from there (scripts/build/libheif.ts).
 *
 * The bundle cases run esbuild for real with each build's own aliases and externals, read from where the build
 * reads them, so dropping the alias from any of them fails here; then the bundle decodes a real HEIC through the
 * copied file, and a replaced file is the one that loads. The web app keeps to the same condition (#2215): its build copies the
 * library as it is, and a worker loads it from its own address.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import * as esbuild from 'esbuild'
import { copyLibheif, installedLibheifBundle, LIBHEIF_IMPORT, LIBHEIF_RESOURCE, LIBHEIF_SHIM, libheifInputs } from '../build/libheif'
import { CLOUD_ENTRIES } from '../licenses/collect'

const REPO = resolve(import.meta.dir, '../..')
const ELECTRON = join(REPO, 'apps', 'electron')

// The 320x240 HEIC of packages/server-core/src/services/heic.test.ts (made with `sips -s format heic`)
const HEIC = Buffer.from(/HEIC_FIXTURE_BASE64 =\s*'([^']+)'/.exec(readFileSync(join(REPO, 'packages/server-core/src/services/heic.test.ts'), 'utf8'))![1]!, 'base64')

interface MainBuild {
  name: string
  /** The folder esbuild runs in: relative aliases resolve against it */
  cwd: string
  alias: Record<string, string>
  external: string[]
}

/** `--alias:a=b` and `--external:x` of a command line (the package.json scripts, scripts/electron-build-main.ts). */
function flagsOf(args: string[]): Pick<MainBuild, 'alias' | 'external'> {
  const alias: Record<string, string> = {}
  const external: string[] = []
  for (const arg of args) {
    const a = /^--alias:([^=]+)=(.+)$/.exec(arg)
    if (a) alias[a[1]!] = a[2]!
    const e = /^--external:(.+)$/.exec(arg)
    if (e) external.push(e[1]!)
  }
  return { alias, external }
}

/** Every build of main.cjs, with the aliases and externals it passes to esbuild. */
function mainBuilds(): MainBuild[] {
  const scripts = (JSON.parse(readFileSync(join(ELECTRON, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
  const fromScript = (name: string): MainBuild => ({ name: `apps/electron ${name}`, cwd: ELECTRON, ...flagsOf(scripts[name]!.split(/\s+/)) })
  const buildMain = readFileSync(join(REPO, 'scripts/electron-build-main.ts'), 'utf8')
  const dev = readFileSync(join(REPO, 'scripts/electron-dev.ts'), 'utf8')
  const devAlias: Record<string, string> = {}
  for (const m of /const MAIN_PROCESS_ALIAS[^{]*\{([\s\S]*?)\};/.exec(dev)![1]!.matchAll(/"([^"]+)":\s*join\(ROOT_DIR,\s*"([^"]+)"\)/g)) devAlias[m[1]!] = join(REPO, m[2]!)
  const devExternal = [.../const MAIN_BUNDLE_EXTERNALS = \[([^\]]*)\]/.exec(dev)![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!)
  return [
    fromScript('build:main'),
    fromScript('build:main:win'),
    { name: 'scripts/electron-build-main.ts', cwd: REPO, ...flagsOf([...buildMain.matchAll(/"(--(?:alias|external):[^"]+)"/g)].map((m) => m[1]!)) },
    { name: 'scripts/electron-dev.ts', cwd: REPO, alias: devAlias, external: devExternal },
  ]
}

// heic-decode as heic-convert loads it in main.cjs, run in Node as Electron's main process runs it
const ENTRY = `
const decode = require('heic-decode')
decode({ buffer: require('fs').readFileSync(process.argv[2]) }).then(
  (image) => console.log(JSON.stringify({ width: image.width, height: image.height, bytes: image.data.length })),
  (error) => { console.error(String(error && error.message || error)); process.exit(3) },
)
`

// Under node_modules/.cache, so the development fallback's require('libheif-js/...') finds the installed package
const CACHE = join(REPO, 'node_modules', '.cache')
mkdirSync(CACHE, { recursive: true })
const temp = mkdtempSync(join(CACHE, 'libheif-test-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))
let serial = 0

/** Bundles ENTRY into <dist>/main.cjs with a build's aliases and externals; returns dist and the metafile. */
async function bundle(build: Pick<MainBuild, 'cwd' | 'alias' | 'external'>) {
  const dist = join(temp, `build-${serial++}`, 'dist')
  const result = await esbuild.build({
    stdin: { contents: ENTRY, resolveDir: join(REPO, 'packages', 'server-core'), sourcefile: 'entry.cjs', loader: 'js' },
    absWorkingDir: build.cwd,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: join(dist, 'main.cjs'),
    metafile: true,
    alias: build.alias,
    external: build.external,
    logLevel: 'silent',
  })
  return { dist, metafile: result.metafile! }
}

function run(dist: string) {
  const heic = join(dist, '..', 'image.heic')
  writeFileSync(heic, HEIC)
  const result = spawnSync('node', [join(dist, 'main.cjs'), heic], { encoding: 'utf8', timeout: 60_000 })
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() }
}

describe('the web app serves libheif-js as a file of its own', () => {
  test('its code asks for the address of that file and never for its code, and the list of licences says so', async () => {
    const named: string[] = []
    for (const folder of ['apps/web/src', 'packages/ui/src', 'packages/app-ui/src'])
      for await (const file of new Bun.Glob('**/*.{ts,tsx,js,mjs}').scan({ cwd: join(REPO, folder) }))
        for (const [, name] of readFileSync(join(REPO, folder, file), 'utf8').matchAll(/['"]((?:libheif-js|heic-decode|heic-convert|heic2any)(?:\/[^'"]*)?)['"]/g)) named.push(`${folder}/${file.replaceAll('\\', '/')}: ${name}`)
    expect(named).toEqual(['apps/web/src/host/files/photo-maker.ts: libheif-js/libheif-wasm/libheif-bundle.mjs?url'])
    expect(CLOUD_ENTRIES['apps/web']!.ownFiles).toEqual(['libheif-js'])
  })
})

describe('libheif-js stays out of main.cjs', () => {
  test('every build of main.cjs aliases libheif-js/wasm-bundle to the shim', () => {
    const builds = mainBuilds()
    expect(builds.map((b) => b.name)).toEqual(['apps/electron build:main', 'apps/electron build:main:win', 'scripts/electron-build-main.ts', 'scripts/electron-dev.ts'])
    for (const build of builds) {
      const target = build.alias[LIBHEIF_IMPORT]
      expect({ build: build.name, shim: target && resolve(build.cwd, target) }).toEqual({ build: build.name, shim: join(REPO, LIBHEIF_SHIM) })
    }
  })

  for (const build of mainBuilds()) {
    test(`${build.name}: the bundle has no input from libheif-js, and decodes a HEIC through dist/resources/${LIBHEIF_RESOURCE}`, async () => {
      const { dist, metafile } = await bundle(build)
      expect(libheifInputs(metafile)).toEqual([])
      expect(Object.keys(metafile.inputs).map((input) => relative(REPO, resolve(build.cwd, input)))).toContain(join(LIBHEIF_SHIM))
      // The 2 MB library is not in the bundle
      expect(statSync(join(dist, 'main.cjs')).size).toBeLessThan(200_000)

      copyLibheif(join(dist, 'resources'))
      expect(readFileSync(join(dist, 'resources', LIBHEIF_RESOURCE))).toEqual(readFileSync(installedLibheifBundle()))
      expect(readFileSync(join(dist, 'resources', 'libheif', 'LICENSE'), 'utf8')).toContain('GNU LESSER GENERAL PUBLIC LICENSE')
      const decoded = run(dist)
      expect(decoded.stderr).toBe('')
      expect(JSON.parse(decoded.stdout)).toEqual({ width: 320, height: 240, bytes: 320 * 240 * 4 })
    }, 120_000)
  }

  test('without the alias, esbuild bundles libheif-js, and the check names its files (what copy-assets.ts fails the build on)', async () => {
    const build = mainBuilds()[0]!
    const alias = Object.fromEntries(Object.entries(build.alias).filter(([from]) => from !== LIBHEIF_IMPORT))
    const { dist, metafile } = await bundle({ ...build, alias })
    expect(libheifInputs(metafile)).toEqual(['../../node_modules/libheif-js/libheif-wasm/libheif-bundle.js', '../../node_modules/libheif-js/wasm-bundle.js'])
    expect(statSync(join(dist, 'main.cjs')).size).toBeGreaterThan(1_500_000)
    expect(libheifInputs({ inputs: { 'node_modules\\libheif-js\\wasm-bundle.js': {}, 'node_modules/heic-decode/index.js': {} } })).toEqual(['node_modules\\libheif-js\\wasm-bundle.js'])
  }, 120_000)

  test('a person can replace the library: main.cjs loads whatever dist/resources/libheif/libheif-bundle.js is', async () => {
    const { dist } = await bundle(mainBuilds()[0]!)
    mkdirSync(join(dist, 'resources', 'libheif'), { recursive: true })
    writeFileSync(join(dist, 'resources', LIBHEIF_RESOURCE), "module.exports = () => { throw new Error('the replaced libheif was loaded') }\n")
    const replaced = run(dist)
    expect(replaced.status).not.toBe(0)
    expect(replaced.stderr).toContain('the replaced libheif was loaded')
  }, 120_000)

  test('a development build without the copied file loads the installed package', async () => {
    const { dist } = await bundle(mainBuilds()[3]!)
    expect(existsSync(join(dist, 'resources'))).toBe(false)
    expect(JSON.parse(run(dist).stdout)).toEqual({ width: 320, height: 240, bytes: 320 * 240 * 4 })
  }, 120_000)
})
