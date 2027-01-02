/**
 * Somebody has a file in their hand and asks whether one of our agents has written it (docs/agents/written-by-ai.md#did-one-of-our-agents-write-this). The page
 * reads it, and the file goes nowhere: the Runtime gets its SHA-256, and the number that stands in the file when an agent has written it.
 */
import { type FoundMark, readMark } from '@nexgile/agent-spec/ai-mark'
import type { CallInput } from '../api/client.ts'
import { sha256Of } from '../ui/sha256.ts'

/** A browser has to take all of it into its memory. No agent writes one that is as large. */
export const LARGEST = 200_000_000

export type Same = Pick<NonNullable<CallInput<'files.list'>['query']>, 'sha256' | 'mark'>
/**
 * - `here`: this area has it, and the list shows it
 * - `there`: another area that the person may see has it
 * - `ours`: a Runtime of ours has written it, and no area of this person knows it, or not any more
 * - `marked`: it says that a model has written words in it, and not one of ours
 * - `unmarked`: it says nothing, which proves nothing
 */
export type Found = { kind: 'here'; same: Same } | { kind: 'there'; area: string; same: Same } | { kind: 'ours' | 'marked' | 'unmarked'; /** So many areas gave no answer. */ unasked: number }

/** What the file is asked for by, the surest first. */
export const waysOf = (sha256: string, mark: FoundMark | null): Same[] => [{ sha256 }, ...(mark?.file ? [{ mark: mark.file }] : [])]

/** So many areas are asked at the same moment. */
const AT_ONCE = 6

/** `has`: whether this area has such a file. `others`: the areas to ask when this one has none. */
export async function whereIs(bytes: Uint8Array, area: string, others: readonly string[], has: (area: string, same: Same) => Promise<boolean>): Promise<Found> {
  const mark = readMark(bytes)
  const ways = waysOf(await sha256Of(bytes), mark)
  for (const same of ways) if (await has(area, same)) return { kind: 'here', same }
  const unasked = new Set<string>()
  for (const same of ways) {
    for (let at = 0; at < others.length; at += AT_ONCE) {
      const some = others.slice(at, at + AT_ONCE)
      // one that cannot be asked now keeps nobody from the others
      const index = (await Promise.all(some.map((one) => has(one, same).catch(() => (unasked.add(one), false))))).indexOf(true)
      if (index >= 0) return { kind: 'there', area: some[index]!, same }
    }
  }
  return { kind: mark === null ? 'unmarked' : mark.file === null ? 'marked' : 'ours', unasked: unasked.size }
}
