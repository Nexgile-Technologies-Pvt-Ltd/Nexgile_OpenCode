/**
 * What the keys of the settings are needed for (RTM-8, #1643). The keys are never in the database, so nobody sees there what goes with one of them.
 * This says it: to an administrator who changes a key, and to a program that starts.
 */
import { CannotDecrypt, type RuntimeKeys, unwrapCaseKey } from '../record/case-keys.ts'
import { marksOf } from '../record/signing.ts'
import {
  countKeyUses, countKeyUsesBesides, countListsBySigner, deleteKnownKey, findCaseWithKey, type KeyUse, type KeyUseRow, type KnownKey, listAreas, listKnownKeys, listProgramKeys, lockKnownKeys, putKnownKeys, type Store,
} from '../store/index.ts'
import { encryptsWith, firstOf, lackedOfOthers } from './first.ts'

/** What needs a key: something that is encrypted with it or known only with it, or a list of the record that it signed. */
export type KeyNeed = KeyUse | 'signed_list'

export interface KeyInUse {
  /** Null: lists of the record that a key signed which nobody named since. */
  name: string | null
  /**
   * `first`: the first one of the settings, which encrypts what is new. `next`: the first one too, but it encrypts nothing yet, because not every
   * program has it, and until then `still_first` does. `behind`: it opens what is older. `lost`: the settings say that nobody has it.
   * `missing`: the settings do not name it.
   */
  place: 'first' | 'next' | 'still_first' | 'behind' | 'lost' | 'missing'
  /** How much needs it. Nothing: it can go. */
  needs: Partial<Record<KeyNeed, number>>
}

/** What `keys renew` cannot make anew, so it needs its key for good. */
export const STAYS: readonly KeyNeed[] = ['forgotten_action', 'class_print', 'signed_list']

export interface KeysOptions {
  store: Store
  keys: RuntimeKeys
}

/** Every key that the settings name or that something needs, over all areas: first those of the settings, in their order. */
export async function keysInUse({ store, keys }: KeysOptions): Promise<KeyInUse[]> {
  const known = await store.asAdministrator(listKnownKeys, 'keys.known')
  const { rows, lists } = await countNeeds(store)
  const nameOfMark = new Map([...known.flatMap(({ name, mark }): Array<[string, string]> => (mark === null ? [] : [[mark, name]])), ...[...marksOf(keys)].map(([name, mark]): [string, string] => [mark, name])])

  const needs = new Map<string | null, KeyInUse['needs']>()
  const add = (name: string | null, need: KeyNeed, count: number) => {
    const of = needs.get(name) ?? {}
    needs.set(name, { ...of, [need]: (of[need] ?? 0) + count })
  }
  for (const { keyId, use, count } of rows) add(keyId, use, count)
  for (const { keyId, count } of lists) add(nameOfMark.get(keyId) ?? null, 'signed_list', count)

  const [first, current] = [firstOf(keys), encryptsWith([...keys.keys.keys()], known)]
  const named = [...new Set([...keys.keys.keys(), ...(keys.lost ?? [])])]
  const others = [...needs.keys()].filter((name) => name === null || !named.includes(name))
  const placeOf = (name: string | null): KeyInUse['place'] => {
    if (name === first) return current === first ? 'first' : 'next'
    if (name === current) return 'still_first'
    if (name !== null && keys.keys.has(name)) return 'behind'
    return name !== null && keys.lost?.includes(name) ? 'lost' : 'missing'
  }
  return [...named, ...others].map((name) => ({ name, place: placeOf(name), needs: needs.get(name) ?? {} }))
}

async function countNeeds(store: Store): Promise<{ rows: KeyUseRow[]; lists: Array<{ keyId: string; count: number }> }> {
  const { areas, besides } = await store.asAdministrator(async (tx) => ({ areas: await listAreas(tx), besides: await countKeyUsesBesides(tx) }), 'keys.count')
  const [rows, lists] = [[...besides], [] as Array<{ keyId: string; count: number }>]
  // one area after the other: a program that works beside this keeps its connections
  for (const { id } of areas) {
    const found = await store.inArea(id, async (tx) => ({ uses: await countKeyUses(tx), signed: await countListsBySigner(tx) }), 'keys.count')
    rows.push(...found.uses)
    lists.push(...found.signed)
  }
  return { rows, lists }
}

/** `missing`: the settings lack a key that something needs, or with which another program encrypts now. `other`: they have another key under its name. */
export type KeyProblem = { kind: 'missing'; name: string; needs: KeyInUse['needs'] } | { kind: 'other'; name: string }

/**
 * Whether the settings have the keys that the database rests on. Without problems, it notes the keys of the settings, before anything is
 * encrypted with them, and `keys.current` is the one that encrypts from here on. The database is asked what needs a key only when one is not in
 * the settings any more, so a start does not get slower with it.
 */
export async function checkKeys(options: KeysOptions): Promise<KeyProblem[]> {
  const { store, keys } = options
  const marks = marksOf(keys)
  const known = await knownKeys(store)
  const problems: KeyProblem[] = []

  for (const { name, mark } of known) {
    const own = marks.get(name)
    if (own !== undefined && !(mark === null ? await opens(store, keys, name) : mark === own)) problems.push({ kind: 'other', name })
  }

  const gone = known.filter(({ name }) => !marks.has(name) && !keys.lost?.includes(name))
  if (gone.length > 0) {
    const inUse = await keysInUse(options)
    const ofOthers = lackedOfOthers(keys, known, await store.asAdministrator(listProgramKeys, 'keys.programs'))
    for (const { name } of gone) {
      const needs = inUse.find((one) => one.name === name)?.needs ?? {}
      if (Object.keys(needs).length > 0 || ofOthers.includes(name)) problems.push({ kind: 'missing', name, needs })
      else await letGo(store, name)
    }
  }
  if (problems.length > 0) return problems

  const noted = [...marks].map(([name, mark]) => ({ name, mark, isInUse: known.some((one) => one.name === name && one.isInUse) }))
  await store.asAdministrator((tx) => putKnownKeys(tx, noted), 'keys.note')
  keys.current = encryptsWith([...keys.keys.keys()], noted)
  return []
}

/** Takes a key that nothing needs from the list, unless a program that works now has it. */
const letGo = (store: Store, name: string): Promise<void> => store.asAdministrator(async (tx) => {
  await lockKnownKeys(tx)
  if (!(await listProgramKeys(tx)).some(({ keys }) => keys?.includes(name))) await deleteKnownKey(tx, name)
}, 'keys.let_go')

/** The keys that the database has seen. One from before it kept a list of those in use is asked once what it needs. */
async function knownKeys(store: Store): Promise<KnownKey[]> {
  const known = await store.asAdministrator(listKnownKeys, 'keys.known')
  if (known.some(({ isInUse }) => isInUse)) return known
  const needed = new Set((await countNeeds(store)).rows.map(({ keyId }) => keyId))
  return [...known.map((one) => ({ ...one, isInUse: needed.has(one.name) })), ...[...needed].filter((name) => !known.some((one) => one.name === name)).map((name) => ({ name, mark: null, isInUse: true }))]
}

/** Whether the key of the settings opens what one of its name encrypted, by the key of one case. True when there is none. */
async function opens(store: Store, keys: RuntimeKeys, name: string): Promise<boolean> {
  for (const { id: areaId } of await store.asAdministrator(listAreas, 'keys.areas')) {
    const one = await store.inArea(areaId, (tx) => findCaseWithKey(tx, name), 'keys.try')
    if (!one) continue
    try {
      unwrapCaseKey(keys, { areaId, caseId: one.caseId }, one.key)
      return true
    } catch (err) {
      if (err instanceof CannotDecrypt) return false
      throw err
    }
  }
  return true
}
