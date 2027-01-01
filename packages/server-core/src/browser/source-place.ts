/**
 * Where an element of a page comes from in the project's code (SHW-5), as far as the page can tell it: React, Vue and Svelte keep it in development, and
 * some tools write it into attributes. `PLACE_SCRIPT` reads it where the page's own scripts are, so the answer is the page's word: `placeFrom` takes only
 * a path and a line out of it. It is shown as a hint and told to the agent as one.
 *
 * React 19 keeps no file and line but the stack of the call that made the element. The first frame of it that is not React's own is looked up in the
 * source map of its script, which `fetchText` reads through the page.
 */
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { PageEditPlace } from '@nexgile/shared/protocol'

/** Asks the page's own world about the element that carries `mark` (the name of the attribute's value). */
export const placeScript = (attribute: string, mark: string): string => String.raw`(() => {
  const short = (value, most) => (typeof value === 'string' ? value.slice(0, most) : undefined)
  const seek = (root) => {
    const hit = root.querySelector('[${attribute}="${mark}"]')
    if (hit) return hit
    for (const el of root.querySelectorAll('*')) {
      let next = el.shadowRoot
      if (!next && el.tagName === 'IFRAME') { try { next = el.contentDocument } catch {} }
      const found = next && seek(next)
      if (found) return found
    }
    return null
  }
  const el = seek(document)
  if (!el) return null
  const spot = (text) => { const hit = /^(.+?):(\d+)(?::(\d+))?$/.exec(text || ''); return hit ? { file: short(hit[1], 600), line: Number(hit[2]), column: Number(hit[3]) || undefined } : null }
  const attributes = (node) => {
    const at = (name) => node.getAttribute(name)
    if (at('data-astro-source-file')) return Object.assign({ file: short(at('data-astro-source-file'), 600) }, (({ line, column }) => ({ line, column }))(spot('x:' + (at('data-astro-source-loc') || '')) || {}))
    if (at('data-inspector-relative-path')) return { file: short(at('data-inspector-relative-path'), 600), line: Number(at('data-inspector-line')) || undefined, column: Number(at('data-inspector-column')) || undefined }
    for (const name of ['data-v-inspector', 'data-source-loc', 'data-insp-path', 'data-loc', 'data-source']) { const hit = spot(at(name)); if (hit) return hit }
    return null
  }
  const own = attributes(el)
  if (own) return own
  if (el.__svelte_meta && el.__svelte_meta.loc) { const { file, line, column } = el.__svelte_meta.loc; return { file: short(file, 600), line, column: Number(column) + 1 || undefined } }
  const key = Object.keys(el).find((name) => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'))
  if (key) {
    const fiber = el[key]
    let component
    for (let up = fiber && fiber.return, steps = 0; up && steps < 60; up = up.return, steps++) {
      const type = up.type && (up.type.render || up.type.type || up.type)
      const name = typeof type === 'function' ? type.displayName || type.name : undefined
      if (name) { component = short(name, 120); break }
    }
    const source = fiber && fiber._debugSource
    if (source) return { file: short(source.fileName, 600), line: source.lineNumber, column: source.columnNumber, component }
    const stack = fiber && fiber._debugStack
    return { component, stack: short(typeof stack === 'string' ? stack : stack && stack.stack, 6000) }
  }
  for (let node = el, steps = 0; node && steps < 60; node = node.parentNode || node.host, steps++) {
    const three = node.__vueParentComponent
    if (three && three.type) return { file: short(three.type.__file, 600), component: short(three.type.__name || three.type.name, 120) }
    const two = node.__vue__
    if (two && two.$options) return { file: short(two.$options.__file, 600), component: short(two.$options.name || two.$options._componentTag, 120) }
  }
  return null
})()`

// ── source maps ──────────────────────────────────────────────────────────────

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const DIGIT = new Map([...LETTERS].map((letter, at) => [letter, at]))

interface SourceMap {
  sources?: unknown
  sourceRoot?: unknown
  mappings?: unknown
  sections?: { offset?: { line?: unknown; column?: unknown }; map?: SourceMap }[]
}

/** Where line `line` (from 1), column `column` (from 1) of a script comes from. */
export function originalPlace(map: SourceMap, line: number, column: number): { file: string; line: number; column: number } | null {
  if (Array.isArray(map.sections)) {
    const before = map.sections.filter(({ offset }) => Number(offset?.line) < line - 1 || (Number(offset?.line) === line - 1 && Number(offset?.column) <= column - 1)).at(-1)
    if (!before?.map) return null
    const first = Number(before.offset?.line)
    return originalPlace(before.map, line - first, first === line - 1 ? column - Number(before.offset?.column) : column)
  }
  if (typeof map.mappings !== 'string' || !Array.isArray(map.sources)) return null
  let [source, sourceLine, sourceColumn] = [0, 0, 0]
  let best: [number, number, number] | null = null
  let at = 0
  for (const row of map.mappings.split(';')) {
    at++
    if (at > line) break
    let own = 0
    for (const segment of row ? row.split(',') : []) {
      const numbers: number[] = []
      let value = 0
      let shift = 0
      for (const letter of segment) {
        const digit = DIGIT.get(letter)
        if (digit === undefined) return null
        value += (digit & 31) * 2 ** shift
        if (digit & 32) shift += 5
        else {
          numbers.push(value % 2 ? -Math.floor(value / 2) : value / 2)
          value = 0
          shift = 0
        }
      }
      own += numbers[0] ?? 0
      if (numbers.length < 4) continue
      source += numbers[1]!
      sourceLine += numbers[2]!
      sourceColumn += numbers[3]!
      if (at === line && (own <= column - 1 || best === null)) best = [source, sourceLine, sourceColumn]
    }
  }
  const file: unknown = best && map.sources[best[0]]
  if (!best || typeof file !== 'string') return null
  const root = typeof map.sourceRoot === 'string' && map.sourceRoot ? `${map.sourceRoot.replace(/\/$/, '')}/` : ''
  return { file: `${root}${file}`, line: best[1] + 1, column: best[2] + 1 }
}

/** The map that a script names in its last line, read through `fetchText`. */
async function mapOf(script: string, url: string, fetchText: (url: string) => Promise<string | null>): Promise<SourceMap | null> {
  const name = script.slice(-4_000_000).match(/\/\/[#@] sourceMappingURL=([^\s'"]+)/g)?.at(-1)?.replace(/^.*?=/, '')
  if (!name) return null
  try {
    if (name.startsWith('data:')) {
      const comma = name.indexOf(',')
      const body = name.slice(comma + 1)
      return JSON.parse(/;base64$/.test(name.slice(0, comma)) ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body)) as SourceMap
    }
    const text = await fetchText(new URL(name, url).href)
    return text ? JSON.parse(text.replace(/^\)\]\}'[^\n]*\n/, '')) as SourceMap : null
  } catch {
    return null
  }
}

// ── the answer ───────────────────────────────────────────────────────────────

/** Not the project's code: libraries, and what a bundler and React put around it. */
const NOT_OURS = /node_modules|\/@(?:react-refresh|vite|id)\b|\/\.vite\/|\breact(?:-dom|-jsx|-stack|-refresh)?[\w.-]*\.(?:development|production)|jsx-(?:dev-)?runtime|react-stack-top-frame|<anonymous>|^(?:about|native|node):/

function frames(stack: string): { url: string; line: number; column: number }[] {
  return stack.split('\n').flatMap((row) => {
    const hit = /(?:\(|at |@)((?:https?|webpack-internal|webpack|file):\/\/.+?):(\d+):(\d+)\)?$/.exec(row.trim())
    return hit && !NOT_OURS.test(row) ? [{ url: hit[1]!, line: Number(hit[2]), column: Number(hit[3]) }] : []
  })
}

/** A path as the project writes it: relative to its folder, without what a bundler puts in front and behind. Null for what is not the project's. */
export function projectPath(name: string, folder: string | null): string | null {
  let path = name.replace(/^(?:webpack-internal:\/\/\/|webpack:\/\/[^/]*\/|turbopack:\/\/\/(?:\[project\]\/)?|file:\/\/)/, '').replace(/[?#].*$/, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // a % that stands for itself
  }
  path = path.replace(/^\([\w-]+\)\/(?=\.\/)/, '').replace(/^\/@fs(?=\/)/, '').replace(/^\/(?=[a-z]:\/)/i, '')
  // eslint-disable-next-line no-control-regex
  if (!path || path.length > 500 || /[\u0000-\u001f\u007f]/.test(path) || /node_modules/.test(path) || !/\.[a-z0-9]{1,10}$/i.test(path)) return null
  if (!folder) return isAbsolute(path) || path.startsWith('..') ? null : path.replace(/^\.\//, '')
  const inFolder = (full: string): string | null => {
    const way = relative(folder, full)
    return way && !way.startsWith('..') && !isAbsolute(way) && existsSync(full) ? way.split(sep).join('/') : null
  }
  // `/src/Basket.tsx` of a development server is a path below its root
  return (isAbsolute(path) ? inFolder(resolve(path)) ?? inFolder(join(folder, path)) : inFolder(resolve(folder, path))) ?? null
}

const whole = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 1e7 ? value : undefined)

/** The place, from what the page answered; undefined when it says nothing that can be used. */
export async function placeFrom(answer: unknown, options: { folder: string | null; fetchText: (url: string) => Promise<string | null> }): Promise<PageEditPlace | undefined> {
  if (typeof answer !== 'object' || answer === null) return undefined
  const { file, line, column, component, stack } = answer as Record<string, unknown>
  const named = typeof component === 'string' && component ? { component } : {}
  const place = (path: string | null, at?: { line?: number; column?: number }): PageEditPlace | undefined =>
    path ? { file: path, ...(at?.line && { line: at.line }), ...(at?.line && at.column && { column: at.column }), ...named } : undefined
  if (typeof file === 'string' && file) return place(projectPath(file, options.folder), { line: whole(line), column: whole(column) })
  if (typeof stack !== 'string') return undefined
  for (const frame of frames(stack).slice(0, 3)) {
    if (!/^https?:/.test(frame.url)) {
      const path = place(projectPath(frame.url, options.folder))
      if (path) return path
      continue
    }
    const script = await options.fetchText(frame.url).catch(() => null)
    const map = script ? await mapOf(script, frame.url, options.fetchText).catch(() => null) : null
    const original = map && originalPlace(map, frame.line, frame.column)
    const pathname = new URL(frame.url).pathname
    if (original) {
      // A development server names the source by its file name alone, beside the script
      const beside = projectPath(original.file, options.folder) ?? projectPath(new URL(original.file.replace(/^\/+/, '/'), `http://x${pathname}`).pathname, options.folder)
      const found = place(beside, original)
      if (found) return found
    }
    const own = place(projectPath(pathname, options.folder))
    if (own) return own
  }
  return undefined
}
