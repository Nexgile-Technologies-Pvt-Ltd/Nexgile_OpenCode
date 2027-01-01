/** A file of Word, Excel or PowerPoint: a zip with texts of XML that name each other. */
import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from 'fflate'
import { startOf } from '../cut/index.ts'
import type { Problems } from './pieces.ts'
import { attributeIn, elementsNamed, escapeXml, mapXml } from './xml-map.ts'

/** What a template may hold when it is unpacked. A picture is packed already, so a file that is much larger than this was made to do harm. */
export const MOST_UNPACKED_BYTES = 100_000_000
const MOST_PARTS = 5_000

/** A date that every program can read, and that says nothing: the same data give the same file, whenever it is written. `Zip` keeps no time zone. */
const NO_TIME = new Date(1980, 0, 1)

const TYPES = '[Content_Types].xml'
const RELATIONS = 'http://schemas.openxmlformats.org/package/2006/relationships'
/** Without the part that says "transitional" or "strict". */
const kindOf = (type: string): string => type.slice(type.lastIndexOf('/') + 1)

export interface Relation {
  id: string
  /** `styles`, `numbering`, `image`. */
  kind: string
  /** The name of the part, or an address outside. */
  target: string
  isOutside: boolean
}

export class OfficeFile {
  private readonly parts: Map<string, Uint8Array | string>
  private constructor(parts: Map<string, Uint8Array | string>) {
    this.parts = parts
  }

  /** Null: this is no such file, or one that would fill the memory. */
  static open(bytes: Uint8Array): OfficeFile | null {
    let [size, count] = [0, 0]
    try {
      const parts = unzipSync(bytes, {
        filter: ({ name, originalSize }) => {
          size += originalSize
          if (size > MOST_UNPACKED_BYTES || ++count > MOST_PARTS) throw new RangeError('too large')
          return !name.endsWith('/')
        },
      })
      const names = Object.keys(parts)
      // the size that a zip says of its parts can be a lie
      if (names.reduce((sum, name) => sum + parts[name]!.length, 0) > MOST_UNPACKED_BYTES) return null
      return parts[TYPES] ? new OfficeFile(new Map(names.map((name) => [name, parts[name]!]))) : null
    } catch {
      return null
    }
  }

  /** From texts that the program has itself. */
  static of(parts: Readonly<Record<string, string>>): OfficeFile {
    return new OfficeFile(new Map(Object.entries(parts)))
  }

  /** Another one with the same parts, so that a template can be filled again. */
  copy(): OfficeFile {
    return new OfficeFile(new Map(this.parts))
  }

  get names(): string[] {
    return [...this.parts.keys()]
  }
  has(name: string): boolean {
    return this.parts.has(name)
  }
  text(name: string): string {
    const part = this.parts.get(name)
    if (part === undefined) return ''
    if (typeof part === 'string') return part
    const isWide = (part[0] === 0xff && part[1] === 0xfe) || (part[0] === 0xfe && part[1] === 0xff)
    const text = isWide ? new TextDecoder(part[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(part).replace(/encoding=(["'])utf-16\1/i, 'encoding="UTF-8"') : strFromU8(part).replace(/^\uFEFF/, '')
    this.parts.set(name, text)
    return text
  }
  write(name: string, text: string): void {
    this.parts.set(name, text)
  }

  bytes(): Uint8Array {
    const files: Zippable = {}
    for (const [name, part] of this.parts) files[name] = typeof part === 'string' ? strToU8(part) : part
    return zipSync(files, { mtime: NO_TIME, level: 6 })
  }

  /** The names of the parts of these kinds, such as `wordprocessingml.header+xml`. */
  partsOf(...kinds: string[]): string[] {
    const root = mapXml(this.text(TYPES))
    if (!root) return []
    return root.children.filter(({ name }) => name === 'Override').flatMap((one) => {
      const [name, type] = [attributeIn(this.text(TYPES), one, 'PartName')?.replace(/^\//, ''), attributeIn(this.text(TYPES), one, 'ContentType')]
      return name && type && kinds.some((kind) => type.endsWith(kind)) && this.has(name) ? [name] : []
    })
  }

  relationsOf(part: string): Relation[] {
    const name = relationsName(part)
    const xml = this.text(name)
    const root = xml === '' ? null : mapXml(xml)
    if (!root) return []
    return elementsNamed(root, 'Relationship').map((one) => {
      const [target, isOutside] = [attributeIn(xml, one, 'Target') ?? '', attributeIn(xml, one, 'TargetMode') === 'External']
      return { id: attributeIn(xml, one, 'Id') ?? '', kind: kindOf(attributeIn(xml, one, 'Type') ?? ''), target: isOutside ? target : nameFrom(part, target), isOutside }
    })
  }

  /** Adds a part, its kind and who needs it. The id of the relation. */
  add(name: string, text: string, { type, kind, of }: { /** Behind `application/vnd.openxmlformats-officedocument.` */ type: string; kind: string; of: string }): string {
    this.write(name, text)
    this.write(TYPES, this.text(TYPES).replace('</Types>', () => `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/></Types>`))
    return this.relate(of, kind, name)
  }
  /** Says that a part needs another one. The id of the relation. */
  relate(of: string, kind: string, target: string): string {
    const relations = relationsName(of)
    const ids = new Set(this.relationsOf(of).map(({ id }) => id))
    let number = ids.size + 1
    while (ids.has(`rId${number}`)) number++
    const relation = `<Relationship Id="rId${number}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="/${escapeXml(target)}"/>`
    const before = this.text(relations) || `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${RELATIONS}"></Relationships>`
    this.write(relations, before.replace(/<Relationships([^>]*)\/>/, '<Relationships$1></Relationships>').replace('</Relationships>', () => `${relation}</Relationships>`))
    return `rId${number}`
  }

  /** Takes away a part of this kind and all that names it. */
  drop(of: string, kind: string): void {
    const relation = this.relationsOf(of).find((one) => one.kind === kind && !one.isOutside)
    if (!relation) return
    this.parts.delete(relation.target)
    this.parts.delete(relationsName(relation.target))
    const without = (name: string, says: (tag: string) => boolean) => this.write(name, this.text(name).replace(/<(?:Override|Relationship)\b[^>]*\/>/g, (tag) => (says(tag) ? '' : tag)))
    without(TYPES, (tag) => tag.includes(`"/${relation.target}"`))
    without(relationsName(of), (tag) => tag.includes(` Id="${relation.id}"`))
  }
}

const relationsName = (part: string): string => part.replace(/([^/]*)$/, '_rels/$1.rels')

/** `../media/image1.png` as `ppt/slides/slide1.xml` means it. */
function nameFrom(part: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const way = part.split('/').slice(0, -1)
  for (const step of target.split('/')) {
    if (step === '..') way.pop()
    else if (step !== '.') way.push(step)
  }
  return way.join('/')
}

/** What a file must not bring with it, because whoever opens a letter of the company would run or load it. */
export function lookForDangers(file: OfficeFile, problems: Problems): void {
  if (file.names.some((name) => /vbaProject|(?:^|\/)activeX\//i.test(name)) || /macroEnabled/i.test(file.text(TYPES))) {
    problems.add('', 'This file holds a program (a macro). Save it without one: as a Word document (.docx), an Excel workbook (.xlsx) or a PowerPoint presentation (.pptx).')
  }
  for (const name of file.names.filter((one) => one.endsWith('.rels'))) {
    const part = name.replace(/_rels\/([^/]*)\.rels$/, '$1')
    for (const { kind, target, isOutside } of file.relationsOf(part)) {
      if (isOutside && kind !== 'hyperlink') problems.add('', `This file loads something from another place when somebody opens it: ${startOf(target, 200)}. Put the picture or the table into the file itself.`)
    }
  }
}

/** Places in parts of a file that nobody fills: a chart, a drawing of SmartArt, a note. `isRead`: the parts that are filled. */
export function lookForLostPlaces(file: OfficeFile, isRead: (name: string) => boolean, problems: Problems): void {
  for (const name of file.names) {
    if (!name.endsWith('.xml') || name === TYPES || isRead(name)) continue
    const [place] = /\{\{[^{}<>]{1,80}\}\}/.exec(file.text(name)) ?? []
    if (place) problems.add('', `${place} stands in a part of the file in which no place is filled: ${sayPart(name)}. Write it into the text.`)
  }
}
const sayPart = (name: string): string =>
  /chart/i.test(name) ? 'a chart' : /diagram/i.test(name) ? 'a SmartArt drawing' : /comment/i.test(name) ? 'a comment' : /docProps/i.test(name) ? 'the properties of the file' : /(?:Layout|Master)/i.test(name) ? 'the slide master' : `“${name}”`
