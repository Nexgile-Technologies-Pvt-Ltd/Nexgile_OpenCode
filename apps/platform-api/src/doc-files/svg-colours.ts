/**
 * The colours of an SVG that `beautiful-mermaid` drew, as plain values (SGN-3). It writes them as CSS variables and mixes
 * of them (`var(--_line)`, `color-mix(in srgb, var(--fg) 5%, var(--bg))`), which a browser works out and an SVG renderer
 * without a browser does not.
 */
type Rgb = [number, number, number]

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

function rgbOf(colour: string): Rgb | null {
  const m = HEX.exec(colour.trim())
  if (!m) return null
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!
  return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb
}

/** The arguments of a CSS function, split at its own commas. */
function splitArguments(text: string): string[] {
  const out = ['']
  let depth = 0
  for (const char of text) {
    if (char === '(') depth++
    else if (char === ')') depth--
    if (char === ',' && depth === 0) out.push('')
    else out[out.length - 1] += char
  }
  return out.map((a) => a.trim())
}

/** Where the bracket that opens at `open` closes, or -1. */
function closingBracket(text: string, open: number): number {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return i
  }
  return -1
}

/** `text` with every `var()` and `color-mix()` worked out; what cannot be is black. */
function resolved(text: string, variables: ReadonlyMap<string, string>, depth = 0): string {
  let out = ''
  let at = 0
  const call = /(?:var|color-mix)\(/g
  for (;;) {
    call.lastIndex = at
    const m = call.exec(text)
    if (!m) return out + text.slice(at)
    const open = m.index + m[0].length - 1
    const close = closingBracket(text, open)
    if (close < 0) return out + text.slice(at)
    out += text.slice(at, m.index) + valueOf(m[0].startsWith('var'), splitArguments(text.slice(open + 1, close)), variables, depth)
    at = close + 1
  }
}

function valueOf(isVariable: boolean, args: readonly string[], variables: ReadonlyMap<string, string>, depth: number): string {
  // a drawing's variables are a few steps deep; one that names itself ends here
  if (depth > 12) return '#000000'
  if (isVariable) {
    const own = variables.get(args[0] ?? '')
    return resolved(own ?? args.slice(1).join(', ') ?? '', variables, depth + 1).trim() || '#000000'
  }
  const parts = args.slice(1).map((a) => {
    const m = /^(.*?)(?:(?:(?<!\s)\s+|(?<!\d))(\d+(?:\.\d+)?)%)?$/s.exec(resolved(a, variables, depth + 1).trim())
    return { colour: rgbOf(m?.[1] ?? ''), share: m?.[2] === undefined ? null : Number(m[2]) / 100 }
  })
  const [a, b] = parts
  if (!a?.colour || !b?.colour) return '#000000'
  const share = a.share ?? (b.share === null ? 0.5 : 1 - b.share)
  const mixed = a.colour.map((v, i) => Math.round(v * share + b.colour![i]! * (1 - share)))
  return `#${mixed.map((v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0')).join('')}`
}

/** The SVG with plain colours. */
export function withPlainColours(svg: string): string {
  const variables = new Map<string, string>()
  // a declaration ends at its `;`, at the end of the attribute or at the end of its rule
  for (const m of svg.matchAll(/(?<![\w-])(--[\w-]+)\s*:\s*([^;"}]+)/g)) variables.set(m[1]!, m[2]!.trim())
  return resolved(svg.replace(/(?<![\w-])(--[\w-]+)\s*:\s*[^;"}]+;?/g, ''), variables)
}
