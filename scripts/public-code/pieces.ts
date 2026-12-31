/** Cuts pieces out of code and changes them as somebody would who copies them (SCN-7), for `measure.ts`. The same seed gives the same pieces. */
import { commentsOf, isKeyword, languageOf, tokensOf } from '../../packages/shared/src/public-code/fingerprints.ts'

/** Whole numbers from a seed (mulberry32). */
export function dice(seed: number): (below: number) => number {
  let a = seed
  return (below) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % below
  }
}

export interface Piece { path: string; text: string; from: number }

/** Fewer tokens are no piece of code that somebody copies: a short function, or a long comment above one. */
const MIN_PIECE = 120

const depth = (line: string) => line.length - line.trimStart().length
/** A function, a method or a class of 15 to 60 lines with code in most of them. */
export function pieceOf(path: string, text: string, roll: (below: number) => number): Piece | null {
  const lines = text.split('\n')
  if (lines.length < 20) return null
  const begins = lines.flatMap((l, i) => (depth(l) <= 4 && /^\s*(?:export |default |async |public |private |protected |static |pub |final |abstract )*(?:function|def|class|func|fn|impl|const \w+ = (?:async )?\(|[\w<>[\], ]+\([^;]*\)\s*\{)/.test(l) ? [i] : []))
  if (!begins.length) return null
  const start = begins[roll(begins.length)]!
  let end = start + 1
  // until a line with code stands as far left as the first one again, and closes it
  while (end < lines.length && (!lines[end]!.trim() || depth(lines[end]!) > depth(lines[start]!))) end++
  if (end < lines.length && /^\s*[}\])]/.test(lines[end]!)) end++
  const piece = lines.slice(start, Math.min(end, start + 60))
  if (piece.filter((l) => /\w/.test(l) && !/^\s*(?:\/\/|\*|\/\*|#)/.test(l)).length < 15) return null
  const cutOut = piece.join('\n')
  return tokensOf(cutOut, languageOf(path)!).count < MIN_PIECE ? null : { path, text: cutOut, from: start + 1 }
}

/** Leaves texts and comments alone. */
const PARTS = /\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|[A-Za-z_$][\w$]*|\d[\w.]*|\s+|[^\s\w]/g
/** Every word gets another name that is not the language's own. */
export function renamed({ path, text }: Piece, roll: (below: number) => number): string {
  const names = new Map<string, string>()
  const language = languageOf(path)!
  const isPython = language === 'python'
  return text.replace(isPython ? new RegExp(`#[^\\n]*|${PARTS.source}`, 'g') : PARTS, (part) => {
    if (!/^[A-Za-z_$]/.test(part) || isKeyword(language, part)) return part
    if (!names.has(part)) names.set(part, `${'abcdefghijklmnopqrstuvw'[roll(23)]}${['alue', 'tem', 'ode', 'ount', 'esult', 'ist', 'ey', 'art'][roll(8)]}${names.size}`)
    return names.get(part)!
  })
}

/** Other line breaks, other spaces, other quotes, no comments, no semicolons at the end of a line. */
export function formatted({ path, text }: Piece, roll: (below: number) => number): string {
  const comments = commentsOf(languageOf(path)!)
  if (comments === 'python' || comments === 'hash') {
    return text.replace(/^(\s*)#[^\n]*\n/gm, '').split('\n').flatMap((l) => [l.replace(/^( +)/, (s) => '\t'.repeat(Math.ceil(s.length / 4))), ...(roll(6) ? [] : [''])]).join('\n').replaceAll("'", '"')
  }
  let out = ''
  for (const part of text.match(PARTS) ?? []) {
    if (part.startsWith('//') || part.startsWith('/*')) continue
    if (/^\s+$/.test(part)) { out += part.includes('\n') ? (roll(3) ? '\n' : ' ') : ' '; continue }
    out += part === ';' ? (roll(2) ? '' : ';') : /^'[^"]*'$/.test(part) ? `"${part.slice(1, -1)}"` : part === '{' ? '\n{\n  ' : part
  }
  return out
}

/** Every eighth line or so is left out or has another one before it. */
export function edited({ text }: Piece, roll: (below: number) => number): string {
  return text.split('\n').flatMap((l) => (roll(8) ? [l] : roll(2) ? [] : [`${' '.repeat(depth(l))}log(${roll(100)})`, l])).join('\n')
}
