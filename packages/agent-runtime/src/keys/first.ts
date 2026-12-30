/**
 * Which key encrypts (RTM-8, #1643). In a rollout, programs with the settings of before and after a change work side by side for some minutes. Would
 * the new first key encrypt at once, then the older programs could not open what they find: cases would fail for good, and an action of a forgotten
 * case could be done a second time. So a new key only opens at first, and encrypts when every program that works has it. Nobody has to do anything
 * for that.
 */
import type { RuntimeKeys } from '../record/case-keys.ts'
import { marksOf } from '../record/signing.ts'
import { type AdminTx, type KnownKey, listKnownKeys, listProgramKeys, lockKnownKeys, putKnownKeys, type Store } from '../store/index.ts'

/** The first key of the settings. `current` is the one that encrypts now. */
export const firstOf = ({ keys }: Pick<RuntimeKeys, 'keys'>): string => keys.keys().next().value!

/** With which of its keys a program encrypts: the first one that is in use already. The very first one of an installation waits for nobody. */
export const encryptsWith = (names: readonly string[], known: readonly KnownKey[]): string => names.find((name) => known.some((one) => one.name === name && one.isInUse)) ?? names[0]!

export interface Program {
  program: string
  keys: string[] | null
}
/** The keys that these settings lack, and with which another program encrypts now. */
export const lackedOfOthers = ({ keys, lost = [] }: RuntimeKeys, known: readonly KnownKey[], programs: readonly Program[]): string[] => [
  ...new Set(programs.flatMap(({ keys: names }) => (names?.length ? [encryptsWith(names, known)] : [])).filter((name) => !keys.has(name) && !lost.includes(name))),
]
export const programsWithout = (name: string, programs: readonly Program[]): string[] => programs.filter(({ keys }) => !keys?.includes(name)).map(({ program }) => program)

/**
 * `ready`: the first key of the settings encrypts from now on. `waits`: these programs lack it, or do not say which ones they have, and until they
 * are gone an older one encrypts. `lacks`: the settings lack keys with which another program encrypts by now, so this one must not go on.
 */
export type FirstKey = { kind: 'ready'; isNew: boolean } | { kind: 'waits'; programs: string[] } | { kind: 'lacks'; names: string[] }

/** `onNew`: in the transaction in which another key begins to encrypt, with the name of the one before. */
interface TakingFirst {
  store: Store
  keys: RuntimeKeys
  onNew?(tx: AdminTx, names: { key: string; before: string }): Promise<void>
}

/** Lets the first key of the settings encrypt when every program has it. A program asks this once the others can see its own keys: then none of two that start at the same moment can miss the other. */
export async function takeFirstKey({ store, keys, onNew }: TakingFirst): Promise<FirstKey> {
  const first = firstOf(keys)
  const { found, current } = await store.asAdministrator(async (tx): Promise<{ found: FirstKey; current: string }> => {
    await lockKnownKeys(tx)
    const [known, programs] = [await listKnownKeys(tx), await listProgramKeys(tx)]
    const current = encryptsWith([...keys.keys.keys()], known)
    const names = lackedOfOthers(keys, known, programs)
    if (names.length > 0) return { found: { kind: 'lacks', names }, current }
    if (known.some(({ name, isInUse }) => name === first && isInUse)) return { found: { kind: 'ready', isNew: keys.current !== first }, current: first }
    const without = programsWithout(first, programs)
    if (without.length > 0) return { found: { kind: 'waits', programs: without }, current }
    await putKnownKeys(tx, [{ name: first, mark: marksOf(keys).get(first)!, isInUse: true }])
    // the very first one of an installation takes the place of none
    if (known.some(({ isInUse }) => isInUse)) await onNew?.(tx, { key: first, before: current })
    return { found: { kind: 'ready', isNew: true }, current: first }
  }, 'keys.first')
  keys.current = current
  return found
}

/** For a command that encrypts something beside the programs: with the key that they use. */
export async function useKeyOfPrograms(store: Store, keys: RuntimeKeys): Promise<void> {
  keys.current = encryptsWith([...keys.keys.keys()], await store.asAdministrator(listKnownKeys, 'keys.known'))
}
