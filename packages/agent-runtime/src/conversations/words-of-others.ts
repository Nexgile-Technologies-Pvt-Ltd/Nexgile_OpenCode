/**
 * Words of people and of agents in a Markdown file that somebody takes along. The file has to say what the page said, in every program that opens it:
 * a picture in an answer would be loaded from its address and tell that server what stands in it, `<name>` would be a tag and vanish, a link would
 * hide where it leads, and three backticks without an end would take the rest of the conversation with them. So each text is a quotation, which
 * nothing in it can leave, and what a program would do something with stands there as it was written.
 */

const SIGNS = /\\|`+|<(?=[a-z/!?])|&(?=#?\w{1,32};)|\](?=[(:])/gi
/** An address that stands there bare takes everything up to the next blank or `<`, also a `\` that we would write. */
const ADDRESS_OR_END = /https?:\/\/|www\.|[\s<]/gi
/** Whoever typed a backslash before one of these meant a backslash. */
const PUNCTUATION = /[!-/:-@[-`{-~]/

/**
 * One line with each sign in front of which a program would do something more than show it as `\` and the sign. `[1]: https://…` is one of them: it is
 * not shown, and makes a link of each `[1]`. Code stays as it is while we are sure that others see the same code there: behind three backticks that
 * nothing ends, or in a cell of a table, they do not. `isSure`: the same for the next line of the paragraph.
 */
function plainly(line: string, isTyped: boolean, isSure: boolean): { text: string; isSure: boolean } {
  const runs = [...line.matchAll(/`+/g)].map(({ index, 0: { length } }) => ({ index, length }))
  const ends = new Map<number, number>()
  const last = new Map<number, number>()
  for (const { index, length } of runs.toReversed()) {
    const end = last.get(length)
    if (end !== undefined) ends.set(index, end)
    last.set(length, index)
  }
  let [text, done, looked, isAddress] = ['', 0, 0, false]
  const isInAddress = (): boolean => {
    for (const [found] of text.slice(Math.max(0, looked - 8)).matchAll(ADDRESS_OR_END)) isAddress = found.length > 1
    looked = text.length
    return isAddress
  }
  SIGNS.lastIndex = 0
  for (let found = SIGNS.exec(line); found; found = SIGNS.exec(line)) {
    const [sign] = found
    let next = found.index + sign.length
    text += line.slice(done, found.index)
    if (sign.startsWith('`')) {
      if (isSure && (text.endsWith('~') || isInAddress())) isSure = false
      const end = isSure ? ends.get(found.index) : undefined
      const code = end === undefined ? null : line.slice(next, end)
      if (code === null || /\||\]:/.test(code)) isSure = false
      else next = end! + sign.length
      text += line.slice(found.index, next)
    } else if (sign === '\\') {
      const after = line[next] ?? ''
      if (isTyped) text += PUNCTUATION.test(after) ? '\\\\' : sign
      else {
        if (after === '`') isSure = false
        next += after.length
        text += after === '<' && isInAddress() ? '&lt;' : sign + after
      }
    } else if (sign === ']') text += `]\\${line[next++]}`
    else text += sign === '<' && isInAddress() ? '&lt;' : `\\${sign}`
    SIGNS.lastIndex = done = next
  }
  return { text: text + line.slice(done), isSure }
}

/** The beginning of code. We go by one at the beginning of a line: whether another one is still open depends on the list around it, and on the program. */
const FENCE = /^(`{3,}|~{3,})[ \t]*[\w+#.-]*[ \t]*$/
const SOME_FENCE = /^(?:[ \t>*+-]|\d+[.)])*(?:`{3}|~{3})/

/** A heading, a line across, or a line that makes a heading of the one above. */
const TYPED_BLOCK = /^( {0,3})(?=#{1,6}(?:\s|$)|=+\s*$|([-_*])(?:[ \t]*\2)*[ \t]*$)/

export interface Quoted {
  /** Somebody typed it into a field: a `#` in it was no heading for them. */
  isTyped?: boolean
}

/** A name or a title in a line of ours. Where it begins the line it begins no list, and a `#` at its end stays there. */
export const inLine = (text: string): string =>
  plainly(text.replace(/\s+/g, ' ').trim(), true, true).text.replace(/^(\d{1,9})(?=[.)] )/, '$1\\').replace(/^(?=(?:#{1,6}|[>+*-]) )|(?<= )(?=#+$)/g, '\\')

/** The same as the words of a link. */
export const inLink = (text: string): string => text.replace(/\s+/g, ' ').trim().replaceAll(/[[\]\\<&`*_]/g, '\\$&')

export function quoted(text: string, { isTyped = false }: Quoted = {}): string {
  const lines = text.split(/\r\n|\r|\n/)
  let fence: string | null = null
  let isSure = true
  let isFenceSure = true
  return lines
    .map((line, index) => {
      if (fence !== null) {
        const end = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
        if (end !== undefined && end[0] === fence[0] && end.length >= fence.length) fence = null
        return `> ${line}`
      }
      if (SOME_FENCE.test(line)) {
        const mark = isFenceSure ? FENCE.exec(line)?.[1] : undefined
        if (mark !== undefined) {
          fence = mark
          return `> ${line}`
        }
        isFenceSure = isSure = false
      } else if (isFenceSure && /^[ \t]*$/.test(line)) isSure = true
      const said = plainly(line, isTyped, isSure)
      isSure = said.isSure
      const shown = (isTyped ? said.text.replace(TYPED_BLOCK, '$1\\') : said.text).replace(/[ \t]+$/, '')
      if (shown === '') return '>'
      // two blanks at its end keep a line apart from the next one, as on the page. A backslash there does the same
      const isApart = /^[ \t]*$/.test(lines[index + 1] ?? '') || (!isTyped && /(?:^|[^\\])(?:\\\\)*\\$/.test(shown))
      return `> ${shown}${isApart ? '' : '  '}`
    })
    .join('\n')
}
