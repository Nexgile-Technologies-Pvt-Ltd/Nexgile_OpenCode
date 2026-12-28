/**
 * The list of an organisation's releases, as its connected Runtimes get it (STU-12). It is a state and no message: a Runtime says which
 * list it has, by its digest, and gets the whole one when it is another. So nothing is lost while either side is away.
 *
 * The releases themselves are in `../releases` (STU-8), which fills in `ReleaseList`.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioLinkRelease } from '@nexgile/agent-spec/studio-link'
import { digestOf } from '../../signed-link/signatures.ts'
import { tellAllRuntimes } from './orders.ts'

export interface ReleaseList {
  /** The releases of the organisation for one of its Runtimes, also those that were taken back, always in the same order and at most as many as a Runtime takes. */
  list(tx: OrgTx, runtimeId: string): Promise<StudioLinkRelease[]>
  /** A text that is another one as soon as the list is another one. Each open question of a Runtime asks for it every two seconds, so it has to cost little. */
  mark(tx: OrgTx, runtimeId: string): Promise<string>
  /** The file of a release that this Runtime has in its list, by the digest of its package; null when there is none. */
  file(tx: OrgTx, runtimeId: string, digest: string): Promise<Uint8Array | null>
}

/** For a service without releases, such as one in a test. */
export const NO_RELEASES: ReleaseList = { list: async () => [], mark: async () => '', file: async () => null }

export const digestOfList = (releases: readonly StudioLinkRelease[]): string => digestOf(JSON.stringify(releases))

/** Call it in the transaction that published a release or took one back: every connected Runtime gets the new list at once. */
export const releasesChanged = (tx: OrgTx): Promise<void> => tellAllRuntimes(tx)
