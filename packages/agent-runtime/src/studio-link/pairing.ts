/** How this Runtime is known in Studio (STU-12). The key is made here and never leaves the database, where it lies encrypted. */
import type { StudioLinkPaired } from '@nexgile/agent-spec/studio-link'
import type { Clock } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { openSecret, sealSecret } from '../secrets/index.ts'
import { addStudioLink, type AdminTx, deleteStudioLink, getStudioLink, type Store, type StudioLinkRow } from '../store/index.ts'
import { newStudioKey, pairWithStudio, StudioClient } from './client.ts'

export interface PairingOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  fetch: Fetch
  /** Of Studio, as the settings say. Nothing goes to another one. */
  address: string
}

export type PairResult = { kind: 'paired'; link: StudioLinkPaired } | { kind: 'there_is_one'; link: Pick<StudioLinkRow, 'name' | 'organization'> }

/** One that Studio does not know any more is no pairing, also when another program took its place there: a new code replaces it without another word. */
const isOver = ({ refused }: StudioLinkRow): boolean => refused === 'runtime_unknown' || refused === 'signature_invalid'

/** What else is done in the transaction that connects or leaves, such as the line for the record. */
export type AlsoOfLink = (tx: AdminTx, link: Pick<StudioLinkRow, 'name' | 'organization'>) => Promise<void>

/** Pairs this Runtime. Rejects with `StudioRefused` (`code_invalid`) or `StudioAway`. */
export async function pairRuntime({ store, clock, keys, fetch, address }: PairingOptions, { code, version, by, also }: { code: string; version: string; by: string; also?: AlsoOfLink }): Promise<PairResult> {
  const before = await store.asAdministrator(getStudioLink, 'studio.link')
  if (before && !isOver(before)) return { kind: 'there_is_one', link: before }
  const key = newStudioKey()
  const link = await pairWithStudio({ fetch, address }, { code, publicKey: key.publicKey, version })
  const { ciphertext, keyId } = sealSecret(keys, ['studio', link.runtimeId], key.privateKey)
  return store.asAdministrator(async (tx): Promise<PairResult> => {
    if (before) await deleteStudioLink(tx, before.publicKey)
    if (await addStudioLink(tx, { ...link, publicKey: key.publicKey, privateKey: ciphertext, keyId, pairedBy: by, pairedAt: clock.now() })) {
      await also?.(tx, link)
      return { kind: 'paired', link }
    }
    // somebody else was quicker with a code of their own
    return { kind: 'there_is_one', link: (await getStudioLink(tx))! }
  }, 'studio.pair')
}

/** Forgets the key. Nobody is told: whoever wants Studio to know takes the key back there. */
export async function leaveStudio(store: Store, also?: AlsoOfLink): Promise<StudioLinkRow | null> {
  return store.asAdministrator(async (tx) => {
    const link = await getStudioLink(tx)
    // null as well when somebody else did it in this moment
    if (!link || !(await deleteStudioLink(tx, link.publicKey))) return null
    await also?.(tx, link)
    return link
  }, 'studio.leave')
}

/** What speaks for this pairing. Throws `SecretUnreadable` when the key of the settings is another one. */
export function clientOf({ keys, clock, fetch, address }: Omit<PairingOptions, 'store'>, link: StudioLinkRow): StudioClient {
  return new StudioClient({
    address, fetch, clock, runtimeId: link.runtimeId, clockBehindMs: link.clockBehindMs,
    key: { publicKey: link.publicKey, privateKey: openSecret(keys, ['studio', link.runtimeId], { ciphertext: link.privateKey, keyId: link.keyId }) },
  })
}
