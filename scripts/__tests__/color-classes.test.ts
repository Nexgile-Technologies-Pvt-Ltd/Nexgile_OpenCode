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

/** What the rules for the focus say of lines and edges, also rules inside of others. */
function focusLines(styles: string): string[] {
  const rules: string[] = []
  const found: string[] = []
  for (const [, words, end] of styles.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]*)([{};])/g)) {
    if (end === '{') rules.push(words!.replace(/:not\(:focus[^)]*\)/g, ''))
    else if (/^\s*(?:outline|box-shadow|border|stroke)(?:-color)?\s*:/.test(words!) && rules.some((rule) => rule.includes(':focus'))) found.push(words!.trim())
    if (end === '}') rules.pop()
  }
  return found
}

describe('the line of the focus', () => {
  it('has a colour of its own, with 3 to 1 on every ground: the accent itself has 2.6 to 2.9 in light', async () => {
    for (const name of ['ring', 'outline', 'border']) expect(css).toContain(`--${name}-color-accent: var(--focus-ring);`)
    const pale: string[] = []
    for (const folder of [...SOURCES, 'apps/agent-console/src']) {
      for await (const file of new Bun.Glob('**/*.css').scan({ cwd: join(root, folder) })) {
        const text = await Bun.file(join(root, folder, file)).text()
        for (const m of text.matchAll(/(?<![\w-])(?:outline(?:-color)?|box-shadow):[^;{}()]*\svar\(--accent\)/g)) pale.push(`${folder}/${file}: ${m[0]}`)
      }
    }
    expect(pale).toEqual([])
  })

  it('is not taken away by the word beside it: `outline-none` also empties each `outline-2` of the same thing, and nothing is drawn', async () => {
    const isGone = (classes: string) => /(?<![\w:-])outline-none(?![\w-])/.test(classes) && /(?<![\w-])(?:[^\s'"`:]*:)*outline-(?:\d|\[\d)/.test(classes) && !/outline-solid/.test(classes)
    expect(['outline-none focus-visible:outline-2', 'focus-visible:outline-2', 'outline-none focus-visible:ring-2', 'outline-none aria-pressed:outline-2 aria-pressed:outline-solid', 'outline-2 focus-visible:outline-none'].map(isGone)).toEqual([true, false, false, false, false])
    const gone: string[] = []
    for (const folder of [...SOURCES, 'apps/agent-console/src']) {
      for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: join(root, folder) })) {
        if (file.includes('__tests__')) continue
        const text = await Bun.file(join(root, folder, file)).text()
        if (!text.includes('outline-none')) continue
        for (const [classes] of text.matchAll(/`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g)) if (isGone(classes)) gone.push(`${folder}/${file}: ${classes.slice(0, 120)}`)
      }
    }
    expect(gone).toEqual([])
  })

  it('is more than an edge that takes another colour: one pixel in another colour says nothing to whoever sees no colours', async () => {
    // a card that is pressed as a whole may turn its edge too: the link on it has the line
    const isOnlyAnEdge = (classes: string) => /(?<![\w-])focus(?:-visible|-within)?:border-(?:focus|accent|ring|foreground|border)(?![\w-])/.test(classes) && !/(?<![\w-])(?:focus|has-)[^\s]*:(?:ring|inset-ring|outline)(?:-\d|-\[\d|(?![\w-]))/.test(classes) && !/hover:(?:border-accent|bg-accent-tint)/.test(classes)
    expect(['outline-none focus:border-focus', 'focus-within:border-focus', 'focus:border-focus focus-visible:outline-2', 'focus-within:border-focus hover:border-accent', 'focus:border-focus focus:outline-none', 'focus-visible:outline-2', 'focus-within:border-focus has-[textarea:focus-visible]:outline-2'].map(isOnlyAnEdge)).toEqual([true, true, false, false, true, false, false])
    const pale: string[] = []
    for (const folder of [...SOURCES, 'apps/agent-console/src']) {
      for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: join(root, folder) })) {
        // the box of a message says its line in the next string; the playground is a page for whoever builds the app
        if (/__tests__|[\\/]playground[\\/]|composer-styles\.ts$/.test(file)) continue
        const text = await Bun.file(join(root, folder, file)).text()
        if (!/focus[a-z-]*:border-/.test(text)) continue
        for (const [classes] of text.matchAll(/`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g)) if (isOnlyAnEdge(classes)) pale.push(`${folder}/${file}: ${classes.slice(0, 120)}`)
      }
    }
    expect(pale).toEqual([])
  })

  it('does not take the colour of a filled button either: it is made for the words on it, and has less than 3 to 1 on a dark page in six of the themes', async () => {
    expect(focusLines('.a { &:focus-visible { outline: 2px solid var(--x); } &:not(:focus-visible) { box-shadow: none; } } .b:focus { color: red; border-color: blue }')).toEqual(['outline: 2px solid var(--x)', 'border-color: blue'])
    const pale: string[] = []
    for (const folder of [...SOURCES, 'apps/agent-console/src']) {
      for await (const file of new Bun.Glob('**/*.{css,ts,tsx}').scan({ cwd: join(root, folder) })) {
        if (file.includes('__tests__')) continue
        const text = await Bun.file(join(root, folder, file)).text()
        const lines = file.endsWith('.css') ? focusLines(text).filter((line) => /var\(--accent-(?:solid|raw)\)/.test(line)) : [...text.matchAll(/focus[a-z-]*:(?:ring|outline|border)-accent-(?:solid|raw)\b/g)].map(([name]) => name)
        pale.push(...lines.map((line) => `${folder}/${file}: ${line}`))
      }
    }
    expect(pale).toEqual([])
  })
})

/** The lines and edges in the colour of a filled button, in rules and classes that do not fill their element with it. */
function unfilledLines(text: string, isStyles: boolean): string[] {
  if (!isStyles) return [...text.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g)].filter(([words]) => !/(?<!-)bg-accent-solid/.test(words!)).flatMap(([words]) => words!.match(/(?<![\w-])(?:border(?:-[a-z])?|ring|inset-ring|outline)-accent-solid\b/g) ?? [])
  const rules: string[][] = [[]]
  const found: string[] = []
  const close = () => {
    const own = rules.pop() ?? []
    if (!own.some((line) => /^(?:background(?:-color)?|fill)\s*:\s*var\(--accent-solid\)/.test(line))) found.push(...own.filter((line) => /^(?:outline|box-shadow|border|stroke|text-decoration)[a-z-]*\s*:/.test(line) && /(?<!color-mix\(in [a-z]+, )var\(--accent-solid\)/.test(line)))
  }
  for (const [, words, end] of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]*)([{};])/g)) {
    if (end === '{') rules.push([])
    else if (words!.trim()) rules.at(-1)!.push(words!.trim())
    if (end === '}') close()
  }
  return found
}

describe('a line that says something', () => {
  it('does not take the colour of a filled button, unless it is the edge of one: in six of the themes it has less than 3 to 1 on a dark page', async () => {
    expect(unfilledLines('.a { border: 1px solid var(--accent-solid); &:hover { background: var(--accent-solid); border-color: var(--accent-solid); } } .b { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent-solid) 14%, transparent) }', true)).toEqual(['border: 1px solid var(--accent-solid)'])
    expect(unfilledLines("on ? 'border-accent-solid bg-accent-solid' : 'border-accent-solid bg-accent-tint'", false)).toEqual(['border-accent-solid'])
    const pale: string[] = []
    for (const folder of SOURCES) {
      for await (const file of new Bun.Glob('**/*.{css,ts,tsx}').scan({ cwd: join(root, folder) })) {
        if (file.includes('__tests__')) continue
        pale.push(...unfilledLines(await Bun.file(join(root, folder, file)).text(), file.endsWith('.css')).map((line) => `${folder}/${file}: ${line}`))
      }
    }
    expect(pale).toEqual([])
  })
})
