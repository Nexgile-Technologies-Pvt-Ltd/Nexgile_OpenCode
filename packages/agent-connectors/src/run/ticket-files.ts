/**
 * The files that lie at the messages of a system for customers, and the pictures that stand in their text. Each of these systems gives the address of a file
 * with its message. That address holds the right to the file and ends after a while, so nobody is told it: for the file, the message is read once more.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../calls/fill.ts'
import { type PictureSeen, seenIn } from '../calls/html.ts'
import type { Json, JsonObject } from '../json.ts'
import { type Asks, textsIn } from './asking.ts'
import { isText } from './common.ts'
import { MOST_OF_A_FILE, sizeOf } from './files.ts'
import type { AppFunction, AskedAnswer, FileThere, FunctionParts } from './index.ts'
import { MOST_FILES } from './mail-files.ts'
import { wholeGiven } from './texts/mail.ts'
import { type Beside, bytesInPage, isLogo, MailPictures, nameFor } from './texts/mail-pictures.ts'

/** One file as its system names it. `link`: where it lies. `held`: why the system does not give it out. */
export interface Filed { name: string; type: string | null; size: number | null; link: string; isInline?: boolean; held?: string; width?: number | null; height?: number | null }
/** One message, with its page. `isPicture`: whether this address in the page leads to this file. Left out: both are the same. */
export interface WithFiles { message: string; at: string | null; page: string; files: readonly Filed[]; isPicture?: (src: string, file: Filed) => boolean }
interface Piece extends Beside { filed: Filed }

/** The first message. It stands in the ticket itself in some systems, which give it no number. */
export const FIRST = 'first'

/** The type of a picture of which the system says nothing but that it is one. The place where it lies knows more. */
export const ANY_PICTURE = 'image/*'
const known = (type: string | null): string | null => (type === ANY_PICTURE ? null : type)
/** "picture" has no ending as long as nobody knows its type, and a file needs one. */
const withEnding = (name: string, type: string | null): string => (/\.[A-Za-z0-9]{1,5}$/.test(name) || !/^image\//i.test(type ?? '') ? name : `${name}${/\.\w+$/.exec(nameFor(type!))?.[0] ?? ''}`)

/** The rest of an address is the right to the file, and it is another one each time. */
export const withoutRight = (link: string): string => link.split(/[?#]/, 1)[0]!
const isSame = (src: string, { link }: Filed): boolean => withoutRight(src) === withoutRight(link)

export interface PicturesOf { pictures: MailPictures<Piece>; pieces: readonly Piece[]; pictureOf: (one: PictureSeen) => string | null }
/** The names of the pictures of one message, for the reader of its page. They are the same ones each time, so a text and the files of it agree. */
export function picturesOf({ page, files, isPicture = isSame }: Pick<WithFiles, 'page' | 'files' | 'isPicture'>): PicturesOf {
  // not every system says which ones belong to the text, and a file beside it keeps its name before them
  const shown = new Set<Filed | undefined>()
  if (files.length > 1 && /<img\b/i.test(page)) seenIn(page, { pictureOf: ({ src }) => { shown.add(files.find((one) => isPicture(src, one))); return null } })
  const pieces = files.map((filed): Piece => ({ id: null, name: filed.name, type: filed.type, isInline: filed.isInline === true || shown.has(filed), width: filed.width ?? null, height: filed.height ?? null, filed }))
  const pictures = new MailPictures(pieces, (src) => pieces.find(({ filed }) => isPicture(src, filed)))
  return { pictures, pieces, pictureOf: pictures.nameOf }
}

/** The files of a message as it lists them, after its page was read: a picture has the name that the text says. */
export const listedOf = ({ pictures, pieces }: PicturesOf): Array<Filed & { isInText: boolean }> =>
  pieces.map((piece) => ({ ...piece.filed, name: pictures.all.find(({ of }) => of === piece)?.name ?? piece.name, isInText: pictures.has(piece) }))

/** Asks for the bytes behind an address. Null: the file is not there any more. `why`: what else the system says of it, as a sentence. */
export type Load = (parts: Asks, file: Filed, about: { name: string; type: string | null }) => Promise<FileThere | { why: string } | null>
const IS_GONE = [403, 404, 410]
/** What the system itself answers for a file: its bytes, or where they lie. */
export const howToLoad = (about: { name: string; type: string | null }, takes: readonly number[] = []) => ({ asFile: MOST_OF_A_FILE, takes: [...IS_GONE, ...takes], goesOn: (said: Pick<FileThere, 'type'>) => ({ name: about.name, type: about.type ?? said.type }) })
/** Statuses of an answer that only says where the file lies. */
export const ELSEWHERE = [301, 302, 303, 307, 308]
/** Behind an answer of the system that only says where the file lies. */
export async function whereItLies(parts: Asks, { file, headerOf }: Pick<AskedAnswer, 'file' | 'headerOf'>, filed: Filed, about: { name: string; type: string | null }, load: Load): ReturnType<Load> {
  const link = headerOf('location')
  return file ?? (link === null ? null : load(parts, { ...filed, link }, about))
}
/**
 * From a place where only files lie. It is told nothing of our sign-in, and it can name another one of them. `placeOf`: the name of a place in the description. An address
 * that lies at none of them is refused there, with its reason.
 */
export const fromPlace = (placeOf: (link: string) => string): Load => async (parts, filed, about) => {
  const at = (link: string, takes?: readonly number[]) => parts.ask({ at: placeOf(link), method: 'GET', path: '/' }, {}, { link, ...howToLoad(about, takes) })
  return whereItLies(parts, await at(filed.link, ELSEWHERE), filed, about, async (_, { link }) => (await at(link)).file)
}

const isTooLarge = (error: unknown): error is Error => error instanceof Error && (error as { code?: unknown }).code === 'too_large'
/** So many pictures are loaded to find out that they are logos. A long conversation has the one of each mail again and again. */
const MOST_LOGOS = 20

/** The newest message first: in a long conversation, its files are the ones that somebody asks about. */
export const filesOf = (read: (parts: FunctionParts) => Promise<readonly WithFiles[]>, load: Load): AppFunction => async (parts) => {
  const { input, keep, note } = parts
  const wanted = isText(input.message) ? input.message.trim() : null
  const there = await read(parts)
  const all = there.filter(({ message }, index) => wanted === null || message === wanted || (wanted === FIRST && index === 0))
  if (wanted !== null && all.length === 0) throw new BadInput(`There is no message "${startOf(wanted, 100)}" here. "message" has to be a number that the conversation shows, or "${FIRST}".`)
  const found = all.toReversed().flatMap((one) => {
    const { pictures, pieces, pictureOf } = picturesOf(one)
    wholeGiven({ page: one.page, pictureOf })
    return [
      ...pieces.filter((piece) => !pictures.has(piece)).map(({ name, type, filed }) => ({ one, name, type, filed, picture: null })),
      ...pictures.all.map((picture) => ({ one, name: picture.name, type: picture.of ? (picture.of.type ?? ANY_PICTURE) : picture.type, filed: picture.of?.filed ?? null, picture })),
    ]
  })
  const only = textsIn(input.onlyFiles).map((name) => name.trim().toLowerCase())
  const missing = textsIn(input.onlyFiles).find((name) => !found.some((one) => one.name.toLowerCase() === name.trim().toLowerCase()))
  if (missing !== undefined) throw new BadInput(`There is no file "${startOf(missing, 100)}" here. ${found.length === 0 ? 'There is none at all.' : `There are ${[...new Set(found.map(({ name }) => `"${name}"`))].slice(0, 50).join(', ')}.`}`)

  const files: Json[] = []
  let [count, total, left, logos] = [0, 0, 0, 0]
  for (const { one, name, type, filed, picture } of found) {
    const about: JsonObject = { message: one.message, name, type: known(type), size: filed?.size ?? null, isInText: picture !== null, at: one.at }
    const without = (why?: string): void => {
      files.push(about)
      if (why !== undefined) note(why)
    }
    if (input.withFiles === false || (only.length > 0 && !only.includes(name.toLowerCase()))) without()
    else if (filed?.held !== undefined) without(`"${name}" was not loaded: ${filed.held}`)
    else if (count === MOST_FILES || logos === MOST_LOGOS || (count > 0 && total + (filed?.size ?? 0) > MOST_OF_A_FILE)) {
      left++
      without()
    } else {
      let came: Awaited<ReturnType<Load>>
      try {
        const bytes = filed === null ? bytesInPage(picture!) : null
        came = filed === null ? bytes && { name, type, bytes } : await load(parts, filed, { name, type: known(type) })
      } catch (error) {
        if (!isTooLarge(error)) throw error
        without(`"${name}" was not loaded. ${error.message}`)
        continue
      }
      if (came === null || 'why' in came) without(`"${name}" was not loaded: ${came?.why ?? 'it is not there any more.'}`)
      // what the case has taken already is no logo: a small file lies here
      else if (picture !== null && only.length === 0 && came.taken === undefined && isLogo(picture, came.bytes)) {
        logos++
        without()
      } else {
        count++
        total += sizeOf(came)
        const kind = known(type) ?? came.type
        files.push({ ...about, type: kind, size: sizeOf(came), file: keep({ ...came, name: withEnding(name, kind), type: kind }) })
      }
    }
  }
  if (logos > 0) note(`${logos === 1 ? 'One picture is' : `${logos} pictures are`} as small as a logo and did not come along. Name ${logos === 1 ? 'it' : 'them'} in "onlyFiles" to get ${logos === 1 ? 'it' : 'them'}.`)
  if (left > 0) note(`${count} files came, and ${left} more are there. Name them in "onlyFiles", or say in "message" whose files you mean.`)
  return { files }
}
