/**
 * The page contract lint (ART-19, #252): what an `html` artifact's own text breaks of the page
 * contract the agent is given (resources/docs/artifacts.md "The page contract", ART-15). The
 * artifact tools run it on every create and update of an `html` artifact:
 *
 * - **Blocking** findings refuse the write, so nothing is stored: `size` (over 5 MB, `data:` URIs
 *   included), `remoteScript` (a script, stylesheet, `@import` or font from the network instead
 *   of the bundled kit) and `alert` (`alert`, `confirm` or `prompt`, named by line).
 * - **Style** findings store the version, are kept on it (`check.lint`, shown in the viewer's
 *   Checks tab) and go back in the tool result with one fix pass to make: on the fix pass's own
 *   version they stay as they are (one pass, no loops).
 *
 * It reads the page as written, never draws it (the render check, ART-20, does that), and finds:
 *
 *  - `name`: no `<title>`, one after the first 8 KB, or one that is not 2 to 4 words;
 *  - `viewport`: no `<meta name="viewport">`;
 *  - `colour`: a colour written in place, outside the `:root` tokens;
 *  - `darkOnly`: a token defined only in a dark block, so the light theme has no value for it;
 *  - `background`: no explicit background on `body`;
 *  - `width`: a fixed width wider than the 390 px phone outside a wide-screen media query;
 *  - `alert`, `print`, `fetch`, `download`: a dialog, printing, a network call, or a download the
 *    page starts by itself, in a script;
 *  - `remoteScript`, `remote`: an address the page loads from the network;
 *  - `size`: a file over the size limit;
 *  - `hash`: a link or a script that puts more than a plain `#name` in the URL's hash;
 *  - `diagram`: an inline SVG drawing that breaks the guide's SVG rules;
 *  - `rows`: a page that keeps rows (`db`) and has a form, but never writes one, so what the
 *    person adds is gone when the page opens again (a model's tracker read its rows and kept
 *    new candidates only in memory);
 *  - `icons` (ART-63, #305): `<i data-lucide>` on a page that does not load `kit:icons.js` or never
 *    calls `lucide.createIcons()`, or an icon name the kit's Lucide does not have (with the closest
 *    one it does).
 *  - `kitRoot`: a page that links `kit:ui.css` and uses its classes with no element of class `ui`,
 *    so the kit's base never applies: the style's fonts, the form fields' borders and radii (a
 *    real model's sign-in screen drew borderless fields in the browser's serif).
 *
 * `<dialog>` opened with `showModal()` is an element of the page, not a browser dialog: only
 * `alert`, `confirm` and `prompt` are (ART-77, #319).
 *
 * Ported from the Coding Agent (AR-3, #1094, branch feat/artifacts:
 * `src/services/artifacts/pageContractLint.ts`; cheerio there, node-html-parser here), with the
 * blocking findings, `viewport`, `download` and line numbers this issue adds. Pure; model-facing
 * text, so English.
 */

import { isAbsolute, join } from 'node:path'
import { parse, type HTMLElement } from 'node-html-parser'
import { ARTIFACT_LIMITS } from '@nexgile/core/types'
import { nameWordsFit } from '@nexgile/shared/artifacts/validation'
import { capabilitiesInContent } from '@nexgile/shared/artifacts/capabilities'
import { ICON_ATTRIBUTE, ICONS_KIT_FILE, unknownIconName } from '@nexgile/shared/artifacts/icons'
import { kitFileOf } from '@nexgile/shared/artifacts/kit-catalog'

export type ContractFindingKind =
  | 'name'
  | 'viewport'
  | 'colour'
  | 'darkOnly'
  | 'background'
  | 'width'
  | 'alert'
  | 'print'
  | 'fetch'
  | 'download'
  | 'remoteScript'
  | 'remote'
  | 'size'
  | 'hash'
  | 'diagram'
  | 'rows'
  | 'icons'
  | 'templateText'
  | 'scriptFile'
  | 'kitRoot'

export interface ContractFinding {
  kind: ContractFindingKind
  /** One line for the model: the contract's area, what is wrong, where, and how to fix it. */
  text: string
}

/** Findings that refuse the write: nothing is stored. */
export const BLOCKING_CONTRACT_FINDINGS: ReadonlySet<ContractFindingKind> = new Set(['size', 'remoteScript', 'alert'])

export const isBlockingFinding = (finding: ContractFinding): boolean => BLOCKING_CONTRACT_FINDINGS.has(finding.kind)

/**
 * The template's example sentences left on a page made from it (`leftTemplateText` in the shared
 * guides finds them): the agent re-does them in its fix pass.
 */
export function templateTextFinding(sentences: readonly string[]): ContractFinding | undefined {
  if (sentences.length === 0) return undefined
  return {
    kind: 'templateText',
    text: `Template text: the page still has the template's example content: ${examples(sentences.map((sentence) => `"${sentence}"`))}. Replace it with the request's own words and facts, or remove it.`,
  }
}

/** The scripts a page asks the person to allow (`{ kind: 'script', script: 'scripts/x.ts' }`), each once. */
export function pageActionScripts(html: string): string[] {
  if (!/\bkind["']?\s*:\s*["'`]script["'`]/.test(html)) return []
  return [...new Set([...html.matchAll(/\bscript["']?\s*:\s*(["'`])([^"'`\n$]+)\1/g)].map((match) => match[2]!))]
}

/**
 * Scripts a page asks for that are not in the workspace's folder: the person allows them, and the button then says
 * "Script not found". A chat works in a folder of its own, so a script written there is easily taken for one.
 */
export function missingScriptsFinding(html: string, workspaceRoot: string, exists: (path: string) => boolean): ContractFinding | undefined {
  const missing = pageActionScripts(html).filter((script) => !isAbsolute(script) && !exists(join(workspaceRoot, script)))
  if (missing.length === 0) return undefined
  const one = missing.length === 1
  return {
    kind: 'scriptFile',
    text: `Script: the page asks to run ${examples(missing.map((script) => `"${script}"`))}, and ${one ? 'there is no such file' : 'these files are not'} in the workspace's folder, ${workspaceRoot}. Script paths start there, not in the folder this chat works in. Put ${one ? 'the script' : 'the scripts'} there; the page needs no change for it.`,
  }
}

/** A page's name is 2 to 4 words. */
export const PAGE_NAME_WORDS = { min: ARTIFACT_LIMITS.minNameWords, max: ARTIFACT_LIMITS.maxNameWords } as const

/** The `<title>` is in the page's first 8 KB, where a list of artifacts reads the name. */
export const PAGE_TITLE_WITHIN_BYTES = 8 * 1024

/** A fixed width wider than this does not fit the phone the viewer and the render check draw a page at. */
export const PHONE_WIDTH_PX = 390

/** The page's size limit, its `data:` URIs included. */
export const PAGE_MAX_BYTES = ARTIFACT_LIMITS.maxVersionBytes

/** A diagram's text, in px: the page guide's "text 11 to 13 px with short labels". */
export const DIAGRAM_TEXT_PX = { min: 11, max: 13 } as const

/**
 * What counts as a hue in a diagram: a colour at least this saturated, between these lightnesses
 * (a pale tint near white and a shade near black read as neutrals), and hues within `apart`
 * degrees of each other as one, so a token and its own tint are one hue.
 */
export const DIAGRAM_HUE = { saturation: 0.35, dark: 0.2, light: 0.96, apart: 30 } as const

/** An SVG part a stylesheet rule may paint, by its element name. */
const SVG_PART = /^(?:svg|g|path|line|polyline|polygon|rect|circle|ellipse|text|tspan|marker|use)(?![\w-])/i

/** The paint properties of an SVG part. */
const SVG_PAINT = ['fill', 'stroke', 'color', 'stop-color'] as const

/** A font size an SVG writes, in px (a bare number is px there); undefined for one in other units. */
function svgFontPx(size: string | undefined): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(px)?\s*$/i.exec(size ?? '')
  return match ? Number(match[1]) : undefined
}

const MB = 1024 * 1024

/** Places a finding names before "and N more". */
const NAMED = 3

/** A finding's example is cut at this many characters. */
const EXAMPLE_MAX = 80

const byteLength = (text: string) => new TextEncoder().encode(text).length

// --------------------------------------------------------------------- HTML

/** The parsed page, with the few cheerio-like reads the lint needs. */
interface Page {
  root: HTMLElement
  all: (selector: string) => HTMLElement[]
  /** The element and its ancestors, innermost first. */
  lineage: (element: HTMLElement) => HTMLElement[]
  /** Whether `element` matches `selector`; false for a selector that cannot be read. */
  is: (element: HTMLElement, selector: string) => boolean
}

function readPage(html: string): Page {
  const root = parse(html, { comment: false, blockTextElements: { script: true, noscript: true, style: true, pre: true } })
  const all = (selector: string): HTMLElement[] => {
    try {
      return root.querySelectorAll(selector)
    } catch {
      return []
    }
  }
  const lineage = (element: HTMLElement): HTMLElement[] => {
    const out: HTMLElement[] = []
    let node: HTMLElement | null = element
    while (node && node.rawTagName) {
      out.push(node)
      node = node.parentNode as HTMLElement | null
    }
    return out
  }
  const is = (element: HTMLElement, selector: string): boolean => {
    try {
      return element.closest(selector) === element
    } catch {
      return false
    }
  }
  return { root, all, lineage, is }
}

const tagOf = (element: HTMLElement) => (element.rawTagName ?? '').toLowerCase()
const insideSvg = (page: Page, element: HTMLElement) => page.lineage(element).slice(1).some((e) => tagOf(e) === 'svg')
const insideTemplate = (page: Page, element: HTMLElement) => page.lineage(element).slice(1).some((e) => tagOf(e) === 'template')

// --------------------------------------------------------------------- CSS

interface Declaration {
  property: string
  value: string
}

interface CssRule {
  /** The rule's selector; "" for a `style` attribute. */
  selector: string
  declarations: Declaration[]
  /** The preludes of the at-rules it is written inside, outermost first. */
  within: string[]
  /** Where it is, for a finding. */
  where: string
  /** The element of a `style` attribute, lowercase. */
  element?: string
}

/** The at-rules whose block holds rules, as a stylesheet does. */
const GROUP_AT_RULES = new Set(['media', 'supports', 'layer', 'container', 'document', 'scope', 'starting-style'])

/** `css` from `from` to the next `;`, `{` or `}` outside strings and brackets. */
function readToStop(css: string, from: number): { text: string; stop: string; at: number } {
  let depth = 0
  let quote = ''
  for (let i = from; i < css.length; i++) {
    const c = css[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && depth > 0) depth--
    else if (depth === 0 && (c === ';' || c === '{' || c === '}')) return { text: css.slice(from, i), stop: c, at: i }
  }
  return { text: css.slice(from), stop: '', at: css.length }
}

/** A rule nested in `parent` (CSS nesting), as one selector. */
function nested(parent: string, child: string): string {
  return child.includes('&') ? child.split('&').join(parent) : `${parent} ${child}`
}

type Sheet = { rules: CssRule[]; statements: string[] }

/**
 * One block of `css` from `from`: its declarations become a rule of `selector` (none at the top of
 * a sheet), and every block inside it is read the same way. Returns where the block ends.
 */
function readBlock(css: string, from: number, within: string[], selector: string | undefined, sheet: Sheet): number {
  const declarations: Declaration[] = []
  let i = from
  while (i < css.length) {
    const { text, stop, at } = readToStop(css, i)
    const chunk = text.trim()
    if (stop === '{') {
      const atRule = chunk.startsWith('@') ? (/^@([\w-]+)/.exec(chunk)?.[1] ?? '').toLowerCase() : undefined
      i =
        atRule !== undefined && GROUP_AT_RULES.has(atRule)
          ? readBlock(css, at + 1, [...within, chunk], selector, sheet)
          : readBlock(css, at + 1, within, selector !== undefined && atRule === undefined ? nested(selector, chunk) : chunk, sheet)
      continue
    }
    if (chunk.startsWith('@')) {
      sheet.statements.push(chunk)
    } else if (chunk) {
      const colon = chunk.indexOf(':')
      if (colon > 0) {
        declarations.push({ property: chunk.slice(0, colon).trim().toLowerCase(), value: chunk.slice(colon + 1).trim() })
      }
    }
    i = at + 1
    if (stop !== ';') break
  }
  if (selector !== undefined && declarations.length > 0) {
    sheet.rules.push({ selector, declarations, within, where: selector })
  }
  return i
}

function readSheet(css: string, sheet: Sheet): void {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/<!--|-->/g, ' ')
  for (let i = 0; i < text.length; ) i = readBlock(text, i, [], undefined, sheet)
}

/** A selector list's selectors, split on its own commas only. */
function selectorsOf(selector: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i]
    if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && depth > 0) depth--
    else if (c === ',' && depth === 0) {
      parts.push(selector.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(selector.slice(start).trim())
  return parts.filter(Boolean)
}

/** Brackets and parentheses taken out of a selector, so only its plain parts are left. */
const withoutGroups = (selector: string) => selector.replace(/\[[^\]]*\]/g, '').replace(/\((?:[^()]|\([^()]*\))*\)/g, '')

/** A rule on the page's root element alone: `:root` or `html`, with only attributes, classes and pseudo-classes. */
function onRoot(rule: CssRule): boolean {
  return (
    rule.selector !== '' &&
    selectorsOf(rule.selector).every((part) => {
      const root = /^(?::root|html)(?![\w-])/i.exec(part)
      return root !== null && /^(?:[.:#][\w-]+)*$/.test(withoutGroups(part.slice(root[0].length)))
    })
  )
}

const DARK_QUERY = /prefers-color-scheme\s*:\s*dark/i
const DARK_ATTRIBUTE = /\[\s*data-theme\s*=\s*(["']?)dark\1\s*(?:i\s*)?\]/i

/** A rule of the dark theme: under the dark query, or for `data-theme="dark"`. */
function inDark(rule: CssRule): boolean {
  const plain = rule.selector.replace(/:not\((?:[^()]|\([^()]*\))*\)/gi, '')
  return rule.within.some((prelude) => DARK_QUERY.test(prelude)) || DARK_ATTRIBUTE.test(plain)
}

// ------------------------------------------------------------------ colours

/** The CSS named colours (CSS Color 4), but `transparent`. */
const NAMED_COLOURS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
    'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray ' +
    'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
    'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue ' +
    'firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew ' +
    'hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue ' +
    'mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred ' +
    'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
    'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
    'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
    'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white ' +
    'whitesmoke yellow yellowgreen'
  ).split(' '),
)

/** The properties a colour name is a colour in (elsewhere `tan` or `red` may be a font's or an animation's name). */
const COLOUR_PROPERTY =
  /color|^background$|^border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?$|^outline$|^fill$|^stroke$|shadow$|^column-rule$|^text-decoration$|^text-emphasis$/

const HEX_COLOUR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i
const COLOUR_FUNCTION = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i

/** A value with its strings, `url()`s and `var()`s (a token's fallback included) taken out. */
function plainValue(value: string): string {
  return value
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')
    .replace(/\b(?:url|var)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/gi, ' ')
}

/** Whether `value` of `property` writes a colour in place. */
function writesColour(property: string, value: string): boolean {
  const plain = plainValue(value)
  if (HEX_COLOUR.test(plain) || COLOUR_FUNCTION.test(plain)) return true
  return (
    (property.startsWith('--') || COLOUR_PROPERTY.test(property)) &&
    (plain.toLowerCase().match(/[a-z]+/g) ?? []).some((word) => NAMED_COLOURS.has(word))
  )
}

/** A hex, rgb() or hsl() colour in a value, as written. */
const COLOUR_IN = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|(?<![\w-])(?:rgba?|hsla?)\([^()]*\)/i

/** How far apart two hues are, in degrees, around the wheel. */
const hueDistance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

/**
 * The hue of a colour written as hex, rgb() or hsl(), in degrees, or undefined for one that reads
 * as no hue: a grey, a pale tint near white or a shade near black, or another form.
 */
export function hueOf(colour: string): number | undefined {
  const text = colour.trim().toLowerCase()
  let red: number
  let green: number
  let blue: number
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(text)
  const hsl = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/.exec(text)
  if (hsl) {
    const [hue, saturation, lightness] = [Number(hsl[1]) % 360, Number(hsl[2]) / 100, Number(hsl[3]) / 100]
    return saturation >= DIAGRAM_HUE.saturation && lightness >= DIAGRAM_HUE.dark && lightness <= DIAGRAM_HUE.light ? hue : undefined
  }
  if (hex && [3, 4].includes(hex[1]!.length)) {
    ;[red, green, blue] = [0, 1, 2].map((at) => parseInt(hex[1]![at]! + hex[1]![at]!, 16) / 255) as [number, number, number]
  } else if (hex && [6, 8].includes(hex[1]!.length)) {
    ;[red, green, blue] = [0, 2, 4].map((at) => parseInt(hex[1]!.slice(at, at + 2), 16) / 255) as [number, number, number]
  } else if (rgb) {
    ;[red, green, blue] = [rgb[1], rgb[2], rgb[3]].map((value) => Number(value) / 255) as [number, number, number]
  } else {
    return undefined
  }
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const lightness = (max + min) / 2
  if (max === min) return undefined
  const saturation = lightness > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min)
  if (saturation < DIAGRAM_HUE.saturation || lightness < DIAGRAM_HUE.dark || lightness > DIAGRAM_HUE.light) return undefined
  const spread = max - min
  const sixth = max === red ? ((green - blue) / spread + 6) % 6 : max === green ? (blue - red) / spread + 2 : (red - green) / spread + 4
  return sixth * 60
}

// -------------------------------------------------------------------- pages

/** A text cut short for a finding. */
function excerpt(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > EXAMPLE_MAX ? `${line.slice(0, EXAMPLE_MAX - 1)}…` : line
}

/** Up to `NAMED` examples, then "and N more". */
function examples(items: readonly string[]): string {
  const unique = [...new Set(items)]
  const named = unique.slice(0, NAMED).join('; ')
  return unique.length > NAMED ? `${named}; and ${unique.length - NAMED} more` : named
}

const declarationText = (declaration: Declaration) => excerpt(`${declaration.property}: ${declaration.value}`)

/** Words of a name: runs of non-space that hold a letter or a digit ("—" is no word). */
function wordsOf(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
}

/** The page's own `<title>` (never an SVG's), as one line; undefined when it has none. */
function titleIn(page: Page): string | undefined {
  const title = page.all('title').find((element) => !insideSvg(page, element))
  return title ? title.text.replace(/\s+/g, ' ').trim() : undefined
}

/** The name a page gives itself in its `<title>`; undefined for no `<title>`, or an empty one. */
export function pageTitle(html: string): string | undefined {
  return titleIn(readPage(html)) || undefined
}

/** A script the page runs, with where it starts in the page (for line numbers). */
interface PageScript {
  text: string
  offset: number
}

/** Comments out of a script, keeping its length and lines; a `//` right after `:` is an address's. */
function uncommented(script: string): string {
  const blank = (match: string) => match.replace(/[^\n]/g, ' ')
  return script.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:\\"'`])(\/\/[^\n]*)/g, (_, before: string, comment: string) => before + blank(comment))
}

/** The scripts a page runs: its inline scripts, its event handler attributes and its `javascript:` links. */
function scriptsOf(page: Page, html: string): PageScript[] {
  const scripts: PageScript[] = []
  for (const script of page.all('script')) {
    const type = (script.getAttribute('type') ?? '').trim().toLowerCase()
    if (script.getAttribute('src') === undefined && (!type || /javascript|ecmascript|^module$/.test(type))) {
      const text = script.rawText
      const start = script.range?.[0] ?? 0
      const at = html.indexOf(text, start)
      scripts.push({ text, offset: at >= 0 ? at : start })
    }
  }
  for (const element of page.all('*')) {
    for (const [name, value] of Object.entries(element.attrs)) {
      if (/^on/i.test(name) || (name === 'href' && /^\s*javascript:/i.test(value))) {
        scripts.push({ text: value, offset: element.range?.[0] ?? 0 })
      }
    }
  }
  return scripts.map((script) => ({ ...script, text: uncommented(script.text) }))
}

/** The 1-based line of `offset` in `html`. */
const lineAt = (html: string, offset: number) => html.slice(0, offset).split('\n').length

/** What a page's scripts call of `pattern`, each once, in the order first seen, with the lines it is on. */
function calls(scripts: readonly PageScript[], pattern: RegExp, html: string): Array<{ name: string; lines: number[] }> {
  const found: Array<{ name: string; lines: number[] }> = []
  for (const script of scripts) {
    for (const match of script.text.matchAll(pattern)) {
      const name = match[1]!.replace(/\s*\.\s*/g, '.').replace(/\s+/g, ' ')
      const line = lineAt(html, script.offset + (match.index ?? 0) + match[0].indexOf(match[1]!))
      const entry = found.find((each) => each.name === name)
      if (entry) {
        if (!entry.lines.includes(line)) entry.lines.push(line)
      } else {
        found.push({ name, lines: [line] })
      }
    }
  }
  return found
}

const onLines = (lines: readonly number[]) => (lines.length === 1 ? `line ${lines[0]}` : `lines ${lines.slice(0, NAMED).join(', ')}${lines.length > NAMED ? '…' : ''}`)

/** A global's call, alone or on `window`, never a method of something else (`chart.print()`). */
const globalCall = (names: string) => new RegExp(`(?:^|[^\\w$.])((?:(?:window|self|globalThis|top|parent)\\s*\\.\\s*)?(?:${names}))\\s*\\(`, 'g')

const DIALOG_CALL = globalCall('alert|confirm|prompt')
const PRINT_CALL = globalCall('print')
const NETWORK_CALL =
  /(?:^|[^\w$.])((?:(?:window|self|globalThis)\s*\.\s*)?fetch(?=\s*\()|new\s+(?:XMLHttpRequest|WebSocket|EventSource)\b|navigator\s*\.\s*sendBeacon(?=\s*\())/g

/** A hash that is more than a plain name: `#/path`, or one holding a query string (`#a=b`, `#?a=b`). */
const NOT_PLAIN_HASH = /^#(?:\/|[^#]*[=?&])/
/** A `#/path` written in a script's string. */
const HASH_PATH_LITERAL = /(["'`])#\/[^"'`\s]*\1/g
/** A script that reads the hash (not only assigns it). */
const READS_HASH = /\blocation\s*\.\s*hash\b(?!\s*=(?!=))/
/** A script that writes the hash: `location.hash = …`, or `history.pushState` / `replaceState`. */
const WRITES_HASH = /\blocation\s*\.\s*hash\s*=(?!=)|\bhistory\s*\.\s*(?:push|replace)State\s*\(/

/** A script that sets a link's `download` and clicks it. */
const SETS_DOWNLOAD = /\.\s*download\s*=(?!=)|setAttribute\s*\(\s*["'`]download["'`]/
const CLICKS = /\.\s*click\s*\(\s*\)/

/** Whether `at` in `script` is outside every function body (brace depth 0, strings skipped): code that runs on load. */
function atTopLevel(script: string, at: number): boolean {
  let depth = 0
  let quote = ''
  for (let i = 0; i < at; i++) {
    const c = script[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'" || c === '`') quote = c
    else if (c === '{') depth++
    else if (c === '}' && depth > 0) depth--
  }
  return depth === 0
}

/** An address on the network: `http(s)://`, `ws(s)://`, `ftp://` or protocol-relative `//`. */
const REMOTE = /^\s*(?:(?:https?|wss?|ftp):)?\/\//i

/** The elements whose `href` loads something (a link's `href` only leads somewhere). */
const LOADING_HREF = new Set(['link', 'image', 'use', 'feimage', 'script'])

/** The elements a fixed width may make wider than the phone when they sit in their own scroll box. */
const SCROLLING = /^(?:table|pre|code|svg|canvas)(?![\w-])/i

/** The at-rules whose rules apply only on a wider screen than the phone's. */
const WIDE_SCREEN_ONLY = /\(\s*min-(?:device-)?width\s*:|\bwidth\s*>|<\s*=?\s*width\b|min-inline-size\s*:/i

/** A length in CSS pixels: px, or rem and em at the browser's 16 px. */
function pixels(value: string): number | undefined {
  const length = /^(\d+(?:\.\d+)?)(px|r?em)(?:\s*!important)?$/i.exec(value.trim())
  return length ? Number(length[1]) * (length[2]!.toLowerCase() === 'px' ? 1 : 16) : undefined
}

/** A `max-width` that keeps a wider `width` on the phone: a share of the room, or a narrow length. */
function shrinks(value: string): boolean {
  const px = pixels(value)
  return /%|vw|vmin|calc\(|min\(|clamp\(/i.test(value) || (px !== undefined && px <= PHONE_WIDTH_PX)
}

/**
 * What `html`, a page's text as the agent wrote it, breaks of the page contract, in the order the
 * contract names them. None for a page that keeps it.
 */
export function lintPageContract(html: string): ContractFinding[] {
  const page = readPage(html)
  const findings: ContractFinding[] = []
  const sheet: Sheet = { rules: [], statements: [] }

  for (const element of page.all('style')) readSheet(element.rawText, sheet)
  for (const element of page.all('[style]')) {
    const tag = tagOf(element)
    const where = `a style attribute on <${tag}>`
    const attribute: Sheet = { rules: [], statements: [] }
    readBlock(element.getAttribute('style') ?? '', 0, [], where, attribute)
    for (const rule of attribute.rules) sheet.rules.push({ ...rule, selector: '', element: tag })
  }

  // Name: the <title>, in the first 8 KB, 2 to 4 words.
  const name = titleIn(page)
  const titleAt = html.search(/<title[\s>]/i)
  const late = titleAt >= 0 && byteLength(html.slice(0, titleAt)) > PAGE_TITLE_WITHIN_BYTES
  const words = name === undefined ? 0 : wordsOf(name).length
  if (name === undefined || name === '') {
    findings.push({
      kind: 'name',
      text: `Name: the page has ${name === undefined ? 'no <title>' : 'an empty <title>'}. Start the page with <title> holding its name, ${PAGE_NAME_WORDS.min} to ${PAGE_NAME_WORDS.max} words.`,
    })
  } else if (late || nameWordsFit(name) !== true) {
    const problems = [
      ...(late ? [`comes after the first ${PAGE_TITLE_WITHIN_BYTES / 1024} KB of the page; put it first`] : []),
      ...(nameWordsFit(name) !== true
        ? [
            `is ${words} word${words === 1 ? '' : 's'}; a name is ${PAGE_NAME_WORDS.min} to ${PAGE_NAME_WORDS.max} words that pick this page out of a list, never a category alone or "Name: explanation", and the explanation goes in the description`,
          ]
        : []),
    ]
    findings.push({ kind: 'name', text: `Name: the <title> "${excerpt(name)}" ${problems.join(', and ')}.` })
  }

  // Format: the viewport meta, so a phone draws the page at its own width.
  if (!page.all('meta').some((meta) => (meta.getAttribute('name') ?? '').trim().toLowerCase() === 'viewport')) {
    findings.push({
      kind: 'viewport',
      text: 'Format: the page has no viewport meta, so a phone draws it zoomed out. Add <meta name="viewport" content="width=device-width, initial-scale=1"> in the head.',
    })
  }

  // Themes: every colour a :root token.
  const written: string[] = []
  const light = new Set<string>()
  const dark = new Map<string, string>()
  for (const rule of sheet.rules) {
    const root = onRoot(rule)
    const darkRule = inDark(rule)
    for (const declaration of rule.declarations) {
      const token = declaration.property.startsWith('--')
      if (token) {
        if (!darkRule) light.add(declaration.property)
        else if (!dark.has(declaration.property)) dark.set(declaration.property, rule.where)
      }
      if (!(token && root) && writesColour(declaration.property, declaration.value)) {
        written.push(`"${declarationText(declaration)}" in ${rule.selector ? `"${excerpt(rule.where)}"` : rule.where}`)
      }
    }
  }
  const colours = [...new Set(written)]
  if (colours.length > 0) {
    findings.push({
      kind: 'colour',
      text: `Themes: ${colours.length === 1 ? 'a colour is' : `${colours.length} colours are`} written in place, not as a :root token: ${examples(colours)}. Define each as a token on :root with its dark value, and use var(--token).`,
    })
  }
  const darkOnly = [...dark.keys()].filter((token) => !light.has(token))
  if (darkOnly.length > 0) {
    findings.push({
      kind: 'darkOnly',
      text: `Themes: ${examples(darkOnly)} ${darkOnly.length === 1 ? 'is' : 'are'} defined only in a dark block, so the light theme has no value for ${darkOnly.length === 1 ? 'it' : 'them'} (the light value is missing). Give each its light value on bare :root.`,
    })
  }

  const background = (declaration: Declaration) =>
    (declaration.property === 'background' || declaration.property === 'background-color') &&
    !/^(?:transparent|none|initial|inherit|unset|revert)$/i.test(declaration.value.replace(/\s*!important$/i, ''))
  const onBody = (rule: CssRule) =>
    rule.element === 'body' ||
    (rule.selector !== '' && selectorsOf(rule.selector).some((part) => /^(?:(?::root|html)\s*>?\s*)?body(?![\w-])(?:[.:#[][^\s>+~]*)?$/i.test(part)))
  if (!sheet.rules.some((rule) => onBody(rule) && !inDark(rule) && rule.declarations.some(background))) {
    findings.push({
      kind: 'background',
      text: "Themes: the body has no explicit background, so the viewer's own shows through. Set one from a token: body { background: var(--bg) }.",
    })
  }

  // Phone width: no fixed width wider than the phone.
  const scrolls = (declaration: Declaration) =>
    (declaration.property === 'overflow-x' || declaration.property === 'overflow') && /\b(?:auto|scroll)\b/i.test(declaration.value)
  const scrollRules = sheet.rules.filter((rule) => rule.declarations.some(scrolls))
  const scrollBox = scrollRules.length > 0
  const scrollSelectors = scrollRules.flatMap((rule) => (rule.selector ? selectorsOf(rule.selector) : []))
  const inScrollBox = (element: HTMLElement): boolean =>
    page
      .lineage(element)
      .some(
        (box) =>
          /\boverflow(?:-x)?\s*:\s*(?:auto|scroll)\b/i.test(box.getAttribute('style') ?? '') ||
          scrollSelectors.some((selector) => page.is(box, selector)),
      )
  /**
   * Whether the elements a rule sizes sit in their own scroll box. A rule whose elements the markup
   * does not hold (a script builds them), or whose selector cannot be read, is taken as scrolling
   * when the page has a scroll box at all: nothing finds where those elements go.
   */
  const scrollsInBox = (selector: string): boolean => {
    const sized = selectorsOf(selector).flatMap((part) => page.all(part))
    return sized.length === 0 ? scrollBox : sized.every(inScrollBox)
  }
  const wide: string[] = []
  for (const rule of sheet.rules) {
    if (rule.within.some((prelude) => WIDE_SCREEN_ONLY.test(prelude))) continue
    const subjects = rule.element ? [rule.element] : selectorsOf(rule.selector).map((part) => part.split(/[\s>+~]+/).pop()!)
    if (scrollBox && subjects.every((subject) => SCROLLING.test(subject)) && (rule.element ? true : scrollsInBox(rule.selector))) continue
    const kept = rule.declarations.some(
      (declaration) => (declaration.property === 'max-width' || declaration.property === 'max-inline-size') && shrinks(declaration.value),
    )
    for (const declaration of rule.declarations) {
      const px = /^(?:min-)?(?:width|inline-size)$/.test(declaration.property) ? pixels(declaration.value) : undefined
      // A max-width that shrinks the box keeps its width on the phone; nothing keeps a min-width.
      if (px !== undefined && px > PHONE_WIDTH_PX && (declaration.property.startsWith('min-') || !kept)) {
        wide.push(`"${declarationText(declaration)}" in ${rule.selector ? `"${excerpt(rule.where)}"` : rule.where}`)
      }
    }
  }
  for (const element of page.all('table[width], td[width], th[width], col[width]')) {
    const tag = tagOf(element)
    const value = Number(/^\s*(\d+)\s*$/.exec(element.getAttribute('width') ?? '')?.[1])
    if (value > PHONE_WIDTH_PX && !(tag === 'table' && inScrollBox(element))) wide.push(`width="${value}" on <${tag}>`)
  }
  if (wide.length > 0) {
    findings.push({
      kind: 'width',
      text: `Phone width: a fixed width wider than a phone (${PHONE_WIDTH_PX} px): ${examples(wide)}. The page must work at ${PHONE_WIDTH_PX} px without scrolling sideways: use max-width, a share of the room or wrapping flex and grid rows, and let only a table, diagram or code that must be wider scroll, in its own overflow-x: auto box.`,
    })
  }

  // Frame limits and the network, in the page's scripts.
  const scripts = scriptsOf(page, html)
  const dialogs = calls(scripts, DIALOG_CALL, html)
  const prints = calls(scripts, PRINT_CALL, html)
  const network = calls(scripts, NETWORK_CALL, html)
  if (dialogs.length > 0) {
    findings.push({
      kind: 'alert',
      text: `Frame limits: the page calls ${dialogs.map((call) => `${call.name}() on ${onLines(call.lines)}`).join(', ')}, and a page opens no dialogs. Build the message or the confirmation into the page.`,
    })
  }
  if (prints.length > 0) {
    findings.push({
      kind: 'print',
      text: `Frame limits: the page calls ${prints.map((call) => `${call.name}()`).join(', ')}. Offer no printing and no "Save as PDF": the viewer has Export, PDF included.`,
    })
  }
  if (network.length > 0) {
    findings.push({
      kind: 'fetch',
      text: `No network: the page uses ${network.map((call) => call.name).join(', ')}, and nothing loads from the network. Put the data in the page itself, or in the artifact's data (write_artifact_data).`,
    })
  }
  // A link given `download` and clicked by code that runs on load (not in a handler) starts a download by itself
  const selfDownload = scripts.find(
    (script) => SETS_DOWNLOAD.test(script.text) && [...script.text.matchAll(new RegExp(CLICKS.source, 'g'))].some((match) => atTopLevel(script.text, match.index ?? 0)),
  )
  if (selfDownload) {
    findings.push({
      kind: 'download',
      text: `Frame limits: a script on line ${lineAt(html, selfDownload.offset)} starts a download by itself. Start a download only from the person's click, or leave it to the viewer's Export.`,
    })
  }

  // The network: addresses the page loads from. Scripts, stylesheets and fonts are refused (the kit has them).
  const remoteCode: string[] = []
  const remote: string[] = []
  for (const element of page.all('*')) {
    const tag = tagOf(element)
    for (const [name, value] of Object.entries(element.attrs)) {
      if (name === 'srcset' || name === 'imagesrcset') {
        for (const candidate of value.split(',')) {
          const address = candidate.trim().split(/\s+/)[0] ?? ''
          if (REMOTE.test(address)) remote.push(`${name}="${excerpt(address)}"`)
        }
        continue
      }
      const loads =
        name === 'src' ||
        name === 'poster' ||
        name === 'background' ||
        (name === 'data' && tag === 'object') ||
        ((name === 'href' || name === 'xlink:href') && LOADING_HREF.has(tag))
      if (!loads || !REMOTE.test(value)) continue
      const code = (tag === 'script' && name === 'src') || (tag === 'link' && name === 'href')
      const where = `${name}="${excerpt(value)}"${code ? ` on <${tag}> (line ${lineAt(html, element.range?.[0] ?? 0)})` : ''}`
      ;(code ? remoteCode : remote).push(where)
    }
  }
  for (const rule of sheet.rules) {
    const fontFace = /^@font-face/i.test(rule.selector)
    for (const declaration of rule.declarations) {
      for (const match of declaration.value.matchAll(/\burl\(\s*(["']?)([^"')]*)\1\s*\)/gi)) {
        if (REMOTE.test(match[2]!)) (fontFace ? remoteCode : remote).push(`url(${excerpt(match[2]!)})${fontFace ? ' in @font-face' : ''}`)
      }
    }
  }
  for (const statement of sheet.statements) {
    const imported = /^@import\s+(?:url\(\s*)?(["']?)([^"')\s]*)\1/i.exec(statement)?.[2]
    if (imported && REMOTE.test(imported)) remoteCode.push(`@import ${excerpt(imported)}`)
  }
  const codeAddresses = [...new Set(remoteCode)]
  if (codeAddresses.length > 0) {
    findings.push({
      kind: 'remoteScript',
      text: `No network: the page loads ${codeAddresses.length === 1 ? 'a script, stylesheet or font' : `${codeAddresses.length} scripts, stylesheets or fonts`} from outside the bundled kit: ${examples(codeAddresses)}. Take libraries and fonts from the kit (<script src="kit:chart.js">, <link rel="stylesheet" href="kit:fonts/…">) or put them in the page.`,
    })
  }
  const addresses = [...new Set(remote)]
  if (addresses.length > 0) {
    findings.push({
      kind: 'remote',
      text: `No network: the page loads ${addresses.length === 1 ? 'an address' : `${addresses.length} addresses`} from the network, which the viewer blocks: ${examples(addresses)}. Put images in the page as data: URIs.`,
    })
  }

  // Links and state: only a plain #name in a link or in location.hash, never #/path or a query string.
  const hashes: string[] = []
  for (const element of page.all('a[href], area[href]')) {
    const href = element.getAttribute('href')?.trim() ?? ''
    if (NOT_PLAIN_HASH.test(href)) hashes.push(`href="${excerpt(href)}"`)
  }
  for (const script of scripts) {
    for (const match of script.text.matchAll(HASH_PATH_LITERAL)) hashes.push(excerpt(match[0]))
    if (/\bURLSearchParams\b/.test(script.text) && READS_HASH.test(script.text) && WRITES_HASH.test(script.text)) {
      hashes.push('a URLSearchParams query string kept in location.hash')
    }
  }
  const uniqueHashes = [...new Set(hashes)]
  if (uniqueHashes.length > 0) {
    findings.push({
      kind: 'hash',
      text: `Links and state: the page puts more than a plain #name in the URL's hash: ${examples(uniqueHashes)}. Keep only a plain #name there (#fixme, #builds), never #/path or a query string; keep the rest of the page's state (a search's text, other filters) in the page.`,
    })
  }

  // Diagrams (the guide's inline SVG rules): a drawing with words in it.
  const diagramProblems: string[] = []
  const rootTokens = new Map<string, string>()
  for (const rule of sheet.rules) {
    if (!onRoot(rule) || inDark(rule)) continue
    for (const declaration of rule.declarations) {
      if (declaration.property.startsWith('--')) rootTokens.set(declaration.property, declaration.value)
    }
  }
  const resolved = (value: string, depth = 0): string => {
    const token = /var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/i.exec(value)
    if (!token || depth > 4) return value
    return resolved(value.replace(token[0], rootTokens.get(token[1]!) ?? token[2] ?? ''), depth + 1)
  }
  page.all('svg').forEach((svg, index) => {
    if (svg.getAttribute('aria-hidden') === 'true' || insideSvg(page, svg) || svg.querySelectorAll('text').length === 0) return
    const label = svg.getAttribute('aria-label')?.trim()
    const where = label ? `the SVG "${excerpt(label)}"` : `SVG ${index + 1}`
    const sizes = new Set<string>()
    const paints: string[] = []
    const partClasses = new Set<string>()
    let arrows = svg.querySelectorAll('marker, [marker-end], [marker-start], [marker-mid]').length > 0
    for (const node of [svg, ...svg.querySelectorAll('*')]) {
      const style = node.getAttribute('style') ?? ''
      const writtenSizes = [node.getAttribute('font-size'), /(?:^|;)\s*font-size\s*:\s*([^;]+)/i.exec(style)?.[1]]
      for (const size of writtenSizes) {
        const px = svgFontPx(size)
        if (px !== undefined && (px < DIAGRAM_TEXT_PX.min || px > DIAGRAM_TEXT_PX.max)) sizes.add(`${px}px`)
      }
      for (const className of (node.getAttribute('class') ?? '').split(/\s+/)) if (className) partClasses.add(className)
      for (const paint of SVG_PAINT) {
        const value = node.getAttribute(paint)
        if (value) paints.push(value)
      }
      for (const match of style.matchAll(/(?:^|;)\s*(fill|stroke|color|stop-color)\s*:\s*([^;]+)/gi)) paints.push(match[2]!)
      if (/(?:^|;)\s*marker(?:-(?:start|mid|end))?\s*:/i.test(style)) arrows = true
    }
    const textClasses = new Set<string>()
    for (const part of svg.querySelectorAll('text, tspan')) {
      for (const className of (part.getAttribute('class') ?? '').split(/\s+/)) if (className) textClasses.add(className)
    }
    for (const rule of sheet.rules) {
      if (!rule.selector) continue
      const lasts = selectorsOf(rule.selector).map((part) => part.trim().split(/[\s>+~]+/).pop() ?? '')
      const classesOf = (last: string) => [...last.matchAll(/\.([\w-]+)/g)].map((match) => match[1]!)
      const sizesText = lasts.some((last) => /^(?:text|tspan)(?![\w-])/i.test(last) || classesOf(last).some((n) => textClasses.has(n)))
      const paintsPart = !inDark(rule) && lasts.some((last) => SVG_PART.test(last) || classesOf(last).some((n) => partClasses.has(n)))
      for (const declaration of rule.declarations) {
        if (sizesText && declaration.property === 'font-size') {
          const px = svgFontPx(declaration.value.replace(/\s*!important$/i, ''))
          if (px !== undefined && (px < DIAGRAM_TEXT_PX.min || px > DIAGRAM_TEXT_PX.max)) sizes.add(`${px}px (${excerpt(rule.selector)})`)
        }
        if (paintsPart && (SVG_PAINT as readonly string[]).includes(declaration.property)) paints.push(declaration.value)
        if (paintsPart && /^marker(?:-(?:start|mid|end))?$/.test(declaration.property)) arrows = true
      }
    }
    if (sizes.size > 0) diagramProblems.push(`${where} sets text at ${[...sizes].join(', ')}`)
    const hues: { hue: number; shown: string }[] = []
    for (const paint of paints) {
      const colour = COLOUR_IN.exec(resolved(paint))?.[0]
      const hue = colour === undefined ? undefined : hueOf(colour)
      if (hue === undefined || hues.some((each) => hueDistance(each.hue, hue) <= DIAGRAM_HUE.apart)) continue
      const token = /var\(\s*(--[\w-]+)/i.exec(paint)?.[1]
      hues.push({ hue, shown: token ? `${token} ${colour}` : `${colour}` })
    }
    if (arrows && hues.length > 1) diagramProblems.push(`${where} paints in ${hues.length} hues (${hues.map((each) => each.shown).join(', ')})`)
    const inside = [...new Set(svg.querySelectorAll('*').map(tagOf).filter((tag) => tag === 'script' || tag === 'style' || tag === 'foreignobject'))].map((tag) =>
      tag === 'foreignobject' ? '<foreignObject>' : `<${tag}>`,
    )
    if (inside.length > 0) diagramProblems.push(`${where} holds ${inside.join(', ')}`)
    if (svg.getAttribute('viewBox') === undefined) diagramProblems.push(`${where} has no viewBox`)
    if (svg.getAttribute('role') !== 'img' || !label) diagramProblems.push(`${where} has no role="img" with an aria-label`)
    const figure = page.lineage(svg).find((element) => tagOf(element) === 'figure')
    if (!figure || figure.querySelectorAll('figcaption').length === 0) diagramProblems.push(`${where} is not in a <figure> with a <figcaption>`)
  })
  if (diagramProblems.length > 0) {
    findings.push({
      kind: 'diagram',
      text: `Diagrams: an inline SVG breaks the page guide's rules: ${examples(diagramProblems)}. Size it by viewBox; text ${DIAGRAM_TEXT_PX.min} to ${DIAGRAM_TEXT_PX.max} px; strokes and text in currentColor, and one hue only, from a token, for the element that carries the meaning; no script, style or foreignObject inside it (style it from the page's own stylesheet); role="img" with an aria-label that says what it shows; one <figure> with a <figcaption> around it.`,
    })
  }

  // Rows: a page with a form that keeps rows but never writes one loses what the person adds
  if (capabilitiesInContent(html).includes('db') && page.all('form').length > 0) {
    const writes = scripts.some((script) => /\.\s*(?:add|set|update|delete)\s*\(/.test(script.text) && /\bdb\b/.test(script.text))
    if (!writes) {
      findings.push({
        kind: 'rows',
        text: 'Rows: the page declares `db` and has a form, but its scripts never write a row (no db.add, set, update or delete), so what the person adds is gone when the page opens again. Save each change with nexgile.db (add, update, delete) and draw the list from db.watch.',
      })
    }
  }

  // Icons: Lucide draws <i data-lucide> only once its script is loaded and createIcons() runs
  // A <template>'s markup is filled in by the page's script before it is drawn, so its names are not read here
  const iconElements = page.all(`[${ICON_ATTRIBUTE}]`).filter((element) => !insideSvg(page, element) && !insideTemplate(page, element))
  if (iconElements.length > 0) {
    const iconProblems: string[] = []
    const loadsIcons = page.all('script[src]').some((script) => kitFileOf(script.getAttribute('src'))?.toLowerCase() === ICONS_KIT_FILE)
    if (!loadsIcons) iconProblems.push(`the page has ${iconElements.length} <i ${ICON_ATTRIBUTE}> but does not load <script src="kit:${ICONS_KIT_FILE}"></script>, so none is drawn`)
    else if (!scripts.some((script) => /\blucide\s*\.\s*createIcons\s*\(/.test(script.text))) {
      iconProblems.push('the page loads kit:icons.js but never calls lucide.createIcons(), so no icon is drawn')
    }
    const unknown = new Map<string, string>()
    const placeholders = new Set<string>()
    const spaced = new Set<string>()
    let empty = 0
    for (const element of iconElements) {
      // As written: Lucide does not trim the name, and a leading space makes it find nothing
      const name = element.getAttribute(ICON_ATTRIBUTE) ?? ''
      if (name.trim() === '') empty++
      else if (/\$\{|\{\{|\{%|<%/.test(name)) placeholders.add(name)
      else if (unknownIconName(name) && !unknownIconName(name.trim())) spaced.add(name.trim())
      else {
        const missing = unknownIconName(name)
        if (missing && !unknown.has(name)) unknown.set(name, missing.closest)
      }
    }
    if (empty > 0) iconProblems.push(`${empty === 1 ? 'an' : `${empty}`} <i ${ICON_ATTRIBUTE}> ${empty === 1 ? 'names' : 'name'} no icon, so ${empty === 1 ? 'it draws' : 'they draw'} nothing`)
    if (spaced.size > 0) {
      iconProblems.push(
        `${spaced.size === 1 ? 'an icon name starts' : `${spaced.size} icon names start`} with a space, which Lucide keeps, so ${spaced.size === 1 ? 'it draws' : 'they draw'} nothing: ${examples([...spaced].map((name) => `" ${excerpt(name)}" (write "${excerpt(name)}")`))}`,
      )
    }
    if (placeholders.size > 0) {
      iconProblems.push(
        `${placeholders.size === 1 ? 'an icon name is a template placeholder' : `${placeholders.size} icon names are template placeholders`} that nothing fills in, so Lucide looks for that text and draws nothing: ${examples([...placeholders].map((name) => `"${excerpt(name)}"`))} (write the name itself, or build that markup in the script and call lucide.createIcons() after it)`,
      )
    }
    if (unknown.size > 0) {
      iconProblems.push(
        `${unknown.size === 1 ? 'an icon name is' : `${unknown.size} icon names are`} not in the kit's Lucide, so ${unknown.size === 1 ? 'it draws' : 'they draw'} nothing: ${examples([...unknown].map(([name, closest]) => `"${excerpt(name)}" (closest: "${closest}")`))}`,
      )
    }
    if (iconProblems.length > 0) {
      findings.push({
        kind: 'icons',
        text: `Icons: ${iconProblems.join('; ')}. Load <script src="kit:${ICONS_KIT_FILE}"></script>, call lucide.createIcons() once after the markup, and write each name as Lucide spells it, in kebab-case (arrow-right, circle-check).`,
      })
    }
  }

  // Kit root: kit:ui.css sets the style's fonts, colours and form-field tokens on `.ui` only
  const linksUiKit = page.all('link[href]').some((link) => kitFileOf(link.getAttribute('href'))?.toLowerCase() === 'ui.css')
  if (linksUiKit && page.all('.ui').length === 0 && !scripts.some((script) => /classList\s*\.\s*(?:add|toggle)\s*\(\s*["'`]ui["'`]/.test(script.text))) {
    const used = [...new Set(page.all('[class]').flatMap((element) => (element.getAttribute('class') ?? '').split(/\s+/).filter((name) => name.startsWith('ui-'))))]
    if (used.length > 0) {
      findings.push({
        kind: 'kitRoot',
        text: `UI kit: the page links kit:ui.css and uses its classes (${examples(used.map((name) => `.${name}`))}) but no element has class "ui", so the kit's base never applies: text falls back to the browser's serif and form fields have no border. Put class="ui" on <body>.`,
      })
    }
  }

  // Size: the viewer opens no page over the limit, so the person never sees it.
  const bytes = byteLength(html)
  if (bytes > PAGE_MAX_BYTES) {
    findings.push({
      kind: 'size',
      text: `Size: the page's file is ${(bytes / MB).toFixed(1)} MB (${bytes} bytes), over the ${PAGE_MAX_BYTES / MB} MB (${PAGE_MAX_BYTES} bytes) a page may be, its data: URIs included, so the viewer does not open it. Make images smaller or fewer.`,
    })
  }

  return findings
}

/**
 * The contract rules that apply to an `app` (ART-73, #315): what its own code does in the frame
 * (dialogs, printing, the network, a download by itself, the URL's hash) and the addresses it
 * loads. The rest is not the app's to fix: its page is the compiler's shell (no <title>, the
 * background, viewport and colours from the kit's ui.css and design style, and its body has class `ui`, so `kitRoot` never applies), the size is held by the
 * build (ART-67), the diagram, icon and template rules are html's, and a page's `rows` rule (a form
 * that never writes) has its app counterpart in the render check (rows written as it renders).
 */
export const APP_CONTRACT_FINDINGS: ReadonlySet<ContractFindingKind> = new Set(['alert', 'print', 'fetch', 'download', 'hash', 'remote', 'remoteScript'])

/** An address an app's JSX loads: `src`, `srcSet` or `poster` given a network address. */
const APP_REMOTE_ATTRIBUTE = /\b(src|srcSet|poster)\s*=\s*\{?\s*(["'`])((?:(?:https?|wss?|ftp):)?\/\/[^"'`\s]*)\2/g

/**
 * The page contract lint of an app (ART-73): the rules that apply to it (`APP_CONTRACT_FINDINGS`),
 * read in the app's own TSX. Its built page holds the kit's pinned React, Recharts and Lucide too,
 * which the agent did not write and cannot change, and puts all of it on one line; the TSX is what
 * the agent fixes, and its lines are the ones a finding names (the TSX is read as a script that
 * starts on line 1). `alert` still refuses the write, as for html.
 */
export function lintAppContract(tsx: string): ContractFinding[] {
  const findings = lintPageContract(`<script>${tsx.replace(/<\/(script)/gi, '<\\/$1')}</script>`).filter((finding) => APP_CONTRACT_FINDINGS.has(finding.kind))
  const remote = new Set<string>()
  for (const match of tsx.matchAll(APP_REMOTE_ATTRIBUTE)) {
    remote.add(`${match[1]}="${excerpt(match[3]!)}" on line ${tsx.slice(0, match.index ?? 0).split('\n').length}`)
  }
  if (remote.size > 0) {
    findings.push({
      kind: 'remote',
      text: `No network: the app loads ${remote.size === 1 ? 'an address' : `${remote.size} addresses`} from the network, which the viewer blocks: ${examples([...remote])}. Put images in the app as data: URIs, or draw them with lucide-react icons or SVG.`,
    })
  }
  return findings.map((finding) => ({ ...finding, text: finding.text.replace(/\bthe page\b/g, 'the app').replace(/\bThe page\b/g, 'The app') }))
}

/** How every contract check in a tool's result begins. */
export function contractCheckHeader(version: number): string {
  return `Page contract check of version ${version}:`
}

/**
 * What a check of the fix pass's own version says instead of asking for a fix: a version saved
 * after an earlier one of the same artifact in the same turn is the one fix pass, and a check that
 * asked it to fix again would start a chain of versions made only to pass the check.
 */
export const FIX_PASS_FINDINGS_STAY =
  "This version is your one fix pass for the person's message, so leave these findings as they are: do not update the artifact again only for them."

export interface CheckTextOptions {
  /** An earlier write of this artifact was made in this turn: this one is a fix pass. */
  fixPass?: boolean
}

/**
 * The words the artifact tools add to their result for version `version` of a page: that the
 * contract check found nothing, or what it found and the one fix pass to make. The version is saved
 * either way; blocking findings never get here (they refuse the write).
 */
export function contractCheckText(version: number, findings: readonly ContractFinding[], options: CheckTextOptions = {}): string {
  if (findings.length === 0) return `${contractCheckHeader(version)} no findings.`
  return [
    `${contractCheckHeader(version)} ${findings.length} finding${findings.length === 1 ? '' : 's'}. Version ${version} is saved as it is.`,
    ...findings.map((finding) => `- ${finding.text}`),
    options.fixPass
      ? FIX_PASS_FINDINGS_STAY
      : 'Fix them in one update of this artifact, and keep what the person asked for in so many words. That update is the one fix pass: if a contract finding remains after it, leave it, and never update the artifact again only for these findings.',
  ].join('\n')
}

/** The refusal for blocking findings: what to fix; nothing was stored. */
export function contractRefusalText(findings: readonly ContractFinding[]): string {
  return [
    `The page breaks the page contract in ${findings.length === 1 ? 'a way' : 'ways'} the viewer cannot show, so nothing was written:`,
    ...findings.map((finding) => `- ${finding.text}`),
    'Fix these and save again.',
  ].join('\n')
}
