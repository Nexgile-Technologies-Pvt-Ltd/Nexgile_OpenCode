/**
 * The words that a file has beside its text: the title and the other properties, which a window and a list of files show, and what stands behind the
 * fields of a cover page. Word shows a field as it stands behind it, so a place has to be filled there too.
 */
import type { Level, Writing } from './data.ts'
import { type Room, writePieces } from './fill.ts'
import { readLine } from './line.ts'
import { blocksOf, plainLines } from './markdown.ts'
import { A_PLACE, type OfficeFile } from './office-file.ts'
import { type Piece, Problems, shortly } from './pieces.ts'
import { escapeXml, type MappedElement, mapXml, readText } from './xml-map.ts'

export interface FileWords {
  name: string
  pieces: Array<Piece<null>>
}

const PROPERTIES = new Set(['core-properties', 'extended-properties', 'custom-properties'])
/** As Word, Excel and PowerPoint call them under “File, Info”. */
const SAID: Readonly<Record<string, string>> = {
  title: 'the title', subject: 'the subject', creator: 'the author', keywords: 'the tags', description: 'the comments', category: 'the category', Company: 'the company', Manager: 'the manager',
}

export function readFileWords(file: OfficeFile, problems: Problems): FileWords[] {
  const properties = file.relationsOf('').flatMap(({ kind, target }) => (PROPERTIES.has(kind) ? [target] : []))
  const behind = file.names.filter((name) => /^customXml\/[^/]*\.xml$/.test(name))
  return [...properties, ...behind].flatMap((name) => {
    const xml = file.text(name)
    const root = (properties.includes(name) ? /\{\{/ : A_PLACE).test(xml) ? mapXml(xml) : null
    return root ? [{ name, pieces: piecesOf(xml, root, properties.includes(name), problems) }] : []
  })
}

function piecesOf(xml: string, root: MappedElement, isProperty: boolean, problems: Problems): Array<Piece<null>> {
  const pieces: Array<Piece<null>> = []
  let at = 0
  const line = (from: number, to: number, element: MappedElement) => {
    const { text } = readText(xml, from, to)
    if (!text.includes('{{')) return
    const said = isProperty ? `${SAID[element.name.replace(/^.*:/, '')] ?? 'a value'} in the properties of the file` : 'what stands behind a field of the file'
    // Word takes the beginning of the first line for the title, and cuts it in the middle of a place: then there is none
    const wrong = new Problems()
    const read = readLine(text, { where: `${said}: ${shortly(text)}`, at: null, keep: escapeXml, canBeEmpty: true }, isProperty ? wrong : problems)
    pieces.push(xml.slice(at, from), ...(wrong.all.length > 0 ? [] : read))
    at = to
  }
  const look = (element: MappedElement): void => {
    for (const { 1: value, 2: other, index, 0: all } of xml.slice(element.from, element.inside).matchAll(/=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const from = element.from + index + all.length - 1 - (value ?? other)!.length
      line(from, from + (value ?? other)!.length, element)
    }
    if (element.children.length === 0 && element.outside > element.inside) line(element.inside, element.outside, element)
    for (const child of element.children) look(child)
  }
  look(root)
  pieces.push(xml.slice(at))
  return pieces
}

/** A property has one line, and a value that is not there leaves it empty. */
export function fillFileWords(file: OfficeFile, words: readonly FileWords[], levels: readonly Level[], writing: Writing, room: Room): void {
  const value = (text: string) => escapeXml(text.replace(/\s+/g, ' '))
  for (const { name, pieces } of words) file.write(name, writePieces(pieces, levels, writing, { value, free: (text) => value(plainLines(blocksOf(text, { isFree: true })).split('\n', 1)[0]!), ownNumber: () => 0 }, room))
}
