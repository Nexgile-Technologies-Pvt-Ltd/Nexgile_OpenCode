/**
 * ART-52 (#289): the design styles. Every style is complete in light and dark, keeps WCAG AA for each
 * text/ground pair a component draws, names only kit fonts, and the kit's stylesheets are the ones the
 * source writes (bun run artifacts:design-kit).
 */
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DESIGN_KIT_FONT_FILES,
  DESIGN_STYLES,
  designStyleCss,
  designStyleFile,
  designStylesCatalogMarkdown,
  getDesignStyle,
  type DesignStyleColors,
} from '../design-styles.ts'
import { ARTIFACT_KIT_FONTS } from '../kit-catalog.ts'
import { SOURCE_KIT, readSourceManifest } from './kit-source.ts'

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1, 7), 16)
  const channel = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** The text/ground pairs the kit's components draw, with the ratio each must keep. */
function pairs(c: DesignStyleColors): Array<[string, string, string, number]> {
  return [
    ['ink on paper', c.ink, c.paper, 4.5],
    ['ink on surface', c.ink, c.surface, 4.5],
    ['ink on well', c.ink, c.well, 4.5],
    ['ink on accent-soft', c.ink, c.accentSoft, 4.5],
    ['muted on paper', c.muted, c.paper, 4.5],
    ['muted on surface', c.muted, c.surface, 4.5],
    ['muted on well', c.muted, c.well, 4.5],
    ['accent on paper', c.accent, c.paper, 4.5],
    ['accent on surface', c.accent, c.surface, 4.5],
    ['accent on accent-soft', c.accent, c.accentSoft, 4.5],
    ['accent-ink on accent', c.accentInk, c.accent, 4.5],
    ['paper on ink (inverse)', c.paper, c.ink, 4.5],
    ['accent-2 on paper', c.accent2, c.paper, 3],
    ['good on surface', c.good, c.surface, 4.5],
    ['warn on surface', c.warn, c.surface, 4.5],
    ['bad on surface', c.bad, c.surface, 4.5],
    ['ink on hero', c.ink, c.heroFrom, 4.5],
    ['ink on hero end', c.ink, c.heroTo, 4.5],
  ]
}

describe('design styles', () => {
  it('has twelve distinct styles with unique ids, names and accents', () => {
    expect(DESIGN_STYLES.length).toBe(12)
    expect(new Set(DESIGN_STYLES.map(s => s.id)).size).toBe(12)
    expect(new Set(DESIGN_STYLES.map(s => s.light.accent)).size).toBe(12)
    expect(getDesignStyle('Midnight')?.id).toBe('midnight')
    expect(getDesignStyle('nope')).toBeUndefined()
  })

  for (const style of DESIGN_STYLES) {
    for (const theme of ['light', 'dark'] as const) {
      it(`${style.id} ${theme}: every text keeps WCAG AA on its ground`, () => {
        const c = style[theme]
        const failing = pairs(c)
          .map(([name, fg, bg, min]) => ({ name, ratio: Math.round(contrast(fg, bg) * 100) / 100, min }))
          .filter(p => p.ratio < p.min)
        expect(failing).toEqual([])
      })

      it(`${style.id} ${theme}: eight chart colours, each 3:1 on the paper`, () => {
        const c = style[theme]
        expect(c.chart.length).toBe(8)
        const weak = c.chart.filter(colour => contrast(colour, c.paper) < 3)
        expect(weak).toEqual([])
      })
    }

    it(`${style.id}: only kit fonts, each with its files`, () => {
      const kit = new Set(ARTIFACT_KIT_FONTS.map(f => f.family))
      for (const family of [style.fonts.display, style.fonts.text, style.fonts.mono]) {
        expect(kit.has(family), family).toBe(true)
        expect(DESIGN_KIT_FONT_FILES[family]?.length, family).toBeGreaterThan(0)
      }
    })
  }

  it('lists every font file the kit has', () => {
    const manifest = new Set(readSourceManifest().files.map(entry => entry.file))
    for (const files of Object.values(DESIGN_KIT_FONT_FILES)) {
      for (const [file] of files) expect(manifest.has(`fonts/${file}`), file).toBe(true)
    }
  })

  it('writes no colour outside custom properties, and dark values for both the preference and data-theme', () => {
    for (const style of DESIGN_STYLES) {
      const css = designStyleCss(style)
      expect(css).toContain('@media (prefers-color-scheme: dark)')
      expect(css).toContain(':root:not([data-theme="light"])')
      expect(css).toContain(':root[data-theme="dark"]')
      for (const line of css.split('\n')) {
        if (/#[0-9a-f]{6}\b|rgb\(/i.test(line)) expect(line.trim(), style.id).toMatch(/^--[\w-]+:/)
      }
    }
  })

  it('the kit holds the stylesheets the source writes, pinned in the manifest', () => {
    const manifest = new Map(readSourceManifest().files.map(entry => [entry.file, entry.sha256]))
    for (const style of DESIGN_STYLES) {
      const file = designStyleFile(style.id)
      const onDisk = readFileSync(join(SOURCE_KIT, file), 'utf8')
      expect(onDisk, `${file} is stale: run bun run artifacts:design-kit`).toBe(designStyleCss(style))
      expect(manifest.get(file)).toBe(createHash('sha256').update(onDisk).digest('hex'))
    }
    const ui = readFileSync(join(SOURCE_KIT, 'ui.css'))
    expect(manifest.get('ui.css'), 'ui.css changed: run bun run artifacts:design-kit').toBe(createHash('sha256').update(ui).digest('hex'))
  })

  it('kit:ui.css writes no colour literal: every colour comes from a token', () => {
    const css = readFileSync(join(SOURCE_KIT, 'ui.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/gi)).toBeNull()
  })

  it('the html guide names every component class kit:ui.css has', () => {
    const css = readFileSync(join(SOURCE_KIT, 'ui.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const guide = readFileSync(join(SOURCE_KIT, '..', 'docs', 'artifact-types', 'html.md'), 'utf8')
    const classes = [...new Set([...css.matchAll(/\.(ui-[a-z0-9-]+)/g)].map(m => m[1]!))]
    const missing = classes.filter(name => !guide.includes(`\`${name}\``) && !guide.includes(`\`--${name.split('--')[1]}\``))
    expect(missing).toEqual([])
  })

  it('the catalog names every style', () => {
    const table = designStylesCatalogMarkdown()
    for (const style of DESIGN_STYLES) expect(table).toContain(`\`${style.id}\``)
  })
})
