/**
 * The list of an organisation's releases, as its connected Runtimes get it (STU-12). It is a state and no message: a Runtime says which
 * list it has, by its digest, and gets the whole one when it is another. So nothing is lost while either side is away.
 *
 * The releases themselves are in `../releases` (STU-8), which fills in `ReleaseList`.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioLinkRelease, StudioLinkSigningKey } from '@nexgile/agent-spec/studio-link'
import { digestOf } from '../../signed-link/signatures.ts'
import { tellAllRuntimes } from './orders.ts'

export interface ReleaseList {
  /** The releases of the organisation for one of its Runtimes, also those that were taken back, always in the same order and at most as many as a Runtime takes. */
  list(tx: OrgTx, runtimeId: string): Promise<StudioLinkRelease[]>
  /** The keys that sign the organisation's releases or did, the one that signs now first: a Runtime shows them to whoever decides there which it trusts (FIN-6). */
  keys(tx: OrgTx): Promise<StudioLinkSigningKey[]>
  /** A text that is another one as soon as the list or the keys are others. Each open question of a Runtime asks for it every two seconds, so it has to cost little. */
  mark(tx: OrgTx, runtimeId: string): Promise<string>
  /** The file of a release that this Runtime has in its list, by the digest of its package; null when there is none. */
  file(tx: OrgTx, runtimeId: string, digest: string): Promise<Uint8Array | null>
}

/** For a service without releases, such as one in a test. */
export const NO_RELEASES: ReleaseList = { list: async () => [], keys: async () => [], mark: async () => '', file: async () => null }

export const digestOfList = (releases: readonly StudioLinkRelease[], keys: readonly StudioLinkSigningKey[]): string => digestOf(JSON.stringify([releases, keys]))

/** Call it in the transaction that published a release or took one back, or that set another key: every connected Runtime gets the new list at once. */
export const releasesChanged = (tx: OrgTx): Promise<void> => tellAllRuntimes(tx)
