/**
 * Artifact renderers draw with the `--art-*` tokens only (ART-12, #245): a raw hex colour (or an rgb(),
 * hsl() or oklch() literal, or a Tailwind palette colour such as bg-white or text-slate-500) in an artifact
 * renderer file fails here. Renderers added later live in these folders, so they are checked too.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..', '..')

/** Where artifact renderers live: every source file under these is checked. */
export const ARTIFACT_RENDERER_PATHS = [
  'packages/ui/src/components/artifacts',
  'packages/app-ui/src/renderer/components/artifacts',
  'packages/shared/src/artifacts/design-samples.ts',
  // Charts and dashboards (ART-34), the slides viewer (ART-33); gallery cards (ART-28) are under artifacts/
  'packages/ui/src/components/charts',
  'packages/ui/src/components/canvas/SlidesArtifactRenderer.tsx',
]

const SOURCE = /\.(?:tsx?|css|html)$/
const RAW_COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/g
const TAILWIND_PALETTE = /\b(?:bg|text|border|fill|stroke|ring|outline|from|via|to|shadow|decoration|divide|accent|caret)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/g

function files(path: string): string[] {
  const full = join(REPO, path)
  if (!existsSync(full)) return []
  if (statSync(full).isFile()) return [full]
  return readdirSync(full, { recursive: true, encoding: 'utf8' })
    .map(name => join(full, name))
    .filter(file => SOURCE.test(file) && !file.includes(`${'__tests__'}`))
}

/** The raw colours of a source text, comments left out. */
export function rawColours(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  return [...(code.match(RAW_COLOUR) ?? []), ...(code.match(TAILWIND_PALETTE) ?? [])]
}

describe('artifact renderer files', () => {
  const checked = ARTIFACT_RENDERER_PATHS.flatMap(files)

  it('are found', () => {
    expect(checked.length).toBeGreaterThanOrEqual(4)
  })

  it('hold no raw colour', () => {
    const offenders = checked.flatMap(file => rawColours(readFileSync(file, 'utf8')).map(colour => `${relative(REPO, file)}: ${colour}`))
    expect(offenders).toEqual([])
  })

  it('catches each kind of raw colour', () => {
    // eslint-disable-next-line craft-styles/no-raw-palette-colors -- examples the check must catch
    for (const bad of ['color: #fff', "style={{ color: '#0b6b63' }}", 'rgb(0 0 0)', 'hsl(200 50% 50%)', 'oklch(0.5 0.1 200)', 'className="bg-white"', 'className="text-slate-500"']) {
      expect(rawColours(bad), bad).not.toEqual([])
    }
    for (const fine of ['color: var(--art-ink)', '// a #fff comment', '/* #000 */', 'href="#owner"', "aria-labelledby={id}"]) {
      expect(rawColours(fine), fine).toEqual([])
    }
  })
})
