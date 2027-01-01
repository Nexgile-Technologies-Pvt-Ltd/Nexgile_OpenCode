/** Everything that stands in a file, for whoever has to know its class before anybody works with it (GRD-3): its text, what stands around it, and the first pages of a scan. */
import { plainType } from '@nexgile/agent-spec/file-kinds'
import { PICTURE_TYPES } from '@nexgile/text-recognition/picture'
import { type DocumentReader, readerTypeOf } from '../documents/index.ts'
import { BEGINS_ARE_READ, beginOf, isLinked } from '../files/linked.ts'
import type { GivenBytes } from '../own-process/index.ts'
import { type GivenPages, whereIn } from './given.ts'
import type { PageReader } from './page-reader.ts'
import type { Languages } from './read-pages.ts'
import { papersOfPicture, papersWithPictures, picturesOn } from './whole.ts'
import { certaintyOf, countOf, isUnclear } from './words.ts'

/** A marking stands on every page, so that of the first ones is enough. A page takes seconds. */
const MOST_SCANS = 3

export interface TextsOfFileParts {
  documents: Pick<DocumentReader, 'readWhole' | 'edges'>
  reader: PageReader
}

/** Null: nobody can read it here, because it needs a password, is damaged or a photo of something else than a text. `type`: what a look into its bytes has found. */
export async function textsOfFile({ documents, reader }: TextsOfFileParts, { name, type, bytes, hasPassword }: { name: string; type: string; bytes: GivenBytes; hasPassword: boolean }, { codes, folder }: Languages, signal?: AbortSignal): Promise<string[] | null> {
  const isPhoto = PICTURE_TYPES.includes(plainType(type))
  const kind = readerTypeOf({ name, type })
  const around = hasPassword || isPhoto ? [] : ((await documents.edges(type, bytes, signal)) ?? [])
  if (hasPassword || (!isPhoto && kind === null)) return around.length > 0 ? around : null
  // of a long text that stays in another system, as much as a case can read of it: a marking stands at its begin
  const seen = isLinked(bytes) && kind !== null && BEGINS_ARE_READ.has(kind) ? (await beginOf(bytes)).bytes : bytes
  const whole = isPhoto ? null : await documents.readWhole(kind!, seen, signal)
  const texts = whole?.kind === 'text' ? whole.parts.map(({ text }) => text) : []
  if (texts.some((text) => /[\p{L}\p{N}]/u.test(text))) return [name, ...around, ...texts]
  const papers = whole ? papersWithPictures(whole) : await papersOfPicture(bytes)
  const file: GivenPages = { id: '', bytes, papers }
  const read: string[] = []
  for (const page of picturesOn(papers).slice(0, MOST_SCANS)) {
    const answer = await reader.read(bytes, { ...whereIn(file, page), languages: codes, languageFolder: folder }, signal)
    if (!answer.ok || isUnclear({ ...countOf(answer.read), certainty: certaintyOf(answer.read) })) continue
    read.push(answer.read.lines.map((cells) => cells.map((cell) => cell.map(({ text }) => text).join(' ')).join('  ')).join('\n'))
  }
  return read.length > 0 ? [name, ...around, ...read] : null
}
