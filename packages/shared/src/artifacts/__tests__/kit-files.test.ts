/**
 * ART-09 (#242): the bundled kit as it ships: every file pinned, licence-checked and the bytes its manifest
 * says; everything the guidance names is in it; no file a page loads reaches for the network; and the build
 * copies the files it takes from node_modules. Ported from the Coding Agent's kitFiles.spec.ts.
 */
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  ARTIFACT_KIT_APP_LIBRARIES,
  ARTIFACT_KIT_APP_VERSIONS,
  ARTIFACT_KIT_FONTS,
  ARTIFACT_KIT_GUIDANCE,
  ARTIFACT_KIT_LIBRARIES,
  ARTIFACT_KIT_LICENCES,
  artifactKitAppModuleOf,
  validateArtifactKitManifest,
  type ArtifactKitManifestEntry,
  type ArtifactKitAppLibrary,
} from '../kit-catalog.ts'
import { createArtifactKitStore, kitContentType, scriptDataIsSafe } from '../kit.ts'
import { buildAppModule, installedVersionOf, licenceFileText, manifestEntryOf } from '../../../../../scripts/artifact-kit-app.ts'
import { BUILT_APP_MODULES, BUILT_KIT, REPO, SOURCE_KIT, readSourceManifest, sourcePathOf } from './kit-source.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const manifest = readSourceManifest()
const byFile = new Map(manifest.files.map(entry => [entry.file, entry]))
const bytesOf = (entry: ArtifactKitManifestEntry) => fs.readFileSync(sourcePathOf(entry))
const textOf = (entry: ArtifactKitManifestEntry) => bytesOf(entry).toString('utf8')
const loaded = manifest.files.filter(entry => /\.(?:m?js|css)$/.test(entry.file))

/** Every file below `dir`, as forward-slash paths relative to it. */
const listFiles = (dir: string, prefix = ''): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(item => {
    const relative = prefix ? `${prefix}/${item.name}` : item.name
    return item.isDirectory() ? listFiles(path.join(dir, item.name), relative) : [relative]
  })

describe("the kit's manifest", () => {
  it('is valid: every file with a name, an exact version, a shippable licence, a source and its sha256', () => {
    expect(validateArtifactKitManifest(manifest)).toEqual([])
    expect(manifest.files.length).toBeGreaterThan(30)
    for (const entry of manifest.files) {
      expect(ARTIFACT_KIT_LICENCES as readonly string[], entry.file).toContain(entry.license)
      expect(entry.source, entry.file).toMatch(/^npm:(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+\/\S+$|^nexgile-code /)
      if (entry.source.startsWith('npm:')) {
        expect(entry.source, entry.file).toContain(`@${entry.version}/`)
        expect(fs.existsSync(path.join(SOURCE_KIT, entry.licenseFile ?? '-')), `${entry.file}: licence text`).toBe(true)
      }
    }
  })

  it("matches every file's bytes, kept in the kit or copied from node_modules", () => {
    for (const entry of manifest.files) {
      const found = createHash('sha256').update(bytesOf(entry)).digest('hex')
      expect(found, `${entry.file} from ${sourcePathOf(entry)}`).toBe(entry.sha256)
    }
  })

  it('copies only from the installed version of the dependency it names', () => {
    for (const entry of manifest.files.filter(item => item.copiedFrom)) {
      const pkg = /^((?:@[^/]+\/)?[^/]+)\//.exec(entry.copiedFrom!)![1]!
      const installed = JSON.parse(fs.readFileSync(path.join(REPO, 'node_modules', pkg, 'package.json'), 'utf8'))
      expect([entry.file, installed.version, installed.license]).toEqual([entry.file, entry.version, 'MIT'])
    }
  })

  it("names every file kept in the kit's folder", () => {
    const named = new Set(manifest.files.flatMap(entry => [entry.file, entry.licenseFile ?? []].flat()))
    for (const file of listFiles(SOURCE_KIT)) {
      if (file !== 'manifest.json') expect(named.has(file), file).toBe(true)
    }
  })

  it("ships fonts as woff2 only, every family's stylesheet naming files the kit holds", () => {
    const fontFiles = manifest.files.filter(entry => /\.(?:woff2?|ttf|otf)$/.test(entry.file))
    expect(fontFiles.length).toBeGreaterThanOrEqual(40)
    expect(fontFiles.every(entry => entry.file.endsWith('.woff2'))).toBe(true)
    for (const font of ARTIFACT_KIT_FONTS) {
      const css = textOf(byFile.get(font.file)!)
      const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map(match => `fonts/${match[1]}`)
      expect(css, font.family).toContain(`font-family: "${font.family}";`)
      expect(urls.length, font.family).toBeGreaterThan(0)
      for (const url of urls) expect(byFile.get(url)?.license, url).toBe('OFL-1.1')
    }
  })

  it('stays a reasonable size', () => {
    const total = manifest.files.reduce((sum, entry) => sum + bytesOf(entry).length, 0)
    // 7 MB: the app-artifact modules (ART-66, about 1.35 MB) and the Lucide icons (ART-63) together pass the old 6 MB.
    // 8 MB: Mermaid 11.16.1 has 3.6 MB where 11.10.0 had 2.7, and older versions have known weaknesses.
    expect(total).toBeLessThan(8 * 1024 * 1024)
  })
})

describe('what the guidance names', () => {
  const named = [...ARTIFACT_KIT_GUIDANCE.matchAll(/kit:([\w./-]+\.(?:js|css|woff2))\b/g)].map(match => match[1]!)

  it('is in the kit, every file of it', () => {
    // Eleven library files (icons.js since ART-63, ui.js since ART-77), ui.css and the twelve design styles, and the twelve font stylesheets
    expect(new Set(named).size).toBe(36)
    for (const file of named) expect(byFile.has(file), file).toBe(true)
  })

  it('is the version the kit ships, for every library', () => {
    for (const library of Object.values(ARTIFACT_KIT_LIBRARIES)) {
      for (const file of library.files) {
        const entry = byFile.get(file)!
        expect(entry.version, file).toBe(entry.source.startsWith('npm:') ? library.version : '1.0.0')
        expect(named, file).toContain(file)
      }
      if (library.license !== 'Apache-2.0') expect(ARTIFACT_KIT_GUIDANCE).toContain(`${library.name} ${library.version}`)
    }
  })

  it('names a dozen open-licence families, each with a fallback stack ending in a generic family', () => {
    expect(ARTIFACT_KIT_FONTS.length).toBe(12)
    expect(new Set(ARTIFACT_KIT_FONTS.map(font => font.role))).toEqual(new Set(['display', 'body', 'data']))
    for (const font of ARTIFACT_KIT_FONTS) {
      expect(font.stack, font.family).toMatch(new RegExp(`^"${font.family}", .+, (?:serif|sans-serif|monospace)$`))
      expect(ARTIFACT_KIT_GUIDANCE).toContain(`(kit:${font.file}`)
    }
  })

  it('is what the artifacts guide tells the agent', () => {
    const guide = fs.readFileSync(path.join(AGENT_RESOURCES_ROOT, 'resources', 'docs', 'artifacts.md'), 'utf8')
    expect(guide).toContain(ARTIFACT_KIT_GUIDANCE)
  })
})

describe('no kit file reaches for the network', () => {
  /** What would make a browser load something from another host. */
  const LOADS: Array<[string, RegExp]> = [
    ['a remote url()', /url\(\s*\\?["']?\s*(?:https?:)?\/\//i],
    ['a remote @import', /@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i],
    ['a remote src or href', /\b(?:src|href)\s*=\s*\\?["']?\s*(?:https?:)?\/\/[\w-]/i],
    ['a remote import', /\bimport\b[^;"'`]{0,200}?["'`]\s*(?:https?:)?\/\//i],
    ['a fetch() call', /(?<![.\w$])fetch\s*\((?!\s*\)\s*\{)/],
    ['a request object', /\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource|Worker|SharedWorker)\b/],
    ['a beacon or a worker script', /\b(?:sendBeacon|importScripts)\s*\(/],
    ['a remote source map', /sourceMappingURL\s*=\s*(?:https?:)?\/\//i],
  ]

  it('in any script or stylesheet a page loads', () => {
    expect(loaded.length).toBeGreaterThanOrEqual(15)
    for (const entry of loaded) {
      const text = textOf(entry)
      for (const [what, pattern] of LOADS) {
        const found = pattern.exec(text)
        expect(found ? `${what}: ${text.slice(Math.max(0, found.index - 60), found.index + 80)}` : '', entry.file).toBe('')
      }
    }
  })

  it('finds each kind of load when it is there', () => {
    for (const sample of [
      'src: url(https://fonts.gstatic.com/x.woff2)',
      '@import "//fonts.googleapis.com/css2?family=Inter";',
      "el.innerHTML = '<img src=\"https://example.com/a.png\">'",
      'import x from "https://esm.sh/x"',
      'fetch("/api")',
      'new XMLHttpRequest()',
      'navigator.sendBeacon(u, d)',
      '//# sourceMappingURL=https://example.com/x.map',
    ]) expect(LOADS.some(([, pattern]) => pattern.test(sample)), sample).toBe(true)
    for (const harmless of ['t.fetch().text', 'class L{fetch(){return 1}}', 'createElementNS("http://www.w3.org/2000/svg","g")', '/*! MIT License: http://en.wikipedia.org/wiki/MIT_License */']) {
      expect(LOADS.some(([, pattern]) => pattern.test(harmless)), harmless).toBe(false)
    }
  })

  it("and the kit's own files name no web address at all", () => {
    for (const entry of manifest.files.filter(item => item.source.startsWith('nexgile-code'))) {
      expect(textOf(entry), entry.file).not.toMatch(/https?:|\/\/[\w-]+\./)
    }
  })

  it('each script can be put inline: the parser ends it where the inliner ends it', () => {
    for (const entry of loaded.filter(item => /\.m?js$/.test(item.file))) {
      expect(scriptDataIsSafe(textOf(entry).replace(/<\/(script)/gi, '<\\/$1')), entry.file).toBe(true)
    }
  })
})

describe('the app libraries (ART-66)', () => {
  const libraries = Object.values(ARTIFACT_KIT_APP_LIBRARIES)
  const builtOf = (file: string) => BUILT_APP_MODULES.find(module => module.file === file)!

  it('are in the manifest, each built from the installed version of its package', () => {
    expect(libraries.map(library => library.files[0])).toEqual(['app/react.mjs', 'app/react-dom-client.mjs', 'app/lucide-react.mjs', 'app/recharts.mjs', 'app/nexgile-ui.mjs', 'app/nexgile-artifact.mjs'])
    for (const library of libraries) {
      const entry = byFile.get(library.files[0])!
      expect(entry, library.files[0]).toBeDefined()
      expect([entry.builtFrom, entry.version, entry.license, entry.licenseFile]).toEqual([library.package, library.version, library.license, library.licenseFile])
      // @nexgile/ui (ART-69) is written here, not installed: its version is the catalog's
      if (!(library as ArtifactKitAppLibrary).source) expect(installedVersionOf(library.package), library.package).toBe(library.version)
      // The manifest says what a fresh build writes, so `bun run artifacts:app-kit` has nothing to change
      expect(entry as unknown).toEqual(manifestEntryOf(builtOf(entry.file)))
    }
  })

  it('build the same bytes every time', async () => {
    const again = await buildAppModule(ARTIFACT_KIT_APP_LIBRARIES.react)
    expect(again.sha256).toBe(builtOf('app/react.mjs').sha256)
  })

  it('import only React and ReactDOM from outside themselves, so an app has one React', () => {
    expect(Object.fromEntries(BUILT_APP_MODULES.map(module => [module.file, module.imports]))).toEqual({
      'app/react.mjs': [],
      'app/react-dom-client.mjs': ['react'],
      'app/lucide-react.mjs': ['react'],
      'app/recharts.mjs': ['react', 'react-dom'],
      // ART-69: our components keep Recharts outside too, so an app with charts has one Recharts
      'app/nexgile-ui.mjs': ['react', 'react-dom', 'recharts'],
      // ART-70: the hooks need React alone
      'app/nexgile-artifact.mjs': ['react'],
    })
    for (const module of BUILT_APP_MODULES) {
      const text = module.bytes.toString('utf8')
      // No CommonJS left over: a browser has no require
      expect(text, module.file).not.toMatch(/\b__require\(|\brequire\(\s*["']/)
      // Production builds: React's development warnings are not in them
      expect(text, module.file).not.toMatch(/(?<![\w$])Warning: /)
      for (const name of module.imports) expect(artifactKitAppModuleOf(name), name).toBeDefined()
    }
  })

  it('answer every name an app may import, and no other', () => {
    expect(['react', 'react/jsx-runtime', 'react-dom/client', 'react-dom', 'lucide-react', 'recharts', '@nexgile/ui', '@nexgile/artifact'].map(artifactKitAppModuleOf)).toEqual([
      'app/react.mjs',
      'app/react.mjs',
      'app/react-dom-client.mjs',
      'app/react-dom-client.mjs',
      'app/lucide-react.mjs',
      'app/recharts.mjs',
      'app/nexgile-ui.mjs',
      'app/nexgile-artifact.mjs',
    ])
    for (const name of ['@nexgile/ui/charts', '@nexgile/artifact/hooks', '@nexgile/shared', 'lodash', 'react-dom/server', 'recharts/es6/index.js', 'lucide-react/dynamic', '']) expect(artifactKitAppModuleOf(name), name).toBeUndefined()
    expect(ARTIFACT_KIT_APP_VERSIONS).toBe(
      'React 18.3.1 ("react", "react/jsx-runtime"), ReactDOM 18.3.1 ("react-dom/client", "react-dom"), Lucide React 0.561.0 ("lucide-react"), Recharts 3.10.1 ("recharts"), Nexgile UI for apps 1.0.0 ("@nexgile/ui"), Nexgile artifact hooks for apps 1.0.0 ("@nexgile/artifact")',
    )
  })

  it('name every package they hold, with a licence the kit may ship and its text', () => {
    const shippable = new Set<string>(ARTIFACT_KIT_LICENCES)
    for (const module of BUILT_APP_MODULES) {
      const text = fs.readFileSync(path.join(SOURCE_KIT, ...module.library.licenseFile.split('/')), 'utf8')
      expect(text, module.library.licenseFile).toBe(licenceFileText(module))
      if (module.library.source) {
        // Written here (ART-69): no npm package's code in it, and our own licence
        expect(module.packages, module.file).toEqual([])
        expect(text).toContain('Apache License')
        continue
      }
      expect(module.packages[0]?.name).toBe(module.library.package)
      for (const pkg of module.packages) {
        expect(text, module.file).toContain(`${pkg.name} ${pkg.version} (${pkg.license})`)
        expect(module.bytes.toString('utf8').split('\n')[0], module.file).toContain(`${pkg.name} ${pkg.version} (${pkg.license})`)
        for (const licence of pkg.license.replace(/[()]/g, '').split(/\s+(?:AND|OR)\s+/)) expect(shippable.has(licence), `${pkg.name}: ${licence}`).toBe(true)
      }
    }
    expect(BUILT_APP_MODULES.find(module => module.file === 'app/react-dom-client.mjs')!.packages.map(pkg => pkg.name)).toEqual(['react-dom', 'scheduler'])
  })

  it('stay within 1.5 MB in all, before compression, each the size the manifest records', () => {
    for (const module of BUILT_APP_MODULES) expect(byFile.get(module.file)!.bytes, module.file).toBe(module.bytes.length)
    const total = BUILT_APP_MODULES.reduce((sum, module) => sum + module.bytes.length, 0)
    expect(total).toBeLessThan(1.5 * 1024 * 1024)
  })

  it('are served by the kit store as JavaScript, checked against the manifest', async () => {
    // The built kit as dist/resources/artifact-kit holds it: the manifest beside the built modules
    fs.copyFileSync(path.join(SOURCE_KIT, 'manifest.json'), path.join(BUILT_KIT, 'manifest.json'))
    const store = createArtifactKitStore(BUILT_KIT)
    for (const library of libraries) {
      const read = await store.read(library.files[0])
      expect(read.ok, library.files[0]).toBe(true)
      expect(kitContentType(library.files[0])).toBe('text/javascript; charset=utf-8')
    }
    fs.appendFileSync(path.join(BUILT_KIT, 'app', 'react.mjs'), '\n')
    const changed = await createArtifactKitStore(BUILT_KIT).read('app/react.mjs')
    expect(changed.ok ? 'served' : changed.reason).toBe('integrity')
    fs.writeFileSync(path.join(BUILT_KIT, 'app', 'react.mjs'), builtOf('app/react.mjs').bytes)
  })
})

describe('the app build', () => {
  it('builds the app libraries into dist/resources/artifact-kit, checked against the manifest', () => {
    const copy = fs.readFileSync(path.join(REPO, 'apps', 'electron', 'scripts', 'copy-assets.ts'), 'utf8')
    expect(copy).toContain('const built = await writeAppModules(kitDir);')
    expect(copy).toMatch(/entry\.sha256 !== module\.sha256\) \{\n[^\n]+\n\s+process\.exit\(1\);/)
  })

  it('copies the files taken from node_modules into dist/resources/artifact-kit, checked against the manifest', () => {
    const copy = fs.readFileSync(path.join(REPO, 'apps', 'electron', 'scripts', 'copy-assets.ts'), 'utf8')
    expect(copy).toContain("const kitDir = join(RESOURCES, 'artifact-kit');")
    expect(copy).toContain('process.exit(1);')
  })

  it('keeps git from converting the kit files, which would break every sha256 on Windows', () => {
    expect(fs.readFileSync(path.join(REPO, '.gitattributes'), 'utf8')).toContain('packages/agent-resources/resources/artifact-kit/** -text')
  })
})
