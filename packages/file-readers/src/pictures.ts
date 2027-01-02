/**
 * The pictures that stand in a file (DRD-8). Their words are not in its text, so each one is said to be there:
 * `[Picture 2: not read]` stands where the picture does, and the note `pictures` names its place (`picture 2 on
 * slide 5`). A converter puts a mark (`Pictures.mark`) into the text, and `placePictures` numbers the marks at the end.
 *
 * - A picture shown with a side under `MIN_SIDE` pixels is an icon or a line and is left out. So is a second copy of
 *   the same picture, such as a logo on each slide.
 * - A picture is known by the hash of its bytes (`key`), so that what a person confirmed about it still holds after the
 *   file was converted again.
 */
import { createHash } from 'node:crypto'
import { imageInfo } from './image-info.ts'
import { PICTURE_END, PICTURE_START } from './marks.ts'
import { type Holds, READING_PLACES_MAX, type ReadingNote } from './notes.ts'

/** Pixels a side, at 96 an inch, that a picture is shown with at least. */
export const MIN_SIDE = 100
/** Pictures of one file that are marked in its text; more are only counted. */
export const PICTURES_MAX = 200
/** A larger picture is not unpacked: its key is its name in the file. */
const PICTURE_MAX_BYTES = 64 * 1024 * 1024
export const EMU_PER_PIXEL = 9525

export interface FilePicture {
  key: string
  /** Its number in the file, from 1. */
  number: number
  /** `on slide 5`; '' when the file has no place to name. */
  place: string
  /** Where `[Picture 2: not read]` starts in the text, in UTF-16 units. */
  at: number
  /** Whether a model and a browser can show it (PNG, JPEG, GIF, WebP). */
  viewable: boolean
}

/** What a converter answers. */
export interface Converted {
  markdown: string
  notes: ReadingNote[]
  pictures: FilePicture[]
  holds?: Holds
  /** Of the hidden sheets, those that hide nothing (`ReadPart.seenAnyway`). */
  seenAnyway?: string[]
  /** The text with what `markdown` leaves out (the addresses in an email), for the personal data finder only: it is neither stored nor shown. */
  whole?: string
}

export const pictureKey = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex').slice(0, 32)
/** What a key looks like. */
export const PICTURE_KEY = /^[0-9a-f]{32}$/
/** DPH-8: a whole page of a PDF, asked for in place of a picture that stands in it. */
export const PAGE_KEY = /^page-([1-9]\d{0,4})$/
export const pageKey = (page: number): string => `page-${page}`
export const pictureWords = (number: number): string => `[Picture ${number}: not read]`
/** What stands for a picture that nobody described, in a text of `placePictures`. */
export const UNREAD_PICTURES = /\[Picture \d+: not read\]/g
/** What stands for a picture in a file's text, described (`describedWords`, pictures/text.ts) or not. */
export const PICTURE_WORDS = /\[Picture \d+(?:: not read|, described by [^\]]*)\]/g

/** The note about pictures that were not read: how many, and where the first ones are. */
export function pictureNote(count: number, pictures: ReadonlyArray<Pick<FilePicture, 'number' | 'place'>>): ReadingNote {
  const places = pictures.slice(0, READING_PLACES_MAX).map(({ number, place }) => `picture ${number}${place ? ` ${place}` : ''}`)
  return { code: 'pictures', count, places }
}

interface Found {
  key: string
  place: string | null
  viewable: boolean
}

export class Pictures {
  readonly #found: Found[] = []
  readonly #keys = new Map<string, Found>()

  /**
   * The mark for a picture, or '' for one that is too small, unless its reader knows that and says no size. `place` is null when the heading over it says where it is.
   * One without bytes is known by its name.
   */
  mark(picture: { name: string; bytes: () => Uint8Array | null; viewable?: boolean; width: number | null; height: number | null; place: string | null }): string {
    if ((picture.width ?? MIN_SIDE) < MIN_SIDE || (picture.height ?? MIN_SIDE) < MIN_SIDE) return ''
    let known = this.#keys.get(picture.name)
    if (!known) {
      const bytes = picture.bytes()
      known = { key: pictureKey(bytes ?? new TextEncoder().encode(picture.name)), place: null, viewable: picture.viewable ?? (bytes !== null && imageInfo(bytes) !== null) }
      this.#keys.set(picture.name, known)
    }
    return `${PICTURE_START}${this.#found.push({ ...known, place: picture.place }) - 1}${PICTURE_END}`
  }

  /** The text with each mark in words, and what is known of each picture. */
  place(markdown: string): { markdown: string; pictures: FilePicture[]; notes: ReadingNote[] } {
    const pictures: FilePicture[] = []
    const seen = new Set<string>()
    let [text, from, heading] = ['', 0, '']
    for (const mark of markdown.matchAll(MARKS)) {
      const found = this.#found[Number(mark[1])]
      const before = markdown.slice(from, mark.index)
      heading = [...before.matchAll(/^#{1,6} (.+)$/gm)].at(-1)?.[1] ?? heading
      text += before
      from = mark.index + mark[0].length
      const isNew = found !== undefined && !seen.has(found.key)
      if (isNew) seen.add(found.key)
      if (!isNew || seen.size > PICTURES_MAX) {
        from = withoutPicture(text, markdown, from)
        continue
      }
      const place = found.place ?? (heading ? `under "${heading.replace(/[*_\\~]/g, '').slice(0, 100).replace(/[\ud800-\udbff]$/, '')}"` : '')
      pictures.push({ key: found.key, number: seen.size, place, at: text.length, viewable: found.viewable })
      text += pictureWords(seen.size)
    }
    const rest = markdown.slice(from)
    return { markdown: rest === '' ? text.trimEnd() : text + rest, pictures, notes: seen.size > 0 ? [pictureNote(seen.size, pictures)] : [] }
  }
}

/** Where the text goes on after a picture that is left out, whose words or mark end at `from`: a paragraph that held nothing else goes with it. */
export const withoutPicture = (before: string, markdown: string, from: number): number =>
  before === '' || before.endsWith('\n\n') ? from + /^\n*/.exec(markdown.slice(from, from + 2))![0].length : from

export const MARKS = new RegExp(`${PICTURE_START}(\\d+)${PICTURE_END}`, 'g')
/** A text without the marks of its pictures. */
export const withoutPictures = (text: string): string => text.replace(MARKS, '')

/** A part of a package that is not larger than a picture may be. */
export const pictureBytes = (read: (max: number) => Uint8Array | null) => (): Uint8Array | null => {
  try {
    return read(PICTURE_MAX_BYTES)
  } catch {
    // a picture that cannot be unpacked is one that nobody can look at
    return null
  }
}
