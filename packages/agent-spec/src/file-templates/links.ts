/**
 * The addresses of links. In a file of an office they stand apart from the words, under a number that the words name. In a list, each entry has a link of
 * its own, so a number with a place in its address becomes another one for each address that is written.
 */
import { schemeOf } from '../html/index.ts'
import { isMissing, type Level, lookUp, NotWritten, type Writing } from './data.ts'
import { type Room, writePieces } from './fill.ts'
import { type LineHow, readLine } from './line.ts'
import { blocksOf, plainLines } from './markdown.ts'
import { type OfficeFile, placesInAddress } from './office-file.ts'
import { type LinkedPiece, type Piece, type Problems, shortly } from './pieces.ts'
import { clean } from './xml-map.ts'

/** The links of one part of a file whose addresses have places, by their numbers. */
export type Links = ReadonlyMap<string, Array<Piece<null>>>

export function readLinks(file: OfficeFile, part: string, problems: Problems, { canBeEmpty }: Pick<LineHow<null>, 'canBeEmpty'> = {}): Links {
  return new Map(file.relationsOf(part).flatMap(({ id, kind, target, isOutside }) => {
    const address = isOutside && kind === 'hyperlink' ? placesInAddress(target) : ''
    return address.includes('{{') ? [[id, readLine(address, { where: `the address of a link: ${shortly(address)}`, at: null, keep: asOwn, canBeEmpty }, problems)] as const] : []
  }))
}

/** The same pieces, in which the numbers of these links wait for their addresses. */
export function withLinks<At>(pieces: Array<Piece<At>>, links: Links): Array<Piece<At>> {
  if (links.size === 0) return pieces
  return pieces.map((piece) => {
    if (typeof piece !== 'string') return piece.is === 'part' ? { ...piece, body: withLinks(piece.body, links) } : piece
    const named = [...new Set([...piece.matchAll(NUMBER)].flatMap(([, , , id]) => (links.has(id!) ? [id!] : [])))]
    return named.length === 0 ? piece : ({ is: 'linked', xml: piece, addresses: named.flatMap((id) => links.get(id)!) } satisfies LinkedPiece)
  })
}
const NUMBER = /<([\w:]+)([^<>]*?\s)r:id="([^"]*)"/g

/** What came from the data stands between these two signs until the address is put together. No address has them. */
const [FROM, TO] = ['\ue000', '\ue001']
const asOwn = (text: string): string => text.replace(/[\ue000\ue001]/g, '')
const asValue = (text: string): string => `${FROM}${asOwn(clean(text))}${TO}`

/** Writes the links of one part. */
export class LinkWriter {
  private readonly ids = new Map<string, string>()
  private readonly taken: ReadonlySet<string>
  private number = 0
  private readonly file: OfficeFile
  private readonly part: string
  private readonly links: Links
  private readonly writing: Writing
  private readonly room: Room

  constructor(file: OfficeFile, part: string, links: Links, writing: Writing, room: Room) {
    this.file = file
    this.part = part
    this.links = links
    this.writing = writing
    this.room = room
    this.taken = new Set(links.size === 0 ? [] : file.relationsOf(part).map(({ id }) => id))
  }

  /** The number under which this link stands with these data. Null: it leads nowhere, because there is no value for it. */
  idOf(id: string, levels: readonly Level[]): string | null {
    const pieces = this.links.get(id)
    if (!pieces) return id
    // in a sheet a value can be missing, and then its cell is empty
    if (pieces.some((piece) => typeof piece !== 'string' && piece.is === 'value' && piece.isCell && isMissing(lookUp(piece.way, levels).value))) return null
    const address = addressOf(writePieces(pieces, levels, this.writing, { value: asValue, free: (text) => asValue(plainLines(blocksOf(text, { isFree: true }))), ownNumber: () => 0, asInData: true }, this.room))
    if (address === '') return null
    let own = this.ids.get(address)
    if (own === undefined) {
      do own = `link${++this.number}`
      while (this.taken.has(own))
      this.ids.set(address, own)
      this.room.take(address.length + 200)
    }
    return own
  }
  /** Puts the numbers into a piece of XML. Words without an address stay there as words. */
  put(xml: string, levels: readonly Level[]): string {
    if (this.links.size === 0) return xml
    return xml.replace(NUMBER, (all, element: string, between: string, id: string) => {
      const own = this.idOf(id, levels)
      return own === id ? all : own !== null ? `<${element}${between}r:id="${own}"` : element === 'w:hyperlink' ? `<${element}${between.trimEnd()}` : `<${element}${between}r:id=""`
    })
  }
  save(): void {
    if (this.links.size === 0) return
    for (const one of this.file.relationsOf(this.part)) if (this.links.has(one.id)) this.file.unrelate(this.part, one)
    this.file.link(this.part, new Map([...this.ids].map(([address, id]) => [id, address])))
  }
}

/** As a person writes an address down: `www.nordwind.example/offers`. */
const A_HOST = /^(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}(?::\d+)?(?:[/?#]|$)/u
const A_MAIL_ADDRESS = /^[^\s@/:?#]+@(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}$/u
const LEADS = new Set(['https', 'http', 'mailto', 'tel'])
const isAddress = (value: string): boolean => LEADS.has(schemeOf(value) ?? '')
/** What Word writes before an address that somebody has typed without one: how it begins, or the folder in which the file lay. */
const [A_BEGINNING, A_FOLDER] = [/^(?:https?:\/\/|mailto:|tel:)$/i, /^(?:file:.*[/\\]|(?:\.{1,2}[/\\])+)$/i]

/** The address with the values in it, or nothing when it leads nowhere without them. Each can only be a part of it, and at its beginning a whole address of the web, of a mailbox or of a telephone. */
export function addressOf(written: string): string {
  const pieces = written.split(/(\ue000[^\ue001]*\ue001)/).filter((piece) => piece !== '')
  const valueOf = (piece: string | undefined) => (piece?.startsWith(FROM) ? piece.slice(1, -1).trim() : null)
  const [before = '', first] = [pieces[0], valueOf(pieces[1])]
  if (first !== null && ((A_BEGINNING.test(before) && isAddress(first)) || (A_FOLDER.test(before) && isAddress(withScheme(first))))) pieces.shift()
  const address = pieces.map((piece, index) => {
    const value = valueOf(piece)
    if (value === null) return piece
    if (/^tel:$/i.test(pieces[index - 1] ?? '')) return value.replace(/[^\d+*#]/g, '')
    if (index > 0) return encodeURIComponent(value).replace(/%(?:2F|40|3A|2C)/g, decodeURIComponent)
    if (value === '' && pieces.length === 1) return ''
    const whole = withScheme(value)
    if (!isAddress(whole)) throw new NotWritten(`The address of a link would be “${shortly(pieces.map((one) => valueOf(one) ?? one).join(''))}”. A link leads to an address that begins with https:, http:, mailto: or tel:.`)
    return whole.replace(/[^\x21-\x7e]|["<>\\^`{|}]/gu, (sign) => encodeURIComponent(sign))
  }).join('')
  return A_BEGINNING.test(address) || A_FOLDER.test(address) ? '' : address
}
const withScheme = (value: string): string => (A_MAIL_ADDRESS.test(value) ? `mailto:${value}` : A_HOST.test(value) ? `https://${value}` : value)
