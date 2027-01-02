/**
 * The pictures that stand in the text of a mail: a screenshot that somebody has pasted, a photo between two sentences. The page of the mail names each by
 * its own number (`<img src="cid:…">`, RFC 2392), and the file lies beside the page. So the text can say where one stands, by a name that the file has too.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { type PictureSeen, seenIn } from '../../calls/html.ts'
import { bytesOfBase64 } from '../files.ts'
import { sizeOfPicture } from '../pictures.ts'

/**
 * What lies beside the page of a mail. `id`: its `Content-ID`. Null: nobody has told it. `isInline`: its program says that it belongs to the text. `width`, `height`: of the picture
 * itself, where the system knows them.
 */
export interface Beside { id: string | null; name: string; type: string | null; isInline: boolean; width?: number | null; height?: number | null }
/** One that stands on the page. Without `of` its bytes stand in the page itself. */
export interface OnPage<One extends Beside> { name: string; type: string; of: One | null; data?: string; isSizeKnown: boolean }

/** The logo of a company and the signs of its networks. A strip of a screenshot is as low as they are, and wider. */
const SMALL_POINTS = 15_000
const SMALL_SIDE = 32
export const isSmall = ({ width, height }: { width: number | null; height: number | null }): boolean =>
  (width !== null && width < SMALL_SIDE) || (height !== null && height < SMALL_SIDE) || (width !== null && height !== null && width * height < SMALL_POINTS)

const OF_PICTURE = /\.(?:png|jpe?g|jfif|gif|webp|bmp|tiff?|heic|heif|avif|svg|emf|wmf)$/i
export const isPictureFile = ({ name, type }: Pick<Beside, 'name' | 'type'>): boolean => /^image\//i.test(type ?? '') || (!/^(?:text|audio|video)\//i.test(type ?? '') && OF_PICTURE.test(name))

const bare = (id: string): string => id.trim().replace(/^<|>$/g, '').toLowerCase()
function asWritten(src: string): string | null {
  const said = /^cid:(.+)$/is.exec(src)?.[1]
  if (said === undefined) return null
  try {
    return decodeURIComponent(said)
  } catch {
    return said
  }
}
function numberIn(src: string): string | null {
  const said = asWritten(src)
  return said === null ? null : bare(said)
}
/** Whether this page shows one that lies beside it, and no logo. Who knows that need not ask for the list of what lies there. */
export function namesPictures(page: string): boolean {
  let isOne = false
  if (/cid:/i.test(page)) seenIn(page, { pictureOf: (one) => { isOne ||= numberIn(one.src) !== null && !isSmall(one); return null } })
  return isOne
}
/** In a mark of the text nothing ends it too soon. */
const safe = (name: string): string => startOf(name.replace(/[[\]\s\p{Cc}]+/gu, ' ').trim(), 200) || 'picture'
/** "image.png", and the next one "image (2).png": a program calls all that somebody pastes by one name. */
function nameBeside(wanted: string, isTaken: (name: string) => boolean): string {
  const [, begin = '', ending = ''] = /^(.*?)(\.[A-Za-z0-9]{1,5})?$/s.exec(wanted)!
  let name = wanted
  for (let next = 2; isTaken(name.toLowerCase()); next++) name = `${begin} (${next})${ending}`
  return name
}

/**
 * For a mail whose files nobody has asked for: where its pictures stand. Most programs write the name of the file into its number, as in "image001.png@01DB…",
 * and the others are a "picture". Each time the same answer for the same picture.
 */
export function pictureByNumber(): (one: PictureSeen) => string | null {
  const names = new Map<string, string | null>()
  return ({ src, width, height }) => {
    const known = names.get(src)
    if (known !== undefined) return known
    const [begin = ''] = (asWritten(src) ?? '').split('@')
    const name = numberIn(src) === null || isSmall({ width, height }) ? null : OF_PICTURE.test(begin) ? safe(begin) : 'picture'
    names.set(src, name)
    return name
  }
}

/**
 * For a text whose files nobody has asked for, in a system that writes the address of each picture into it. `parts`: what only the addresses of those have
 * that somebody has put there.
 */
export function pictureAtAddress(parts: readonly string[]): (one: PictureSeen) => string | null {
  const names = new Map<string, string | null>()
  return ({ src, width, height }) => {
    const known = names.get(src)
    if (known !== undefined) return known
    let name: string | null = null
    if (parts.some((part) => src.includes(part)) && !isSmall({ width, height }) && names.size < MOST_PICTURES) {
      const taken = new Set([...names.values()].map((one) => one?.toLowerCase()))
      name = nameBeside(safe(nameAt(src) ?? 'picture'), (wanted) => taken.has(wanted))
    }
    names.set(src, name)
    return name
  }
}
/** The name of the file in an address: what stands last in its path, or behind "?name=". */
function nameAt(src: string): string | null {
  const [path = '', behind = ''] = src.split(/[?#]/, 2)
  for (const one of [/(?:^|&)name=([^&]{1,500})/.exec(behind)?.[1], path.slice(path.lastIndexOf('/') + 1)]) {
    if (one === undefined) continue
    try {
      const name = decodeURIComponent(one.replaceAll('+', ' '))
      if (OF_PICTURE.test(name)) return name
    } catch {
      if (OF_PICTURE.test(one)) return one
    }
  }
  return null
}

/** For a part that says no name. */
export function nameFor(type: string): string {
  const kind = /^image\/(?:x-)?([a-z0-9]{2,5})(?:\+xml)?$/i.exec(type)?.[1]?.toLowerCase()
  return type === 'message/rfc822' ? 'mail.eml' : kind === undefined ? 'file' : `picture.${kind.replace('jpeg', 'jpg')}`
}
/** A photo between two texts of a mail stands there, although no page names it. This is the address that a page would have for it. */
export const placeIn = (one: Beside | undefined): string | null => (one?.isInline === true && one.id !== null && isPictureFile(one) ? `cid:${bare(one.id)}` : null)

/** More than anybody puts into one mail. */
const MOST_PICTURES = 200

export class MailPictures<One extends Beside> {
  private readonly names = new Map<string, string | null>()
  private readonly there = new Map<string, OnPage<One>>()
  private readonly standing = new Set<One>()
  /** `beside`: all that lies beside the page. `atAddress`: which of them this web address leads to. A page that a system keeps names its pictures so, and not by a number. */
  constructor(private readonly beside: readonly One[], private readonly atAddress: (src: string) => One | undefined = () => undefined) {}

  /** For the reader of the page (`pictureOf`): each time the same answer for the same picture. */
  readonly nameOf = (one: PictureSeen): string | null => {
    const known = this.names.get(one.src)
    if (known !== undefined) return known
    const name = this.found(one)
    this.names.set(one.src, name)
    return name
  }
  private found({ src, width, height }: PictureSeen): string | null {
    const isSizeKnown = width !== null && height !== null
    const isOut = isSmall({ width, height }) || this.there.size >= MOST_PICTURES
    const number = numberIn(src)
    const there = number === null ? this.atAddress(src) : undefined
    if (number === null && there === undefined) {
      const [, type = '', data] = /^data:image\/(png|jpe?g|gif|webp|bmp)(?:;[\w=-]{1,40}){0,3};base64,([A-Za-z0-9+/=\s]+)$/i.exec(src) ?? []
      if (data === undefined || isOut) return null
      const kind = type.toLowerCase()
      return this.put({ name: `picture.${kind.replace('jpeg', 'jpg')}`, type: `image/${kind.replace(/^jpg$/, 'jpeg')}`, of: null, data, isSizeKnown })
    }
    const own = there ?? this.beside.find((one) => one.id !== null && bare(one.id) === number) ?? this.beside.find((one) => one.id === null && one.name.toLowerCase() === number?.split('@')[0])
    if (own === undefined || !isPictureFile(own)) return null
    this.standing.add(own)
    // one file can stand on the page twice, under two ways to write its number
    const same = [...this.there.values()].find(({ of }) => of === own)
    const itself = { width: own.width ?? null, height: own.height ?? null }
    return same ? same.name : isOut || isSmall(itself) ? null : this.put({ name: own.name, type: own.type ?? 'image/png', of: own, isSizeKnown: isSizeKnown || (itself.width !== null && itself.height !== null) })
  }
  private put(one: OnPage<One>): string {
    const isOther = (name: string): boolean => this.beside.some((other) => other !== one.of && !(other.isInline && isPictureFile(other)) && other.name.toLowerCase() === name)
    const names = new Set([...this.there.keys()].map((name) => name.toLowerCase()))
    const name = nameBeside(safe(one.name), (wanted) => names.has(wanted) || isOther(wanted))
    this.there.set(name, { ...one, name })
    return name
  }

  /** Those that the page shows, in their order. Only after it was read, as the next one. */
  get all(): ReadonlyArray<OnPage<One>> { return [...this.there.values()] }
  /** Whether it stands on the page, also as a small one that the text does not name. */
  has(one: One): boolean { return this.standing.has(one) }
  /** Its bytes say that it is a logo, and the page did not. Then the text says nothing of it either, when it is read again. */
  forget(name: string): void {
    this.there.delete(name)
    for (const [src, one] of this.names) if (one === name) this.names.set(src, null)
  }
}

/** Null: they are damaged, and no browser shows them. */
export function bytesInPage({ data = '' }: Pick<OnPage<Beside>, 'data'>): Uint8Array | null {
  const signs = data.replace(/[\s=]+/g, '')
  try {
    return bytesOfBase64(signs.padEnd(Math.ceil(signs.length / 4) * 4, '='))
  } catch {
    return null
  }
}

/** One that is there, although the page has not said how large it is: then its bytes do. */
export const isLogo = ({ isSizeKnown }: Pick<OnPage<Beside>, 'isSizeKnown'>, bytes: Uint8Array): boolean => !isSizeKnown && isSmall(sizeOfPicture(bytes) ?? { width: null, height: null })

/** What a text says of a picture: ours, and how mail programs write one into the text that stands beside the page. */
const MARKS = /\[(?:image|cid): ?[^\]\n]{0,1000}\]/gi
/** The text without them, each letter at the place that it had. */
export const withoutPictures = (text: string): string => text.replace(MARKS, (mark) => ' '.repeat(mark.length))
export const signOf = (name: string): string => `[image: ${name}]`
/** Whether this text says where the picture stands. */
export const isIn = (text: string, name: string): boolean => text.includes(signOf(name)) || text.includes(`[image: ${name}, `)
/** A text with its pictures as Markdown writes them: "![](https://…)". */
export const withSigns = (text: string, nameOf: (one: PictureSeen) => string | null): string =>
  text.replace(/!\[[^\][\n]{0,300}\]\((https?:\/\/[^\s()]{1,2000})\)/g, (mark, src: string) => { const name = nameOf({ src, width: null, height: null }); return name === null ? mark : signOf(name) })
/** A mail without a page: its program has written "[cid:image001.png@01DB…]" where the picture stood. */
export const withNames = (text: string, nameOf: (one: PictureSeen) => string | null): string =>
  text.replace(/\[(cid:[^\]\s]{1,500})\]/gi, (mark, src: string) => { const name = nameOf({ src, width: null, height: null }); return name === null ? mark : signOf(name) })
