/** The text of a whole file from its parts, in their order (DRD-12). Its pictures are numbered through, and one that an earlier part has already, such as a logo on each page, is left out of the text. */
import { READING_PLACES_MAX, type ReadingNote } from './notes.ts'
import { PICTURES_MAX, pictureNote, pictureWords, withoutPicture, type FilePicture } from './pictures.ts'

/** A note, also of a code that only the caller has. */
interface Note {
  code: string
  count: number
  places: string[]
}

export class WholeText<Said extends Note = ReadingNote> {
  readonly pictures: FilePicture[] = []
  /** So many UTF-16 units are there by now: the next part begins here. */
  length = 0
  readonly #texts: string[] = []
  readonly #keys = new Set<string>()
  readonly #notes = new Map<string, Said | ReadingNote>()
  /** The last piece that is not empty. */
  #end = ''
  /** Pictures that a part counts and does not mark. */
  #unmarked = 0

  add({ markdown, pictures, notes }: { markdown: string; pictures: readonly FilePicture[]; notes: readonly Said[] }): void {
    let from = 0
    for (const picture of pictures) {
      this.#write(markdown.slice(from, picture.at))
      from = picture.at + pictureWords(picture.number).length
      const isNew = !this.#keys.has(picture.key)
      if (isNew) this.#keys.add(picture.key)
      if (isNew && this.#keys.size <= PICTURES_MAX) {
        this.pictures.push({ ...picture, number: this.#keys.size, at: this.length })
        this.#write(pictureWords(this.#keys.size))
      } else from = withoutPicture(this.#end, markdown, from)
    }
    this.#write(markdown.slice(from))
    for (const note of notes) {
      if (note.code === 'pictures') this.#unmarked += Math.max(0, note.count - pictures.length)
      this.#notes.set(note.code, note.code === 'pictures' ? pictureNote(this.#keys.size + this.#unmarked, this.pictures) : joined(this.#notes.get(note.code), note))
    }
  }

  get markdown(): string {
    return this.#texts.join('')
  }

  /** What the parts say, each code once. */
  get notes(): Array<Said | ReadingNote> {
    return [...this.#notes.values()]
  }

  #write(text: string): void {
    this.#texts.push(text)
    this.length += text.length
    this.#end = text || this.#end
  }
}

const joined = <Said extends Note>(known: Said | ReadingNote | undefined, note: Said): Said =>
  known ? { ...note, count: known.count + note.count, places: [...known.places, ...note.places].slice(0, READING_PLACES_MAX) } : note
