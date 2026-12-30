/** How a value is written in YAML when a person would have written it: without quotes where nobody can misread it. */

import { strangeIn, withoutStrange } from '../signs/index.ts'

/** The words that YAML 1.2, or an older program, reads as true, false or nothing. */
const OTHER_WORDS = /^(?:null|~|true|false|yes|no|on|off|y|n)$/i
const NUMBER = /^(?:0o[0-7]+|0x[\da-f]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?|[-+]?\.(?:inf|nan))$/i
/** Characters that nobody sees, or that not every reader takes as they are. */
const hasHidden = (text: string) => strangeIn(text).length > 0

function isPlain(text: string, inFlow: boolean): boolean {
  if (text === '' || text !== text.trim() || /[\n\t]/.test(text) || hasHidden(text)) return false
  if (/^[-?:,[\]{}#&*!|>'"%@`=<]/.test(text) || /:(?:\s|$)|\s#/.test(text) || text.startsWith('...')) return false
  if (inFlow && /[,[\]{}]/.test(text)) return false
  return !OTHER_WORDS.test(text) && !NUMBER.test(text)
}

/** `\u200b`, `\U000e0041` */
export function escaped(sign: string): string {
  const code = sign.codePointAt(0)!.toString(16)
  return code.length > 4 ? `\\U${code.padStart(8, '0')}` : `\\u${code.padStart(4, '0')}`
}

/** As JSON writes it where JSON writes it out too: "\r" for a return, not its number. */
const inJson = (sign: string) => (/[\0-\x1f]/.test(sign) ? JSON.stringify(sign).slice(1, -1) : escaped(sign))
export const inQuotes = (text: string) => `"${withoutStrange(text, inJson, (part) => JSON.stringify(part).slice(1, -1))}"`

/** A text, a number, true, false or null on one line. */
export function onOneLine(value: unknown, inFlow: boolean): string {
  if (typeof value !== 'string') return value === undefined ? 'null' : String(value)
  return isPlain(value, inFlow) ? value : inQuotes(value)
}

/** Whether a text can stand as lines of its own below a "|". */
export const fitsInLines = (text: string) => text.includes('\n') && /[^\s]/.test(text) && !hasHidden(text)

const endOf = (text: string) => (text.endsWith('\n\n') || text === '\n' ? '+' : text.endsWith('\n') ? '' : '-')

/** The text below `|`, with every line as it is, `width` spaces further in than the `column` of its field. */
export function inLines(text: string, column: number, width = 2, rest = ''): string {
  const lines = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n')
  const first = lines.find((line) => line !== '')
  // A text that begins with a space needs to say where its lines begin.
  const says = first !== undefined && /^\s/.test(first) ? String(width) : ''
  return [`|${says}${endOf(text)}${rest}`, ...lines.map((line) => (line === '' ? '' : ' '.repeat(column + width) + line))].join('\n')
}

/**
 * The lines of a text below `>`, where a line break in the file is a space in the text. A paragraph that was there before keeps its lines.
 * Null when the text cannot stand there: a line that begins with a space would not be folded.
 */
export function inFoldedLines(text: string, before: string[], column: number, width = 2, rest = ''): string | null {
  const plain = text.replace(/\n+$/, '')
  if (/(?:^|\n)[ \t]|[ \t](?:\n|$)|^\n/.test(plain) || plain === '') return null
  const old = new Map<string, string[]>()
  let group: string[] = []
  for (const line of [...before, '']) {
    if (line.trim() !== '') group.push(line)
    else {
      if (group.length > 0) old.set(group.join(' '), group)
      group = []
    }
  }
  const lines = plain.split(/(\n+)/).flatMap((part) => (part.startsWith('\n') ? Array.from({ length: part.length }, () => '') : (old.get(part) ?? [part])))
  const more = text.length - plain.length
  return [`>${endOf(text)}${rest}`, ...lines.map((line) => (line === '' ? '' : ' '.repeat(column + width) + line)), ...Array.from({ length: Math.max(0, more - 1) }, () => '')].join('\n')
}
