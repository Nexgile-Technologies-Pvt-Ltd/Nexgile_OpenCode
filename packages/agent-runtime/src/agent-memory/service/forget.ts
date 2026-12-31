/** "Nothing is there any more" is said only when the service was asked again. */
import type { MemoryEntryKey } from '../../store/index.ts'
import { entryOfKey, type MemoryService, type StandingEntry, type Within } from './service.ts'

/** What it needs of a service, whose requests have their time limits already. */
interface Forgetting {
  delete(space: string, ids: readonly string[]): Promise<void>
  read(space: string, id: string): Promise<StandingEntry | null>
  /** Left out: it has no list. */
  list?(within: Within, after: string | null): ReturnType<NonNullable<MemoryService['list']>>
}

/** So many requests at once. */
const SIDE_BY_SIDE = 4
/** More rounds than this, and the service goes on showing what it has deleted. */
const ROUNDS = 3

/** Does it for each of them, some at the same time. The first problem ends all. */
export async function forEachOf<T>(all: readonly T[], work: (one: T) => Promise<void>, sideBySide = SIDE_BY_SIDE): Promise<void> {
  const rest = all.values()
  const problems: unknown[] = []
  await Promise.all(Array.from({ length: Math.min(sideBySide, all.length) }, async () => {
    for (const one of rest) {
      if (problems.length > 0) return
      await work(one).catch((error: unknown) => void problems.push(error))
    }
  }))
  if (problems.length > 0) throw problems[0]
}

/** What the service shows within this place, but for the entries that are to stay. Page by page, so that a large one needs no memory. */
async function strayIn(service: Pick<Forgetting, 'list'>, within: Within, stay: (entries: readonly MemoryEntryKey[]) => Promise<readonly MemoryEntryKey[]>): Promise<StandingEntry[]> {
  if (!service.list) return []
  for (let after: string | null = null; ; ) {
    const { entries, next }: Awaited<ReturnType<NonNullable<MemoryService['list']>>> = await service.list(within, after)
    const keys = entries.flatMap(({ key }) => entryOfKey(key) ?? [])
    const living = new Set((await stay(keys)).map(({ memory, number }) => `${memory}/${number}`))
    const stray = entries.filter(({ key }) => key === null || !living.has(key))
    if (stray.length > 0 || next === null) return stray
    after = next
  }
}

/**
 * Deletes everything there but for what is to stay, also what the service has made out of our entries, and asks again. Gives how many it still
 * shows then: some services need a moment. One without a list is asked for each id alone, so whoever calls names all of them.
 */
export async function forgetThere(service: Forgetting, within: Within, { ids, stay }: { ids: readonly string[]; stay(entries: readonly MemoryEntryKey[]): Promise<readonly MemoryEntryKey[]> }): Promise<number> {
  const deleted = new Set<string>()
  const deleteAll = async (some: readonly string[]): Promise<void> => {
    const now = some.filter((id) => !deleted.has(id))
    if (now.length === 0) return
    await service.delete(within.space, now)
    for (const id of now) deleted.add(id)
  }
  await deleteAll(ids)
  let left: StandingEntry[] = []
  for (let round = 0; round < ROUNDS; ) {
    left = await strayIn(service, within, stay)
    if (left.length === 0) break
    // what it has deleted and still shows needs time, and not another request
    if (left.every(({ id }) => deleted.has(id))) round++
    await deleteAll(left.map(({ id }) => id))
  }
  // a list can be behind, or ahead of what an id still opens
  let shown = 0
  await forEachOf(service.list ? ids.slice(0, 1_000) : ids, async (id) => {
    if ((await service.read(within.space, id)) !== null) shown++
  })
  return Math.max(shown, left.length)
}
