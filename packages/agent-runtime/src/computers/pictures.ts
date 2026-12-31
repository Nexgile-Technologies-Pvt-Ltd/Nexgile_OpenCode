/**
 * The pictures that people see of a computer (SBX-4). What the area hides is black in them before they are kept, as far as the page says its words.
 * They lie with the values of their run, encrypted with the key of the case: when that goes, nobody can open them any more.
 */
import { createHmac } from 'node:crypto'
import type { ComputerPicture, ComputerSight } from '../contracts/index.ts'
import { takenOut } from '../recognition/for-models.ts'
import type { PageShower } from '../recognition/index.ts'
import { CannotDecrypt, decrypt, encrypt } from '../record/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import type { ObjectStore } from '../store/index.ts'

type Place = { areaId: string; runId: string }

/** As large as the window of the browser, so that nothing is drawn anew. */
const MOST_SIDE = 1_600
/** Beside a word, so that no edge of a letter is left. */
const AROUND = 2

const placeOf = ({ areaId, runId }: Place, digest: string): string => `computer-picture ${canonicalJson([areaId, runId, digest])}`
const objectOf = ({ areaId, runId }: Place, digest: string): string => `${areaId}/runs/${runId}/computer-${digest}`
export const isPictureDigest = (digest: string): boolean => /^[0-9a-f]{64}$/.test(digest)

/** The words in sight as one text, in the order in which `coversOf` finds them again. */
export const wordsInSight = ({ words }: Pick<ComputerSight, 'words'>): string => words.map(({ text }) => text).join(' ')

/** The places of the words that a check has taken out of `before`, by their middles. */
export function coversOf({ words }: Pick<ComputerSight, 'words'>, before: string, after: string): Array<{ x: number; y: number; w: number; h: number }> {
  if (before === after) return []
  const hidden = takenOut(before, after)
  return words.filter(({ text }) => text.split(/\s+/).some((word) => word !== '' && hidden.has(word))).map(({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2, w: w + 2 * AROUND, h: h + 2 * AROUND }))
}

export interface PictureDeps { objects: ObjectStore; shower: Pick<PageShower, 'show'> }

/** Null: it cannot be drawn, so nobody sees one. */
export async function keepPicture({ objects, shower }: PictureDeps, place: Place, key: Uint8Array, sight: ComputerSight, covers: ReturnType<typeof coversOf>, signal: AbortSignal): Promise<ComputerPicture | null> {
  const { width, height, mark, picture } = sight
  const shown = await shower.show(picture, { form: 'picture', page: 0, mostSide: MOST_SIDE, as: 'webp', ...(covers.length > 0 && { covers: { of: { width, height, angle: 0 }, places: covers } }) }, signal)
  if (!shown.ok) return null
  // the page before an act is the one after the act before it, and lies there once. With the key, nobody can tell from outside which picture it is
  const digest = createHmac('sha256', key).update(shown.bytes).digest('hex')
  await objects.put(objectOf(place, digest), encrypt(key, placeOf(place, digest), shown.bytes))
  return { digest, bytes: shown.bytes.length, width: shown.width, height: shown.height, covered: covers.length, mark }
}

/** WebP. Null: it is not there, or it is not one of this run. */
export async function openPicture({ objects }: Pick<PictureDeps, 'objects'>, place: Place, key: Uint8Array, digest: string): Promise<Uint8Array | null> {
  const closed = isPictureDigest(digest) ? await objects.get(objectOf(place, digest)) : null
  if (closed === null) return null
  try {
    return decrypt(key, placeOf(place, digest), closed)
  } catch (error) {
    if (error instanceof CannotDecrypt) return null
    throw error
  }
}
