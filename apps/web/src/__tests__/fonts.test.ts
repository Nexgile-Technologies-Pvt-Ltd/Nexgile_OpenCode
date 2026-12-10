/**
 * The self-hosted fonts (WEB-10 step 5, packages/ui's styles/fonts.css, which the desktop's windows
 * load too): Inter and JetBrains Mono, each file from the pinned packages with the package's own
 * unicode-range, and no third-party URL; plus the licence notice the build ships beside them.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { cssExternalUrls } from '../../build/csp-plugin'
import { fontNotices } from '../../build/font-notices'

const SRC = resolve(import.meta.dir, '..')
const FONTS_CSS = resolve(SRC, '../../../packages/ui/src/styles/fonts.css')
const css = readFileSync(FONTS_CSS, 'utf8')
const require = createRequire(join(SRC, 'noop.js'))
const packageDir = (name: string) => dirname(require.resolve(`${name}/package.json`))

interface Face { family: string; weight: string; style: string; display: string; file: string; range: string; format: string }

function faces(text: string, filePrefix: RegExp): Face[] {
  return [...text.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(match => {
    const body = match[1]!
    const read = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(body)?.[1]?.trim() ?? ''
    const src = /url\(["']?([^"')]+)["']?\)\s*format\(["']?([^"')]+)["']?\)/.exec(body)
    return {
      family: read('font-family').replace(/^['"]|['"]$/g, ''),
      weight: read('font-weight'),
      style: read('font-style'),
      display: read('font-display'),
      file: (src?.[1] ?? '').replace(filePrefix, ''),
      format: src?.[2] ?? '',
      range: read('unicode-range'),
    }
  })
}

const ours = faces(css, /^.*\/files\//)
const inter = ours.filter(face => face.family === 'Inter')
const mono = ours.filter(face => face.family === 'JetBrains Mono')

describe('fonts.css', () => {
  test('only Inter and JetBrains Mono, under the family names base.css and tokens.css use', () => {
    expect(new Set(ours.map(face => face.family))).toEqual(new Set(['Inter', 'JetBrains Mono']))
    expect(readFileSync(resolve(SRC, '../../../packages/ui/src/styles/base.css'), 'utf8')).toContain('"Inter"')
    expect(readFileSync(resolve(SRC, '../../../packages/ui/src/styles/tokens.css'), 'utf8')).toContain('"JetBrains Mono"')
  })

  test('Inter: the optical size files at weights 400 to 700, every subset of the package', () => {
    const packaged = faces(readFileSync(join(packageDir('@fontsource-variable/inter'), 'opsz.css'), 'utf8'), /^\.\/files\//)
    expect(inter.map(face => face.file).sort()).toEqual(packaged.map(face => face.file).sort())
    for (const face of inter) {
      expect(face).toMatchObject({ weight: '400 700', style: 'normal', display: 'swap', format: 'woff2' })
      expect(face.file).toMatch(/^inter-[a-z-]+-opsz-normal\.woff2$/)
      expect(face.range).toBe(packaged.find(p => p.file === face.file)!.range)
    }
    expect(inter).toHaveLength(7)
  })

  test('JetBrains Mono: 400 and 500, every subset of the package', () => {
    const dir = packageDir('@fontsource/jetbrains-mono')
    for (const weight of ['400', '500']) {
      const packaged = faces(readFileSync(join(dir, `${weight}.css`), 'utf8'), /^\.\/files\//)
      const mine = mono.filter(face => face.weight === weight)
      expect(mine.map(face => face.file).sort(), weight).toEqual(packaged.map(face => face.file.replace(/\.woff2.*$/, '.woff2')).sort())
      for (const face of mine) {
        expect(face).toMatchObject({ style: 'normal', display: 'swap', format: 'woff2' })
        expect(face.range).toBe(packaged.find(p => p.file.startsWith(face.file))!.range)
      }
    }
    expect(mono).toHaveLength(12)
  })

  test('every file exists in its package, and nothing is loaded from another origin', () => {
    for (const match of css.matchAll(/url\(["']([^"']+)["']\)/g)) {
      const [pkgScope, pkgName, ...rest] = match[1]!.split('/')
      expect(existsSync(join(packageDir(`${pkgScope}/${pkgName}`), ...rest)), match[1]).toBe(true)
    }
    expect(cssExternalUrls(css)).toEqual([])
  })

  test('the shell entry imports it, through the package export that names this file', () => {
    expect(readFileSync(join(SRC, 'main.tsx'), 'utf8')).toContain("import '@nexgile/ui/styles/fonts.css'")
    expect(require.resolve('@nexgile/ui/styles/fonts.css')).toBe(FONTS_CSS)
  })
})

describe('the font licence notice', () => {
  test('names both packages with their version and licence, with the OFL text', () => {
    const text = fontNotices(join(SRC, '..', 'build'))
    expect(text).toContain('@fontsource-variable/inter 5.3.0 (OFL-1.1)')
    expect(text).toContain('@fontsource/jetbrains-mono 5.3.0 (OFL-1.1)')
    expect(text.match(/SIL Open Font License, Version 1\.1/g)?.length).toBeGreaterThanOrEqual(2)
  })
})
