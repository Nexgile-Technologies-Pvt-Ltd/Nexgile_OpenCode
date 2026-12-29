/**
 * The line breaks of a text that an agent writes. Some models write a line break in the arguments of a tool as the two
 * signs `\n`, above all where the text has to begin with one, and a document would show them: "\nIF the email fails …"
 * (#1112). Such a pair becomes the line break it stands for where it can be nothing else: before a capital letter, a
 * mark that begins a block, or another line break. `C:\new` and what stands in code are left alone.
 */

/** The arguments that hold a text of a document or a comment. The words of a quote stay as they were written. */
const TEXTS: ReadonlySet<string> = new Set(['text', 'markdown', 'body', 'description'])

/** Code: a fenced block, or a span on one line. */
const CODE = /(^|\n)[ \t]*(`{3,}|~{3,})[\s\S]*?(?:\n[ \t]*\2|$)|(`{1,20})(?!`)(?:(?!\3)[^\n])+\3/g
const WRITTEN = /(?<!\\)(?:\\r)?\\n(?=(?:\\r)?\\n|\p{Lu}|#{1,6} |[-*+] |\d{1,3}[.)] |\||>|\*\*|_\p{Lu}|```)/gu

export function realLineBreaks(text: string): string {
  if (!text.includes('\\n')) return text
  let out = ''
  let at = 0
  for (const code of text.matchAll(CODE)) {
    out += text.slice(at, code.index).replace(WRITTEN, '\n') + code[0]
    at = code.index + code[0].length
  }
  out += text.slice(at).replace(WRITTEN, '\n')
  // the last one stands before nothing: it is one of them when there were others
  return out === text ? text : out.replace(/(?<!\\n)(?:(?:\\r)?\\n)+$/, '\n')
}

/** The arguments of a writing tool with their real line breaks. */
export function withRealLineBreaks(value: unknown, isText = false): unknown {
  if (typeof value === 'string') return isText ? realLineBreaks(value) : value
  if (Array.isArray(value)) return value.map((one) => withRealLineBreaks(one))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withRealLineBreaks(one, TEXTS.has(name))]))
}
