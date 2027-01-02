/** What comes with a mail that an agent reads: the files at it, and the pictures that stand in its text. Every mailbox gives them in the same way. */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { textsIn } from './asking.ts'
import type { FunctionParts } from './index.ts'
import { type Beside, bytesInPage, isIn, isLogo, isPictureFile, type MailPictures, type OnPage } from './texts/mail-pictures.ts'

/** One that lies beside the text of a mail. `isLink`: only the address of a file that lies elsewhere. */
export interface Piece extends Beside { size: number; isLink?: true; bytes(): Promise<Uint8Array> }

/** So many come at once. */
export const MOST_FILES = 20

/** What is at the mail as a file, as far as its program tells. What belongs to the text and is no picture, such as a PDF from a phone, is seen as a file too. */
export const filesAt = <One extends Beside>(all: readonly One[]): One[] => all.filter((one) => !one.isInline || !isPictureFile(one))

interface Kept { about: { name: string; type: string | null; size: number; isLink?: true }; file?: Json }
/** `pictures`: null for a version of an action that gives only files, and `all` are those. `isNamed`: its input can name some of them. */
interface Going { parts: Pick<FunctionParts, 'input' | 'keep' | 'note'>; all: readonly Piece[]; pictures: MailPictures<Piece> | null; most: number; isNamed?: boolean }
/**
 * `read`: reads the text, in which each picture has its name afterwards. `better`: what the bytes of a file say of it. A picture that stands only in an
 * older mail is named and not brought along, because it came already with that one.
 */
export async function withAll<Said extends JsonObject & { text: string }>({ parts: { input, keep, note }, all, pictures, most, isNamed = true }: Going, read: (note: (text: string) => void) => Promise<Said> | Said, better: (about: Kept['about'], bytes: Uint8Array) => Partial<Kept['about']> | null = () => null): Promise<Said & { files: Json[]; pictures?: Json[] }> {
  let notes: string[] = []
  let said = await read((text) => notes.push(text))
  const files = all.filter((one) => pictures?.has(one) !== true)
  const only = textsIn(input.onlyFiles).map((name) => name.trim().toLowerCase())
  const names = [...files, ...(pictures?.all ?? [])].map(({ name }) => name)
  const missing = textsIn(input.onlyFiles).find((name) => !names.some((one) => one.toLowerCase() === name.trim().toLowerCase()))
  if (missing !== undefined) throw new BadInput(`This mail has no file "${startOf(missing, 100)}". ${names.length === 0 ? 'It has none at all.' : `It has ${names.slice(0, 50).map((name) => `"${name}"`).join(', ')}.`}`)
  const isWanted = (name: string, isSeen = true): boolean => input.withFiles !== false && (only.length === 0 ? isSeen : only.includes(name.toLowerCase()))
  let [count, size, left] = [0, 0, 0]
  const fits = (next: number): boolean => count < MOST_FILES && size + next <= most
  const take = (bytes: Uint8Array): void => { count++; size += bytes.length }

  const kept: Json[] = []
  for (const one of files) {
    const about = { name: one.name, type: one.type, size: one.size, ...(one.isLink && { isLink: one.isLink }) }
    const isMeant = !one.isLink && isWanted(one.name)
    if (!isMeant || !fits(one.size)) {
      kept.push(about)
      if (isMeant) left++
      continue
    }
    const bytes = await one.bytes()
    take(bytes)
    const known = { ...about, size: bytes.length, ...better(about, bytes) }
    kept.push({ ...known, file: keep({ name: known.name, type: known.type, bytes }) })
  }

  const shown: Json[] = []
  const logos: string[] = []
  for (const one of pictures?.all ?? []) {
    const about = { name: one.name, type: one.type, size: sizeOf(one) }
    const isMeant = isWanted(one.name, isIn(said.text, one.name))
    if (!isMeant || !fits(about.size)) {
      shown.push(about)
      if (isMeant) left++
      continue
    }
    const bytes = one.of ? await one.of.bytes() : bytesInPage(one)
    if (bytes === null || (only.length === 0 && isLogo(one, bytes))) {
      logos.push(one.name)
      continue
    }
    take(bytes)
    shown.push({ ...about, size: bytes.length, file: keep({ name: one.name, type: one.type, bytes }) })
  }
  if (logos.length > 0) {
    for (const name of logos) pictures!.forget(name)
    notes = []
    said = await read((text) => notes.push(text))
  }
  for (const text of notes) note(text)
  const number = `This mail has ${files.length + shown.length} files${shown.length > 0 ? ' and pictures' : ''}`
  if (left > 0) note(isNamed ? `${number}, and ${count} of them came with it. Name the others in "onlyFiles" to get them.` : `${number}. Only the first ones came with it.`)
  return { ...said, files: kept, ...(pictures && { pictures: shown }) }
}
const sizeOf = ({ of, data = '' }: OnPage<Piece>): number => of?.size ?? Math.floor((data.length * 3) / 4)
