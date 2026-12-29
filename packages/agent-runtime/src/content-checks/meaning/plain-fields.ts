/**
 * The small model knows `name: Koch` from letters and forms. In `{ "name": "Koch" }`, `name: 'Koch'` and `<row name="Koch"/>` the signs between the words
 * are strange to it, and it takes the name of a person for the word for a cook. So it reads the fields of a program as lines.
 */

/** `"created_by": "pklein"`, `\"name\": \"Koch\"` in a text that stands in another one, `:name => "Koch"` */
const QUOTED = /(\\{0,4}["'])([\p{L}_][\p{L}\p{N}_ .-]{0,40})\1(\s{0,3}(?::|=>)\s{0,3})(\\{0,4}["'])(?!\s{0,3}[[{])((?:(?!\4)[^\n]){1,200})\4(\s{0,3},)?/gu
/** `name: 'Koch'` behind a bracket or a comma */
const OF_PROGRAM = /(?<=[{,(][ \t]{0,8}|[{,(]\r?\n[ \t]{0,40}):?([\p{L}_][\p{L}\p{N}_]{0,40})(\s{0,2}(?::|=>)\s{0,2})(["'])((?:(?!\3)[^\\\n]){1,200})\3(\s{0,3},)?/gu
/** `<row created_by="pklein">`, and not `<input name="dob">`, where the name is one of a field */
const ATTRIBUTE = /(?<=[\s,;(])(?<!<(?:input|select|textarea|button|form|meta|param|iframe)\s[^<>]{0,300})([\p{L}][\p{L}\p{N}_:.-]{1,40})=(["'])((?:(?!\2)[^<>\n]){1,200})\2/gu

const blank = (signs: string | undefined): string => ' '.repeat(signs?.length ?? 0)
/** `: ` with as many characters as were there. */
const colon = (signs: string): string => ':'.padEnd(signs.length)
const inWords = (field: string): string => field.replaceAll('_', ' ')
/** The end of the line in the place of the last quote. */
const end = (quote: string, comma: string | undefined): string => `\n${blank(quote.slice(1))}${blank(comma)}`

/** The same text with as many characters, so that each word stands where it stood. */
export function withPlainFields(text: string): string {
  const [hasQuoted, hasAttribute] = [/["']\s{0,3}(?::|=>)|[\p{L}\p{N}_]\s{0,2}(?::|=>)\s{0,2}["']/u.test(text), /=["']/.test(text)]
  if (!hasQuoted && !hasAttribute) return text
  let plain = text
  if (hasQuoted) {
    plain = plain
      .replace(QUOTED, (_, quote: string, field: string, between: string, open: string, value: string, comma?: string) => blank(quote) + inWords(field) + blank(quote) + colon(between) + blank(open) + value + end(open, comma))
      .replace(OF_PROGRAM, (all: string, field: string, between: string, quote: string, value: string, comma?: string) => (all[0] === ':' ? ' ' : '') + inWords(field) + colon(between) + blank(quote) + value + end(quote, comma))
  }
  return hasAttribute ? plain.replace(ATTRIBUTE, (_, field: string, quote: string, value: string) => `${inWords(field)}:${blank(quote)}${value}${end(quote, undefined)}`) : plain
}
