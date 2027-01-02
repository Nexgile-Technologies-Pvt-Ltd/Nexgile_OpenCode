/**
 * The names that a project has for its colours, sizes, spaces and corners, for the panel that changes a page by hand (SHW-5): its design system
 * (`lookUpDesignSystem`: a folder of its own, else what its code defines), then the scale of the Tailwind CSS that is installed in it. The variables of
 * the page itself come from the page (`page-edits.ts`), first. Only read, never run: a `tailwind.config.js` or a file of a package is parsed as text.
 */

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { lookUpDesignSystem, readJsObjects, readThemeVariables, type JsValue } from '@nexgile/shared/design-system'
import type { PageEditToken } from '@nexgile/shared/protocol'
import { readProjectText } from '@nexgile/shared/agent/project-files'

/** A name with its value as the project writes it: a colour is still any colour of CSS. */
export type DesignToken = Pick<PageEditToken, 'name' | 'kind' | 'isScale'> & { value: string }

/** A length in pixels; null for what depends on something else. */
export function pixels(value: string): string | null {
  const hit = /^([\d.]+)(px|rem|em)?$/.exec(value.trim())
  if (!hit || (!hit[2] && Number(hit[1]) !== 0)) return null
  return `${Math.round(Number(hit[1]) * (hit[2] === 'px' || !hit[2] ? 1 : 16) * 100) / 100}px`
}

const lengths = (values: Record<string, string> | undefined, kind: DesignToken['kind'], name: (key: string) => string = key => key): DesignToken[] =>
  Object.entries(values ?? {}).flatMap(([key, raw]) => {
    const value = pixels(raw)
    return value ? [{ name: name(key), kind, value }] : []
  })

/** The steps of Tailwind's space that people use, in quarters of a rem. */
const STEPS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64]

function fromTheme(css: string): DesignToken[] {
  const tokens: DesignToken[] = []
  for (const [name, value] of readThemeVariables(css).light) {
    if (name.startsWith('color-')) tokens.push({ name: name.slice(6), kind: 'colour', value })
    else if (/^text-[\w]+$/.test(name)) tokens.push(...lengths({ [name]: value }, 'type'))
    else if (name.startsWith('radius-')) tokens.push(...lengths({ [name]: value }, 'radius', key => key.replace('radius', 'rounded')))
    else if (name === 'spacing') {
      const step = pixels(value)
      if (step) tokens.push(...STEPS.map((count): DesignToken => ({ name: `spacing-${count}`, kind: 'spacing', value: `${Math.round(parseFloat(step) * count * 100) / 100}px` })))
    }
  }
  return tokens
}

const isGroup = (value: JsValue | undefined): value is { [key: string]: JsValue } => typeof value === 'object' && value !== null && !Array.isArray(value)

function fromStubs(config: string, colours: string): DesignToken[] {
  const tokens: DesignToken[] = []
  const palette = readJsObjects(colours).constants.get('_default')
  if (isGroup(palette)) {
    for (const [name, value] of Object.entries(palette)) {
      if (typeof value === 'string' && value.startsWith('#')) tokens.push({ name, kind: 'colour', value })
      else if (isGroup(value)) for (const [shade, one] of Object.entries(value)) if (typeof one === 'string') tokens.push({ name: `${name}-${shade}`, kind: 'colour', value: one })
    }
  }
  const theme = readJsObjects(config).exported.find(isGroup)?.theme
  if (!isGroup(theme)) return tokens
  const plain = (value: JsValue | undefined): Record<string, string> => (isGroup(value) ? Object.fromEntries(Object.entries(value).flatMap(([key, one]) => {
    const first = Array.isArray(one) ? one[0] : one
    return typeof first === 'string' ? [[key, first]] : []
  })) : {})
  tokens.push(
    ...lengths(plain(theme.fontSize), 'type', key => `text-${key}`),
    ...lengths(plain(theme.spacing), 'spacing', key => `spacing-${key}`),
    ...lengths(plain(theme.borderRadius), 'radius', key => (key === 'DEFAULT' ? 'rounded' : `rounded-${key}`)),
  )
  return tokens
}

const readText = (file: string): string | null => {
  try {
    return readProjectText(file)
  } catch {
    return null
  }
}

/** The folders of a project that can have packages of their own: itself and, in a repository of several, the ones two levels down. */
function packageFolders(folder: string): string[] {
  const folders = [folder]
  const below = (dir: string, depth: number) => {
    let names: string[]
    try {
      names = readdirSync(dir, { withFileTypes: true }).flatMap(one => (one.isDirectory() && !one.name.startsWith('.') && one.name !== 'node_modules' ? [one.name] : []))
    } catch {
      return
    }
    for (const name of names.slice(0, 40)) {
      const child = join(dir, name)
      if (existsSync(join(child, 'package.json'))) folders.push(child)
      else if (depth < 2) below(child, depth + 1)
    }
  }
  below(folder, 1)
  return folders.slice(0, 40)
}

function tailwindScale(folder: string): DesignToken[] {
  for (const place of packageFolders(folder)) {
    const home = join(place, 'node_modules', 'tailwindcss')
    if (!existsSync(home)) continue
    const theme = readText(join(home, 'theme.css'))
    const tokens = theme ? fromTheme(theme) : fromStubs(readText(join(home, 'stubs', 'config.full.js')) ?? readText(join(home, 'stubs', 'defaultConfig.stub.js')) ?? '', readText(join(home, 'lib', 'public', 'colors.js')) ?? '')
    if (tokens.length > 0) return tokens.map(token => ({ ...token, isScale: true }))
  }
  return []
}

const KEPT_MS = 20_000
const kept = new Map<string, { at: number; tokens: DesignToken[] }>()

/** The names of the project in `folder`: its own first, then the scale. Each name once. */
export function designTokens(folder: string | null): DesignToken[] {
  if (!folder) return []
  const before = kept.get(folder)
  if (before && Date.now() - before.at < KEPT_MS) return before.tokens
  const tokens: DesignToken[] = []
  try {
    const { found } = lookUpDesignSystem({ cwd: folder })
    // A person's or a machine's default is for pages that belong to no project: this page has a project
    if (found && (found.level === 'project' || found.level === 'code')) {
      const own = found.system.tokens
      tokens.push(
        ...Object.entries(own.themes?.light ?? {}).map(([name, value]): DesignToken => ({ name: name.replace(/^colou?r-/, ''), kind: 'colour', value })),
        ...lengths(own.type, 'type'),
        ...lengths(own.spacing, 'spacing'),
        ...lengths(own.radius, 'radius'),
      )
    }
  } catch {
    // A project whose files cannot be read has no names; its page still has its variables
  }
  tokens.push(...tailwindScale(folder))
  const seen = new Set<string>()
  const once = tokens.filter(token => !seen.has(`${token.kind} ${token.name}`) && seen.add(`${token.kind} ${token.name}`))
  if (kept.size > 50) kept.clear()
  kept.set(folder, { at: Date.now(), tokens: once })
  return once
}
