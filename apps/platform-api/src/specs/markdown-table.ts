/** Tables of Markdown that hold people's words, in the files a download makes (SCP-4, SGN-11). */

/**
 * A person's, a document's or a release's words inside a line or a table of Markdown, still easy to read as text. With
 * backslashes and no character reference: our own reader of Markdown, which makes the published pages and the PDFs, takes
 * `&lt;` for four letters.
 */
export const words = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]|~#<]|&(?=#?\w+;)/g, (ch) => `\\${ch}`)

/**
 * `words` for text that a page, a PDF or a Word file is made from as well: the editor's Markdown takes an entity such as
 * `&amp;` for the text it is, and a backslash, which every reader of CommonMark knows, for what it hides.
 */
export const plainWords = (text: string): string => words(text).replaceAll('&lt;', '\\<').replaceAll('&amp;', '\\&')

/** The path of a file, as code. */
export const file = (path: string): string => (/[`|]/.test(path) ? words(path) : `\`${path}\``)

export const table = (head: readonly string[], rows: readonly (readonly string[])[]): string => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')
