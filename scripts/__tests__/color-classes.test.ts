/**
 * Every colour class of a role (`bg-info-tint`, `border-destructive/50`, `text-success`) names a colour that
 * `packages/ui/src/styles/tokens.css` declares.
 *
 * Tailwind says nothing about a class it does not know: the box then has no colour. `warning` was written in 34 places
 * and never existed (the colour of a warning is `info`), so the notices about a blocked release, a missing fork or an
 * urgent fix looked like any other text.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../..')
const SOURCES = ['apps/web/src', 'apps/electron/src', 'packages/ui/src', 'packages/app-ui/src']

/** The words a role's colour starts with, and the ones people write for a role that has another name here. */
const ROLES = 'accent|info|success|destructive|warning|warn|error|danger|caution|alert|critical|positive|negative|muted|card|popover|primary|secondary|tertiary|raised|sunken|paper|fill|diff|merged|disabled|input|scrim|separator|kind'
const SIDES = 'border(?:-[trblxyse])?|divide(?:-[xy])?'
const COLOR_CLASS = new RegExp(`(?<![\\w-])(bg|text|${SIDES}|ring(?:-offset)?|inset-ring|outline|decoration|fill|stroke|from|via|to|caret|accent|placeholder)-((?:${ROLES})(?:-[a-z0-9]+)*)(?:\\/(?:\\d+(?:\\.\\d+)?|\\[[^\\]]+\\]))?(?![\\w-])`, 'g')

/** The theme namespace a utility reads before `--color-*` (Tailwind 4). */
const NAMESPACE: Record<string, string> = { bg: 'background-color', text: 'text-color', border: 'border-color', divide: 'divide-color', ring: 'ring-color', outline: 'outline-color', decoration: 'text-decoration-color', fill: 'fill', stroke: 'stroke', caret: 'caret-color', accent: 'accent-color', placeholder: 'placeholder-color' }

const css = readFileSync(join(root, 'packages/ui/src/styles/tokens.css'), 'utf8')
const declared = (namespace: string, name: string) => new RegExp(`^\\s*--${namespace}-${name}:`, 'm').test(css)
/** Utilities the stylesheets write themselves (`@utility bg-…`). */
const ownUtility = (name: string) => css.includes(`@utility ${name} `)

const known = new Map<string, boolean>()
function isKnown(utility: string, name: string): boolean {
  const base = utility.split('-')[0]!
  const key = `${base} ${name}`
  let answer = known.get(key)
  if (answer === undefined) known.set(key, (answer = declared('color', name) || (NAMESPACE[base] !== undefined && declared(NAMESPACE[base], name)) || ownUtility(`${utility}-${name}`)))
  return answer
}

describe('colour classes of a role', () => {
  it('are all declared in tokens.css', async () => {
    expect([isKnown('bg', 'info-tint'), isKnown('text', 'info'), isKnown('border', 'warning')]).toEqual([true, true, false])
    const unknown: string[] = []
    for (const folder of SOURCES) {
      for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: join(root, folder) })) {
        if (file.includes('__tests__')) continue
        const text = await Bun.file(join(root, folder, file)).text()
        for (const m of text.matchAll(COLOR_CLASS)) {
          if (!isKnown(m[1]!, m[2]!)) unknown.push(`${folder}/${file}: ${m[0]}`)
        }
      }
    }
    expect(unknown).toEqual([])
  })
})

describe('the line of the focus', () => {
  it('has a colour of its own, with 3 to 1 on every ground: the accent itself has 2.6 to 2.9 in light', async () => {
    for (const name of ['ring', 'outline']) expect(css).toContain(`--${name}-color-accent: var(--focus-ring);`)
    const pale: string[] = []
    for (const folder of [...SOURCES, 'apps/agent-console/src']) {
      for await (const file of new Bun.Glob('**/*.css').scan({ cwd: join(root, folder) })) {
        const text = await Bun.file(join(root, folder, file)).text()
        for (const m of text.matchAll(/(?<![\w-])(?:outline(?:-color)?|box-shadow):[^;{}()]*\svar\(--accent\)/g)) pale.push(`${folder}/${file}: ${m[0]}`)
      }
    }
    expect(pale).toEqual([])
  })
})
