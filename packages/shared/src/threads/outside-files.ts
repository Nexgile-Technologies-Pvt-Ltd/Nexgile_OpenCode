/**
 * The files that came along with words from outside (a visitor's comment on a preview, a channel, an issue). The model finds them by their paths, in one
 * line below the words; whoever reads the chat sees the pictures, and the names of the rest.
 */

const LINE = /(?:^|\n\n)\[Attached: ([^\n]+)\]$/
/** Before its name a kept file has the moment when it came, and a few signs that make it its own. */
const KEPT_AS = /^\d{4}-\d\d-\d\dT[\d-]+Z-[0-9a-f]{6}-/
const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i

/** The words with the files that came along, as the paths they lie at now. What somebody types is no such line, whatever it looks like. */
export const withOutsideFiles = (text: string, files: readonly string[]): string =>
  [text.trim().replaceAll('[Attached:', '[Attached :'), files.length > 0 ? `[Attached: ${files.join(', ')}]` : ''].filter(Boolean).join('\n\n')

export interface OutsideFile {
  path: string
  name: string
  isPicture: boolean
}

/** Words and files apart again. Only for a message that came from outside: of any other the line is somebody's own words. */
export function outsideFilesOf(text: string): { text: string; files: OutsideFile[] } {
  const line = LINE.exec(text)
  if (!line) return { text, files: [] }
  const files = line[1]!.split(/, (?=\/|[A-Za-z]:[\\/])/).map((path) => {
    const name = (path.split(/[\\/]/).at(-1) ?? path).replace(KEPT_AS, '')
    return { path, name, isPicture: PICTURE.test(name) }
  })
  return { text: text.slice(0, line.index), files }
}

const address = (path: string): string => encodeURI(path.replaceAll('\\', '/')).replace(/[?#()]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)

/** The same message as Markdown that a person reads: each picture as a picture, each other file as a link with its name. */
export function outsideFilesShown(text: string): string {
  const { text: words, files } = outsideFilesOf(text)
  if (files.length === 0) return text
  return [words, ...files.map(({ path, name, isPicture }) => `${isPicture ? '!' : ''}[${name.replace(/[\\[\]*_`<>]/g, '\\$&')}](${address(path)})`)].filter(Boolean).join('\n\n')
}
