/**
 * ART-63 (#305): Lucide in the kit. `kit:icons.js` is the pinned UMD build, it draws `<i data-lucide>`
 * as inline SVG in currentColor with `lucide.createIcons()` and no argument, the name list the lint
 * reads is the kit file's own, and an export puts the script into the page.
 */
import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs'
import * as vm from 'node:vm'
import { ARTIFACT_KIT_GUIDANCE, ARTIFACT_KIT_LIBRARIES } from '../kit-catalog.ts'
import { closestLucideIcon, isLucideIcon, lucidePascalName, unknownIconName } from '../icons.ts'
import { inlineArtifactKit } from '../kit.ts'
import { LUCIDE_ICON_ALIASES, LUCIDE_ICON_NAMES, LUCIDE_ICONS_VERSION } from '../lucide-icon-names.ts'
import { builtKitReader, readSourceManifest, sourcePathOf } from './kit-source.ts'

const entry = readSourceManifest().files.find(item => item.file === 'icons.js')!
const source = fs.readFileSync(sourcePathOf(entry), 'utf8')

/** The UMD build run as a browser would, with a minimal document that records what it draws. */
function loadLucide(document?: unknown) {
  const sandbox: Record<string, unknown> = { document }
  sandbox.globalThis = sandbox
  sandbox.self = sandbox
  vm.runInNewContext(source, sandbox)
  return sandbox.lucide as { createIcons: (options?: Record<string, unknown>) => void; icons: Record<string, unknown> }
}

describe('kit:icons.js', () => {
  it('is Lucide at the version the catalog and the name list name, ISC with its licence text', () => {
    expect(entry).toMatchObject({ version: LUCIDE_ICONS_VERSION, license: 'ISC', licenseFile: 'licenses/lucide.txt' })
    expect(entry.source).toBe(`npm:lucide@${LUCIDE_ICONS_VERSION}/dist/umd/lucide.min.js`)
    expect(ARTIFACT_KIT_LIBRARIES.icons).toMatchObject({ version: LUCIDE_ICONS_VERSION, files: ['icons.js'], license: 'ISC' })
    expect(source.startsWith(`/**\n * @license lucide v${LUCIDE_ICONS_VERSION} - ISC`)).toBe(true)
  })

  it('names every icon the file draws, and nothing it does not', () => {
    const drawn = Object.keys(loadLucide().icons).sort()
    const listed = [...new Set([...LUCIDE_ICON_NAMES, ...LUCIDE_ICON_ALIASES].map(lucidePascalName))].sort()
    expect(LUCIDE_ICON_NAMES.length).toBeGreaterThan(1500)
    expect(listed).toEqual(drawn)
  })

  it('replaces <i data-lucide> with an SVG in currentColor when createIcons() is called with no argument', () => {
    const made: Array<{ tag: string; attrs: Record<string, string>; children: unknown[] }> = []
    const element = (tag: string) => {
      const node = { tag, attrs: {} as Record<string, string>, children: [] as unknown[], setAttribute: (name: string, value: string) => (node.attrs[name] = value), appendChild: (child: unknown) => node.children.push(child) }
      made.push(node)
      return node
    }
    const replaced: unknown[] = []
    const placeholder = {
      getAttribute: (name: string) => (name === 'data-lucide' ? 'arrow-right' : null),
      attributes: [{ name: 'data-lucide', value: 'arrow-right' }, { name: 'aria-hidden', value: 'true' }],
      parentNode: { replaceChild: (next: unknown) => replaced.push(next) },
    }
    const document = { createElementNS: (_ns: string, tag: string) => element(tag), querySelectorAll: (selector: string) => (selector === '[data-lucide]' ? [placeholder] : []) }
    loadLucide(document).createIcons()
    expect(replaced).toHaveLength(1)
    const svg = replaced[0] as (typeof made)[number]
    expect(svg.tag).toBe('svg')
    expect(svg.attrs).toMatchObject({ stroke: 'currentColor', fill: 'none', viewBox: '0 0 24 24', 'aria-hidden': 'true' })
    expect(svg.attrs.class).toBe('lucide lucide-arrow-right')
    expect(svg.children.length).toBeGreaterThan(0)
  })

  it('is what the guidance tells a page to load', () => {
    expect(ARTIFACT_KIT_GUIDANCE).toContain('<script src="kit:icons.js"></script>')
    expect(ARTIFACT_KIT_GUIDANCE).toContain('lucide.createIcons()')
    for (const name of [...ARTIFACT_KIT_GUIDANCE.matchAll(/kebab-case \(([^)]+)\)/g)].flatMap(match => match[1]!.split(', '))) {
      expect(isLucideIcon(name), name).toBe(true)
    }
  })

  it('goes into an exported page, inline, without its source-map line', async () => {
    const page = '<!doctype html><html><head><script src="kit:icons.js"></script></head><body><i data-lucide="zap"></i><script>lucide.createIcons()</script></body></html>'
    const out = await inlineArtifactKit(page, builtKitReader())
    expect(out).not.toContain('kit:icons.js')
    expect(out).not.toContain('sourceMappingURL')
    expect(out).toContain('createIcons')
    expect(out).toContain(`@license lucide v${LUCIDE_ICONS_VERSION}`)
    expect(out.length).toBeGreaterThan(source.length - 100)
  })
})

describe('icon names', () => {
  it("follows Lucide's own rule: kebab-case in any case and one word find the icon; camelCase and snake_case do not", () => {
    for (const name of ['arrow-right', 'Arrow-Right', 'zap', 'bar-chart-3', 'alert-triangle']) expect(isLucideIcon(name), name).toBe(true)
    for (const name of ['arrowRight', 'ArrowRight', 'arrow_right', 'rocket-ship', '', 'not-an-icon']) expect(isLucideIcon(name), name).toBe(false)
    // As Lucide reads it, untrimmed: a trailing space is dropped by its rule, a leading one is not
    expect(isLucideIcon('check ')).toBe(true)
    for (const name of [' check', ' check ', '   ']) expect(isLucideIcon(name), JSON.stringify(name)).toBe(false)
  })

  it('names the closest real icon for one the set lacks', () => {
    expect(closestLucideIcon('arrowRight')).toBe('arrow-right')
    expect(closestLucideIcon('chek')).toBe('check')
    expect(closestLucideIcon('calender')).toBe('calendar')
    expect(closestLucideIcon('trending-upward')).toBe('trending-up')
    expect(closestLucideIcon('rocket-ship')).toBe('rocket')
    expect(closestLucideIcon('dolar')).toBe('dollar-sign')
    expect(closestLucideIcon('circle-check-mark')).toBe('circle-check')
    expect(unknownIconName('users')).toBeUndefined()
    expect(unknownIconName('userss')).toEqual({ name: 'userss', closest: 'users' })
  })
})
