/**
 * The artifact design tokens (ART-12, #245): every light token has a dark value in both dark blocks, the
 * stylesheets in the repo are the ones the module writes, contrast holds in both themes, and the default
 * look stays clear of ART-06's avoid list.
 */
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ARTIFACT_CHART_PALETTE_SIZE,
  ARTIFACT_COLOR_TOKEN_NAMES,
  ARTIFACT_COLOR_TOKENS,
  ARTIFACT_STATIC_TOKENS,
  ARTIFACT_THEMES,
  artifactChartColors,
  artifactScopedThemeCss,
  artifactThemeCss,
  contrastRatio,
  hexToHsl,
} from '../design-tokens.ts'
import { ARTIFACT_KIT_LIBRARIES } from '../kit-catalog.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..')
const UI_CSS = join(REPO, 'packages', 'ui', 'src', 'styles', 'artifact-theme.css')
const KIT = join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit')

/** The `--art-*` declarations of the block a selector opens, in the CSS text. */
function blockTokens(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`no block for ${selector}`)
  const end = css.indexOf('}', start)
  const tokens = new Map<string, string>()
  for (const match of css.slice(start, end).matchAll(/--art-([\w-]+):\s*([^;]+);/g)) tokens.set(match[1]!, match[2]!.trim())
  return tokens
}

describe('the artifact theme stylesheet', () => {
  const css = readFileSync(UI_CSS, 'utf8')

  it('is what design-tokens.ts writes, in packages/ui and in the kit (bun run artifacts:theme)', () => {
    expect(css).toBe(artifactThemeCss())
    expect(readFileSync(join(KIT, 'artifact-theme.css'), 'utf8')).toBe(artifactThemeCss())
    const manifest = JSON.parse(readFileSync(join(KIT, 'manifest.json'), 'utf8')) as { files: Array<{ file: string; sha256: string }> }
    const entry = manifest.files.find(file => file.file === 'artifact-theme.css')
    expect(entry?.sha256).toBe(createHash('sha256').update(artifactThemeCss()).digest('hex'))
    expect(ARTIFACT_KIT_LIBRARIES.theme.files).toEqual(['artifact-theme.css'])
  })

  it("has Claude's contract shape: light on :root, dark under prefers-color-scheme (guarded) and under data-theme", () => {
    expect(css).toContain(':root {\n\tcolor-scheme: light;')
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\n\t:root:not\(\[data-theme="light"\]\) \{\n\t\tcolor-scheme: dark;/)
    expect(css).toContain(':root[data-theme="dark"] {\n\tcolor-scheme: dark;')
  })

  it('gives every light token a dark value, the same in both dark blocks', () => {
    const light = blockTokens(css, ':root')
    const darkMedia = blockTokens(css, ':root:not([data-theme="light"])')
    const darkAttribute = blockTokens(css, ':root[data-theme="dark"]')
    expect([...light.keys()].sort()).toEqual([...ARTIFACT_COLOR_TOKEN_NAMES].sort())
    expect([...darkMedia.keys()].sort()).toEqual([...light.keys()].sort())
    expect([...darkAttribute.entries()]).toEqual([...darkMedia.entries()])
    for (const name of light.keys()) expect(darkMedia.get(name), name).not.toBe(light.get(name))
  })

  it('scopes the same tokens to data-art-theme for the app document, leaving :root alone', () => {
    const scoped = artifactScopedThemeCss()
    expect(scoped).not.toContain(':root')
    expect(Object.fromEntries(blockTokens(scoped, '[data-art-theme="light"]'))).toEqual({ ...ARTIFACT_COLOR_TOKENS.light })
    expect(Object.fromEntries(blockTokens(scoped, '[data-art-theme="dark"]'))).toEqual({ ...ARTIFACT_COLOR_TOKENS.dark })
    expect(Object.fromEntries(blockTokens(scoped, '[data-art-theme]'))).toEqual({ ...ARTIFACT_STATIC_TOKENS })
  })

  it('stops its motion under prefers-reduced-motion and uses 150 ms otherwise', () => {
    expect(ARTIFACT_STATIC_TOKENS.duration).toBe('150ms')
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    for (const name of ['.art-fade-in', '.art-lift-in', '.art-skeleton-bar']) expect(reduced).toContain(name)
    expect(reduced).toContain('animation: none;')
  })

  it('uses only its own tokens in the base classes', () => {
    const base = css.slice(css.indexOf('/* The document look'))
    expect(base.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([])
    expect(base.match(/\brgba?\(|\bhsla?\(|\boklch\(/gi) ?? []).toEqual([])
    for (const match of base.matchAll(/var\(--art-([\w-]+)\)/g)) {
      expect(ARTIFACT_COLOR_TOKEN_NAMES.includes(match[1] as never) || match[1]! in ARTIFACT_STATIC_TOKENS, match[1]).toBe(true)
    }
  })
})

describe('the type scale and spacing', () => {
  it('uses the kit faces with system fallbacks and the 32 / 22 / 17 / 15 / 13 scale', () => {
    expect(ARTIFACT_STATIC_TOKENS['font-display']).toStartWith('"Fraunces"')
    expect(ARTIFACT_STATIC_TOKENS['font-display']).toEndWith('serif')
    expect(ARTIFACT_STATIC_TOKENS['font-text']).toStartWith('"IBM Plex Sans"')
    expect(ARTIFACT_STATIC_TOKENS['font-text']).toEndWith('sans-serif')
    expect(ARTIFACT_STATIC_TOKENS['font-mono']).toStartWith('"IBM Plex Mono"')
    expect(ARTIFACT_STATIC_TOKENS['font-mono']).toEndWith('monospace')
    expect([1, 2, 3, 4, 5].map(n => ARTIFACT_STATIC_TOKENS[`size-${n}`])).toEqual(['32px', '22px', '17px', '15px', '13px'])
    expect(ARTIFACT_STATIC_TOKENS.leading).toBe('1.6')
    const measure = parseInt(ARTIFACT_STATIC_TOKENS.measure!, 10)
    expect(measure).toBeGreaterThanOrEqual(640)
    expect(measure).toBeLessThanOrEqual(720)
  })

  it('spaces on an 8 px grid', () => {
    for (let n = 1; n <= 8; n++) expect(ARTIFACT_STATIC_TOKENS[`space-${n}`]).toBe(`${n * 8}px`)
  })
})

describe('contrast, in light and dark', () => {
  for (const theme of ARTIFACT_THEMES) {
    const c = ARTIFACT_COLOR_TOKENS[theme]
    it(`${theme}: text at least 4.5:1 wherever it sits`, () => {
      const pairs: Array<[string, string, string]> = [
        ['ink on paper', c.ink, c.paper],
        ['ink on well', c.ink, c.well],
        ['muted ink on paper', c['ink-muted'], c.paper],
        ['muted ink on well', c['ink-muted'], c.well],
        ['accent (links) on paper', c.accent, c.paper],
        ['accent on accent-soft', c.accent, c['accent-soft']],
        ['accent ink on accent', c['accent-ink'], c.accent],
        ['danger on paper', c.danger, c.paper],
        ['ink on danger-soft', c.ink, c['danger-soft']],
      ]
      for (const [label, fg, bg] of pairs) expect(contrastRatio(fg, bg), label).toBeGreaterThanOrEqual(4.5)
    })

    it(`${theme}: the focus ring and every chart colour at least 3:1 on paper`, () => {
      expect(contrastRatio(c.focus, c.paper)).toBeGreaterThanOrEqual(3)
      const chart = artifactChartColors(theme)
      expect(chart).toHaveLength(ARTIFACT_CHART_PALETTE_SIZE)
      expect(new Set(chart).size).toBe(ARTIFACT_CHART_PALETTE_SIZE)
      for (const [index, colour] of chart.entries()) expect(contrastRatio(colour, c.paper), `chart-${index + 1}`).toBeGreaterThanOrEqual(3)
    })
  }
})

describe("the default look against ART-06's avoid list", () => {
  it('has no indigo or violet accent', () => {
    for (const theme of ARTIFACT_THEMES) {
      const { h, s } = hexToHsl(ARTIFACT_COLOR_TOKENS[theme].accent)
      expect(s).toBeGreaterThan(0.2)
      expect(h < 230 || h > 300, `${theme} accent hue ${h}`).toBe(true)
    }
  })

  it('is not warm cream with terracotta', () => {
    for (const theme of ARTIFACT_THEMES) {
      const paper = hexToHsl(ARTIFACT_COLOR_TOKENS[theme].paper)
      // A near-neutral paper: no warm (red to yellow) tint of any strength
      expect(paper.s < 0.15 || paper.h < 0 || paper.h > 70, `${theme} paper`).toBe(true)
      expect(paper.h >= 20 && paper.h <= 60 && paper.s > 0.1, `${theme} paper is cream`).toBe(false)
      const accent = hexToHsl(ARTIFACT_COLOR_TOKENS[theme].accent)
      expect(accent.h >= 5 && accent.h <= 35, `${theme} accent is terracotta`).toBe(false)
    }
  })

  it('has no gradient and no emoji', () => {
    const css = artifactThemeCss()
    expect(css).not.toMatch(/gradient\(/)
    expect(css).not.toMatch(/\p{Extended_Pictographic}/u)
  })
})
