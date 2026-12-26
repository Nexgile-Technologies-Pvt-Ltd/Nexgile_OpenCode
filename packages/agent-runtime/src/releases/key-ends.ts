/**
 * The end of the time of a release key (`validUntil` of the settings). What is installed goes on, and nothing new that only this key has signed
 * is installed any more. So the operators read it 14 days before, as long as a package that is in use has nobody else who signs it.
 */
import { readPublicKey, type TrustedKey } from '@nexgile/agent-spec/release'
import type { Clock } from '../contracts/index.ts'
import { END_NOTICE_DAYS, momentOf } from '../ledger/index.ts'
import { getArea, lastSigners, settleTroubles, type Store } from '../store/index.ts'

const NOTICE_MS = END_NOTICE_DAYS * 86_400_000
/** So many packages are named; the page "Releases" has the others. */
const MOST_NAMED = 10

interface TrustedUntil {
  id: string
  name: string
  /** Infinity: its time never ends. */
  until: number
}

/** The keys whose signature counts, by their id. One that stands there twice counts for the longer time, and not at all when it is revoked once. */
async function trustedUntil(keys: readonly TrustedKey[]): Promise<Map<string, TrustedUntil>> {
  const found = new Map<string, TrustedUntil>()
  const revoked = new Set<string>()
  for (const { name, public_key, state, valid_until } of keys) {
    const key = await readPublicKey(public_key)
    if (!key) continue
    if (state === 'revoked') revoked.add(key.id)
    const until = valid_until === undefined ? Infinity : Date.parse(valid_until)
    if (until > (found.get(key.id)?.until ?? -Infinity)) found.set(key.id, { id: key.id, name, until })
  }
  for (const id of revoked) found.delete(id)
  return found
}

/** Looks at the keys of the settings for an area, once an hour. Several programs may do it at the same moment: each thing is said once. */
export async function tellReleaseKeyEnds({ store, clock, keys }: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'>; keys: readonly TrustedKey[] }, areaId: string): Promise<void> {
  const trusted = await trustedUntil(keys)
  const at = clock.now()
  await store.inArea(areaId, async (tx) => {
    const { timeZone } = (await getArea(tx))!
    const ending = new Map<TrustedUntil, string[]>()
    for (const { package: name, keyIds } of await lastSigners(tx)) {
      const last = keyIds.flatMap((id) => trusted.get(id) ?? []).toSorted((a, b) => b.until - a.until)[0]
      if (last && last.until - at.getTime() <= NOTICE_MS) ending.set(last, [...(ending.get(last) ?? []), name])
    }
    await settleTroubles(tx, 'release.key_ends_soon', [...ending].map(([{ id, name, until }, packages]) => {
      const isOver = until <= at.getTime()
      const more = packages.length > MOST_NAMED ? ` and ${packages.length - MOST_NAMED} more` : ''
      return {
        about: { name, key: id.slice(0, 16) },
        message: `The time of the release key "${name}" ${isOver ? 'was over' : 'is over'} on ${momentOf(new Date(until), timeZone)}. What is installed goes on, but ${isOver ? 'nothing new' : 'after that nothing new'} that it has signed can be installed. Nobody else has signed the newest version of: ${packages.slice(0, MOST_NAMED).join(', ')}${more}. Write a new key beside it into the settings (releases.keys), or a later validUntil to this one, start the program again, and sign the next version with a key that is still valid.`,
      }
    }), at)
  }, 'releases.key_ends')
}
