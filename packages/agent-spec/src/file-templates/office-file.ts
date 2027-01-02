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

export const TYPES = '[Content_Types].xml'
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
  add(name: string, text: string, how: { /** Behind `application/vnd.openxmlformats-officedocument.` */ type: string; kind: string; of: string }): string {
    return this.addAll([{ name, text }], how)[0]!
  }
  /** Adds many parts of one kind at once: one after the other, each would read the lists of the file again. */
  addAll(parts: ReadonlyArray<{ name: string; text: string }>, { type, kind, of }: { type: string; kind: string; of: string }): string[] {
    for (const { name, text } of parts) this.write(name, text)
    this.write(TYPES, this.text(TYPES).replace('</Types>', () => `${parts.map(({ name }) => `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/>`).join('')}</Types>`))
    return this.relateAll(of, kind, parts.map(({ name }) => name))
  }
  /** Says that a part needs another one. The id of the relation. */
  relate(of: string, kind: string, target: string): string {
    return this.relateAll(of, kind, [target])[0]!
  }
  private relateAll(of: string, kind: string, targets: readonly string[]): string[] {
    const ids = new Set(this.relationsOf(of).map(({ id }) => id))
    let number = ids.size
    const made = targets.map((target) => {
      do number++
      while (ids.has(`rId${number}`))
      return { id: `rId${number}`, target }
    })
    const relations = made.map(({ id, target }) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="/${escapeXml(target)}"/>`)
    this.write(relationsName(of), this.relationsXml(of).replace('</Relationships>', () => `${relations.join('')}</Relationships>`))
    return made.map(({ id }) => id)
  }

  /** Says that a part has links to these addresses, all at once. */
  link(of: string, addresses: ReadonlyMap</** The id. */ string, string>): void {
    if (addresses.size === 0) return
    const links = [...addresses].map(([id, address]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(address)}" TargetMode="External"/>`)
    this.write(relationsName(of), this.relationsXml(of).replace('</Relationships>', () => `${links.join('')}</Relationships>`))
  }
  private relationsXml(of: string): string {
    const before = this.text(relationsName(of)) || `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${RELATIONS}"></Relationships>`
    return before.replace(/<Relationships([^>]*)\/>/, '<Relationships$1></Relationships>')
  }

  /** Takes away one part of this kind and all that names it, and what only that part needed. */
  drop(of: string, kind: string): void {
    const relation = this.relationsOf(of).find((one) => one.kind === kind && !one.isOutside)
    if (!relation) return
    this.takeRelation(of, relation.id)
    this.takePart(relation.target)
  }
  /** Takes away that one part needs another one, and the other one too when nothing else needs it. */
  unrelate(of: string, { id, target, isOutside }: Relation): void {
    this.takeRelation(of, id)
    if (!isOutside && !this.isNamed(target)) this.takePart(target)
  }
  private takeRelation(of: string, id: string): void {
    this.without(relationsName(of), (tag) => tag.includes(` Id="${id}"`))
  }
  private isNamed(name: string): boolean {
    return this.names.some((one) => one.endsWith('.rels') && this.relationsOf(partOfRelations(one)).some(({ target, isOutside }) => !isOutside && target === name))
  }
  private takePart(name: string): void {
    if (!this.parts.has(name)) return
    const own = this.relationsOf(name)
    this.parts.delete(name)
    this.parts.delete(relationsName(name))
    this.without(TYPES, (tag) => tag.includes(`"/${name}"`))
    for (const { target, isOutside } of own) if (!isOutside && !this.isNamed(target)) this.takePart(target)
  }
  private without(name: string, says: (tag: string) => boolean): void {
    this.write(name, this.text(name).replace(/<(Override|Relationship)\b[^>]*(?:\/>|>\s*<\/\1>)/g, (tag) => (says(tag) ? '' : tag)))
  }
}

const relationsName = (part: string): string => part.replace(/([^/]*)$/, '_rels/$1.rels')
/** The part whose relations stand here, or the empty name for those of the whole file. */
export const partOfRelations = (name: string): string => name.replace(/_rels\/([^/]*)\.rels$/, '$1')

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
    for (const { kind, target, isOutside } of file.relationsOf(partOfRelations(name))) {
      if (isOutside && kind !== 'hyperlink') problems.add('', `This file loads something from another place when somebody opens it: ${startOf(target, 200)}. Put the picture or the table into the file itself.`)
    }
  }
}

export const A_PLACE = /\{\{[^{}<>]{1,80}\}\}/
/** Places in parts of a file that nobody fills: the numbers of a chart, a drawing of SmartArt, a note at a cell. `isRead`: the parts that are filled. */
export function lookForLostPlaces(file: OfficeFile, isRead: (name: string) => boolean, problems: Problems): void {
  for (const name of file.names) {
    if (!/\.(?:xml|rels|vml)$/.test(name) || name === TYPES) continue
    const isLinks = name.endsWith('.rels')
    if (isRead(isLinks ? partOfRelations(name) : name)) continue
    const [place] = A_PLACE.exec(isLinks ? file.relationsOf(partOfRelations(name)).map(({ target }) => placesInAddress(target)).join(' ') : file.text(name)) ?? []
    if (place && isLinks) problems.add('', `${place} stands in the address of a link in a part of the file in which no place is filled: ${sayPart(name)}. Put the link into the text.`)
    else if (place) sayLost(place, name, problems)
  }
}
export const sayLost = (place: string, name: string, problems: Problems): void =>
  name === 'xl/workbook.xml' ? problems.add('', `${place} stands in the name of a sheet, or in a name that somebody has given to cells, where no place is filled. Give it a name that is always the same.`)
  : problems.add('', `${place} stands in a part of the file in which no place is filled: ${sayPart(name)}. ${/chart/i.test(name) ? 'Only the titles of a chart and of its axes can have places.' : 'Write it into the text.'}`)
const sayPart = (name: string): string =>
  /chart/i.test(name) ? 'the numbers of a chart or their names' : /diagram/i.test(name) ? 'a SmartArt drawing' : /comment/i.test(name) ? 'a note at a cell' : /docProps/i.test(name) ? 'the properties of the file' : /(?:Layout|Master)/i.test(name) ? 'the slide master'
    : `“${name.replace(/_rels\/|\.rels$/g, '').split('/').at(-1)}”`

/** In an address that somebody typed into a program of an office, the braces stand there as `%7b`. */
const IN_ADDRESS = /(?:\{|%7b){2}((?:(?!\{|%7b|\}|%7d).){1,120})(?:\}|%7d){2}/gi
export const placesInAddress = (address: string): string =>
  address.replace(IN_ADDRESS, (all, inside: string) => {
    try {
      return `{{${decodeURIComponent(inside)}}}`
    } catch {
      return all
    }
  })
