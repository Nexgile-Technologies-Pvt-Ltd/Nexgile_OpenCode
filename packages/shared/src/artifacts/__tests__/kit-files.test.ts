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
  ARTIFACT_KIT_FONTS,
  ARTIFACT_KIT_GUIDANCE,
  ARTIFACT_KIT_LIBRARIES,
  ARTIFACT_KIT_LICENCES,
  validateArtifactKitManifest,
  type ArtifactKitManifestEntry,
} from '../kit-catalog.ts'
import { scriptDataIsSafe } from '../kit.ts'
import { REPO, SOURCE_KIT, readSourceManifest, sourcePathOf } from './kit-source.ts'

const manifest = readSourceManifest()
const byFile = new Map(manifest.files.map(entry => [entry.file, entry]))
const bytesOf = (entry: ArtifactKitManifestEntry) => fs.readFileSync(sourcePathOf(entry))
const textOf = (entry: ArtifactKitManifestEntry) => bytesOf(entry).toString('utf8')
const loaded = manifest.files.filter(entry => /\.(?:js|css)$/.test(entry.file))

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
    expect(total).toBeLessThan(6 * 1024 * 1024)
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
    const guide = fs.readFileSync(path.join(REPO, 'apps', 'electron', 'resources', 'docs', 'artifacts.md'), 'utf8')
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
    for (const entry of loaded.filter(item => item.file.endsWith('.js'))) {
      expect(scriptDataIsSafe(textOf(entry).replace(/<\/(script)/gi, '<\\/$1')), entry.file).toBe(true)
    }
  })
})

describe('the app build', () => {
  it('copies the files taken from node_modules into dist/resources/artifact-kit, checked against the manifest', () => {
    const copy = fs.readFileSync(path.join(REPO, 'apps', 'electron', 'scripts', 'copy-assets.ts'), 'utf8')
    expect(copy).toContain("const kitDir = join('dist', 'resources', 'artifact-kit');")
    expect(copy).toContain('process.exit(1);')
  })

  it('keeps git from converting the kit files, which would break every sha256 on Windows', () => {
    expect(fs.readFileSync(path.join(REPO, '.gitattributes'), 'utf8')).toContain('apps/electron/resources/artifact-kit/** -text')
  })
})
