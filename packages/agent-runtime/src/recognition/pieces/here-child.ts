/**
 * The process that looks for everything on one page with the small models of this machine, as `child.ts` reads its text. The argument says what to do.
 * Over the standard input come what the first reading has found, behind its length in four bytes, and then the file.
 */
import { partOf, viewOf } from '@nexgile/file-readers/bytes'
import { openNets } from '@nexgile/text-recognition/pieces/here/nets'
import { type ReadFirst, readHere } from '@nexgile/text-recognition/pieces/here/read-here'
import type { InsideOf } from '../../documents/whole/papers.ts'
import { givenFile } from '../../own-process/asked.ts'
import { dotsOfPage, type PageForm } from '../draw.ts'
import { opened } from '../inside.ts'

export interface PiecesOrder {
  form: PageForm
  page: number
  /** Where the paper lies in the file. Null: it is the file itself. */
  inside?: InsideOf | null
  /** Where the files of the models are. */
  folder: string
  threads: number
}

/** The longer side of the picture. An A4 page has 188 dots an inch then, and a small letter of a note 20 dots. */
const SIDE = 2_200

// a library says there what it does not like, and only the answer may stand there
console.log = () => {}

const { form, page, inside, folder, threads } = JSON.parse(process.argv[2]!) as PiecesOrder
const given = await givenFile()
const length = viewOf(given.subarray(0, 4)).getUint32(0, true)
const { width: wide, angle, words } = JSON.parse(new TextDecoder().decode(given.subarray(4, 4 + length))) as ReadFirst & { width: number }
const picture = await dotsOfPage(form, await opened(partOf(given, 4 + length, given.length), inside), page, SIDE)
// the first reading has looked at a larger picture of the same page
const scale = wide > 0 ? picture.width / wide : 1
const first: ReadFirst = { angle, words: words.map((word) => ({ ...word, x: word.x * scale, y: word.y * scale, w: word.w * scale, h: word.h * scale })) }
const pieces = await readHere(openNets(folder, threads), picture, first)
await Bun.write(Bun.stdout, JSON.stringify({ width: picture.width, height: picture.height, angle, pieces }))
