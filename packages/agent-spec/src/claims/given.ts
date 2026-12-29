/**
 * What an agent has read, as a person writes it down to try an answer (SAF-5): any text, and lines that name what stands below them, such as
 * `=== Refund rules, page 3 ===`. A page of the file that somebody chooses begins with such a line, too.
 */
import type { ReadSource } from './hold.ts'
import type { ReadText } from './passages.ts'

const TITLE = /^[ \t]*={3,}(?!=)[ \t]*(?![ \t])(.*?(?!===|[ \t])\S)[ \t]*={3,}[ \t]*$/u
const HEAD = /^[ \t]{0,3}#{1,6}[ \t]+(\S|\S.*?(?!##|[ \t]).)[ \t]*(?:#+[ \t]*)?$/u

/** Two of the same name are one line in a file, and `=` at its border would end it. */
export const titleLine = (title: string): string => `=== ${title.replace(/\s+/gu, ' ').replace(/^[= ]+|(?<![= ])[= ]+$/gu, '') || '?'} ===`

/** `title`: empty for what stands above the first line with a name. A heading is the place of what stands below it. */
export function givenSources(text: string): ReadSource[] {
  const sources: Array<{ title: string; parts: ReadText[]; isData: true }> = []
  let lines: string[] = []
  let [title, place] = ['', '']
  const end = (): void => {
    const said = lines.join('\n')
    lines = []
    if (said.trim() === '') return
    const last = sources.at(-1)
    const source = last && last.title === title ? last : sources[sources.push({ title, parts: [], isData: true }) - 1]!
    source.parts.push({ place, text: said })
  }
  for (const line of text.split(/\r?\n/u)) {
    const name = TITLE.exec(line)?.[1]
    const head = name === undefined ? HEAD.exec(line)?.[1] : undefined
    if (name === undefined && head === undefined) {
      lines.push(line)
      continue
    }
    end()
    if (name !== undefined) [title, place] = [name, '']
    // a heading says something, too, so it stays in the text
    else [place, lines] = [head!, [line]]
  }
  end()
  return sources
}
