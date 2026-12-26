/**
 * The mark that an installation leaves in its object store. A backup of the database takes the database back, and not the object store: then
 * the mark is ahead, and that is how a restored database notices what it is.
 */
import type { InstallationRow, ObjectStore } from '../store/index.ts'

export interface Mark {
  life: string
  /** The lives that this one has replaced. */
  known: string[]
  beat: number
}

const MARK_KEY = 'installation/mark.json'
/**
 * Where a life counts in which no area was opened yet. The mark stays that of the one before it, which shows whether that one still runs.
 * Each life has its own, so that the same backup is noticed as often as it comes back.
 */
const waitingKey = (life: string) => `installation/waiting/${life}.json`
/** Where a life counts. */
export const markKeyOf = ({ life, waits }: Pick<InstallationRow, 'life' | 'waits'>): string => (waits ? waitingKey(life) : MARK_KEY)

/** Of a mark that nobody can read: somebody else wrote it. */
const UNREADABLE: Mark = { life: 'unreadable', known: [], beat: 0 }

/** Null: there is none. `ofWaiting`: that of a life in which no area was opened yet. */
export async function readMark(objects: ObjectStore, ofWaiting?: string): Promise<Mark | null> {
  const bytes = await objects.get(ofWaiting === undefined ? MARK_KEY : waitingKey(ofWaiting))
  if (bytes === null) return null
  let mark: Partial<Mark> | null
  try {
    mark = JSON.parse(new TextDecoder().decode(bytes)) as Partial<Mark> | null
  } catch {
    return UNREADABLE
  }
  const { life, known, beat } = mark ?? {}
  return typeof life === 'string' && Array.isArray(known) && Number.isSafeInteger(beat) ? { life, known, beat: beat! } : UNREADABLE
}

export async function writeMark(objects: ObjectStore, { life, known, beat }: Mark, { isWaiting = false } = {}): Promise<void> {
  await objects.put(isWaiting ? waitingKey(life) : MARK_KEY, new TextEncoder().encode(JSON.stringify({ life, known, beat } satisfies Mark)))
}

/**
 * What the mark says about this database. `ours`: all is well, or there is none yet. `older`: the mark is ahead, so this is an older copy.
 * `other`: another life has the object store, because this database was replaced or is a new one.
 *
 * The mark has to be read before the row: a beat is in the row before it is in the mark, so a mark of this database is never ahead.
 */
export function whatMarkSays({ life, known, beat }: Pick<InstallationRow, 'life' | 'known' | 'beat'>, mark: Mark | null): 'ours' | 'older' | 'other' {
  if (mark === null) return 'ours'
  if (mark.life === life) return mark.beat > beat ? 'older' : 'ours'
  // one that this life has replaced wrote it, and there is no newer one yet
  return known.includes(mark.life) ? 'ours' : 'other'
}
