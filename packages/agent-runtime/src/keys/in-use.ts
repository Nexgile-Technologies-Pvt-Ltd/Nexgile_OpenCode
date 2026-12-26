/**
 * What the keys of the settings are needed for (RTM-8, #1643). The keys are never in the database, so nobody sees there what goes with one of them.
 * This says it: to an administrator who changes a key, and to a program that starts.
 */
import { CannotDecrypt, type RuntimeKeys, unwrapCaseKey } from '../record/case-keys.ts'
import { marksOf } from '../record/signing.ts'
import {
  countKeyUses, countKeyUsesBesides, countListsBySigner, deleteKnownKey, findCaseWithKey, type KeyUse, type KeyUseRow, type KnownKey, listAreas, listKnownKeys, putKnownKeys, type Store,
} from '../store/index.ts'

/** What needs a key: something that is encrypted with it or known only with it, or a list of the record that it signed. */
export type KeyNeed = KeyUse | 'signed_list'

export interface KeyInUse {
  /** Null: lists of the record that a key signed which nobody named since. */
  name: string | null
  /** `first`: it encrypts what is new. `behind`: it opens what is older. `lost`: the settings say that nobody has it. `missing`: the settings do not name it. */
  place: 'first' | 'behind' | 'lost' | 'missing'
  /** How much needs it. Nothing: it can go. */
  needs: Partial<Record<KeyNeed, number>>
}

/** What `keys renew` cannot make anew, so it needs its key for good. */
export const STAYS: readonly KeyNeed[] = ['forgotten_action', 'signed_list']

export interface KeysOptions {
  store: Store
  keys: RuntimeKeys
  /** The names of the keys of which the settings say that nobody has them any more. */
  lost: readonly string[]
}

/** Every key that the settings name or that something needs, over all areas: first those of the settings, in their order. */
export async function keysInUse({ store, keys, lost }: KeysOptions): Promise<KeyInUse[]> {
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

  const named = [...new Set([keys.current, ...keys.keys.keys(), ...lost])]
  const others = [...needs.keys()].filter((name) => name === null || !named.includes(name))
  const placeOf = (name: string | null): KeyInUse['place'] => (name === keys.current ? 'first' : name !== null && keys.keys.has(name) ? 'behind' : name !== null && lost.includes(name) ? 'lost' : 'missing')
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

/** `missing`: the settings lack a key that something needs. `other`: they have another key under its name. */
export type KeyProblem = { kind: 'missing'; name: string; needs: KeyInUse['needs'] } | { kind: 'other'; name: string }

/**
 * Whether the settings have the keys that the database rests on. Without problems, it notes the keys of the settings, before anything is
 * encrypted with them. The database is asked what needs a key only when one is not in the settings any more, so a start does not get slower with it.
 */
export async function checkKeys(options: KeysOptions): Promise<KeyProblem[]> {
  const { store, keys, lost } = options
  const marks = marksOf(keys)
  const known = await knownKeys(store)
  const problems: KeyProblem[] = []

  for (const { name, mark } of known) {
    const own = marks.get(name)
    if (own !== undefined && !(mark === null ? await opens(store, keys, name) : mark === own)) problems.push({ kind: 'other', name })
  }

  const gone = known.map(({ name }) => name).filter((name) => !marks.has(name) && !lost.includes(name))
  if (gone.length > 0) {
    const inUse = await keysInUse(options)
    for (const name of gone) {
      const needs = inUse.find((one) => one.name === name)?.needs ?? {}
      if (Object.keys(needs).length > 0) problems.push({ kind: 'missing', name, needs })
      else await store.asAdministrator((tx) => deleteKnownKey(tx, name), 'keys.let_go')
    }
  }

  if (problems.length === 0) await store.asAdministrator((tx) => putKnownKeys(tx, [...marks].map(([name, mark]) => ({ name, mark }))), 'keys.note')
  return problems
}

/** The keys that the database has seen. A database from before there was a list of them is asked once what it needs. */
async function knownKeys(store: Store): Promise<KnownKey[]> {
  const known = await store.asAdministrator(listKnownKeys, 'keys.known')
  if (known.length > 0) return known
  const names = new Set((await countNeeds(store)).rows.map(({ keyId }) => keyId))
  return [...names].map((name) => ({ name, mark: null }))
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
