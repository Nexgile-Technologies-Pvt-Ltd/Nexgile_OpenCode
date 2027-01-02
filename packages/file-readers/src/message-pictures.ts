/**
 * The pictures that somebody has put into the text of an email: a screenshot between two sentences. The page names each by a number (`<img src="cid:…">`),
 * and its bytes lie beside the page. Each is marked where it stands (`pictures.ts`), or is named there when it is one of the attached files. The logos of a
 * signature are left out (`isSmallPicture`).
 */
import { isSmallPicture, type PictureSize } from '@nexgile/agent-spec/page-looks'
import { convertHtml, type PageImage } from './html.ts'
import { imageInfo } from './image-info.ts'
import { withoutMarks } from './marks.ts'
import { isPicture, type Message, type MessagePart, type PictureAt, picturesByNumber } from './message-parts.ts'
import { MARKS, pictureKey, Pictures, withoutPictures } from './pictures.ts'

/** How a mail program writes a picture into the text that stands beside the page, or instead of it. */
const IN_TEXT = /\[((?:cid|image): ?[^\]\n]{1,500})\]/gi
/** Letters and digits: how much a text says, without its pictures. */
export const words = (text: string): number => withoutPictures(text).replace(IN_TEXT, '').match(/[\p{L}\p{N}]/gu)?.length ?? 0
/** A screenshot and no word says something too. */
export const saysAnything = (text: string): boolean => words(text) > 0 || text !== withoutPictures(text)
/** 👍 can be the whole answer of somebody. */
export const holdsSign = (text: string): boolean => /\p{Extended_Pictographic}/u.test(withoutPictures(text))
export const plainOf = ({ text }: Message): string => withoutMarks(text ?? '').replace(/\r\n?/g, '\n').trim()

/** The name of a file, or what programs call every picture, in place of words about it. */
const SAYS_NOTHING = /\.(?:png|jpe?g|jfif|gif|webp|bmp|tiff?|hei[cf]|avif|svg|emf|wmf)$|^(?:(?:inline|eingebettetes)[ -]?)?(?:image|picture|photo|bild|foto|grafik|img)?[\s\d_().-]*$/i
const MOST_ALT = 500
const QUOTED_MARK = new RegExp(`^((?:> ?)+)(${MARKS.source})$`)

const UNKNOWN: PictureSize = { width: null, height: null }
/** Where a page says one side only, the other one follows it. */
function shownAs({ width, height }: PictureSize, itself: PictureSize): PictureSize {
  if (!itself.width || !itself.height) return { width, height }
  return { width: width ?? (height === null ? null : (height * itself.width) / itself.height), height: height ?? (width === null ? null : (width * itself.height) / itself.width) }
}

export class MessagePictures {
  readonly #pictures = new Pictures()
  /** What stands for each picture. One that stands there twice says the same each time, so that a quote that only repeats it is known for one. */
  readonly #marks = new Map<string, string>()
  readonly #read = new Map<MessagePart, { key: string; bytes: Uint8Array | null; itself: PictureSize }>()
  readonly #pictureAt: PictureAt
  /** Logos, as the page shows them: the text beside it says no size. */
  readonly #small = new Set<MessagePart>()
  readonly #first = new Map<string, MessagePart>()
  /** Those that the text shows, with the first one that has the same bytes. */
  readonly shown = new Map<MessagePart, MessagePart>()

  /** `nameOf`: the names of those that are attached files. */
  constructor({ attachments }: Message, private readonly nameOf: ReadonlyMap<MessagePart, string>) {
    this.#pictureAt = picturesByNumber(attachments)
  }

  /** What stands in the page where a picture does; null for a small one, for one that lies in the web and for one that the message does not hold. */
  readonly onPage = ({ address, alt, ...size }: PageImage): string | null => {
    const mark = this.#markOf(address, size)
    if (!mark) return null
    // Outlook writes "A screenshot of a computer", an empty line, and "Description automatically generated"
    const words = alt.trim().replace(/(?<=[\p{L}\p{N}])[ \t\r]*\n\s*\n\s*/gu, '. ').replace(/\s+/g, ' ')
    return SAYS_NOTHING.test(words) ? mark : `${mark} (${words.length > MOST_ALT ? `${words.slice(0, MOST_ALT).toWellFormed()}…` : words})`
  }

  /** The plain text with its pictures. */
  inText(text: string): string {
    return text.replace(IN_TEXT, (said: string, address: string) => this.#markOf(address, UNKNOWN) ?? said).trim()
  }

  /** The text with the number of each picture, and what is known of it. A quote that only shows one again is left out with its line. */
  place(markdown: string): ReturnType<Pictures['place']> {
    const shown = new Set<string>()
    const lines: string[] = []
    for (const line of markdown.split('\n')) {
      const [, quote, mark] = QUOTED_MARK.exec(line) ?? []
      if (mark !== undefined && shown.has(mark)) {
        if (lines.at(-1)?.trim() === quote!.trim()) lines.pop()
        continue
      }
      for (const [each] of line.matchAll(MARKS)) shown.add(each)
      lines.push(line)
    }
    return this.#pictures.place(lines.join('\n'))
  }

  /** '' for a small one, and null for one that the message does not hold. */
  #markOf(address: string, size: PictureSize): string | null {
    const part = this.#pictureAt(address)
    if (part === undefined) return null
    const attached = this.nameOf.get(part)
    if (attached !== undefined) return `[Picture: ${attached}, attached]`
    const { key, bytes, itself } = this.#look(part)
    if (isSmallPicture(itself) || isSmallPicture(shownAs(size, itself)) || (size === UNKNOWN && this.#small.has(part) && !this.shown.has(part))) {
      this.#small.add(part)
      return ''
    }
    if (!this.#first.has(key)) this.#first.set(key, part)
    this.shown.set(part, this.#first.get(key)!)
    const mark = this.#marks.get(key) ?? this.#pictures.mark({ name: key, bytes: () => bytes, width: null, height: null, place: null })
    this.#marks.set(key, mark)
    return mark
  }

  #look(part: MessagePart): { key: string; bytes: Uint8Array | null; itself: PictureSize } {
    const known = this.#read.get(part)
    if (known) return known
    const own = part.bytes()
    const bytes = own.byteLength > 0 ? own : null
    const one = { key: bytes ? pictureKey(bytes) : `empty ${this.#read.size}`, bytes, itself: (bytes && imageInfo(bytes)) ?? UNKNOWN }
    this.#read.set(part, one)
    return one
  }
}

/** The pictures that a person sees in the text, each with the first one that has the same bytes. */
export function picturesShown(message: Message): ReadonlyMap<MessagePart, MessagePart> {
  const pictures = new MessagePictures(message, new Map())
  if (message.html && saysAnything(convertHtml(message.html, { mail: true, picture: pictures.onPage }).markdown)) return pictures.shown
  pictures.inText(plainOf(message))
  return pictures.shown
}

/** The bytes of one picture by its key. */
export function messagePicture({ attachments }: Message, key: string): Uint8Array | null {
  for (const part of attachments) {
    if (!isPicture(part)) continue
    const bytes = part.bytes()
    if (pictureKey(bytes) === key) return bytes
  }
  return null
}
