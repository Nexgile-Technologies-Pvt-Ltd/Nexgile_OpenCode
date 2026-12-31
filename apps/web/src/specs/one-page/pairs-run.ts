/**
 * DPH-7: joining features with their second pages, or taking that back, one after the other (`PairsDialog.tsx`), without React.
 *
 * Each is a call of its own: what is done is done, also when the page is closed in the middle, and pressing again goes on with the others. What
 * the server refuses for one of them (somebody works in it) does not keep the others back; what is wrong with all of them (no connection, no
 * right any more) ends the run.
 */
import { codeOf, detailsOf, statusOf } from '../../shell/errors'
import { PAIR_REASONS, type PairReason } from '@nexgile/platform-client'

/** What the server says beside the reasons of a pair that the list knows. */
export const REFUSED_MEANWHILE = ['not_a_pair', 'being_written', 'taking_back', 'too_late', 'slug_taken'] as const
export type RefusedMeanwhile = (typeof REFUSED_MEANWHILE)[number]
export type Refused = { reasons: PairReason[] } | { meanwhile: RefusedMeanwhile }

const isReason = (reason: unknown): reason is PairReason['reason'] => (PAIR_REASONS as readonly unknown[]).includes(reason)
const isMeanwhile = (reason: unknown): reason is RefusedMeanwhile => (REFUSED_MEANWHILE as readonly unknown[]).includes(reason)

/** Why this one was refused; null: the answer is not about this one alone. */
export function refusedFor(error: unknown): Refused | null {
  if (codeOf(error) !== 'conflict' && statusOf(error) !== 409) return null
  const { reason, reasons } = detailsOf(error)
  const known = Array.isArray(reasons) ? reasons.filter((one): one is PairReason => typeof one === 'object' && one !== null && isReason((one as { reason?: unknown }).reason)) : []
  if (known.length > 0) return { reasons: known }
  if (isReason(reason)) return { reasons: [{ reason }] }
  return isMeanwhile(reason) ? { meanwhile: reason } : null
}

export interface RunSteps {
  /** The next one begins. */
  onStart(id: string): void
  onDone(id: string): void
  onRefused(id: string, why: Refused): void
  isStopped(): boolean
}

/** Null: every one was tried, or somebody stopped it. Else what ended it. */
export async function runEach(ids: readonly string[], call: (id: string) => Promise<unknown>, { onStart, onDone, onRefused, isStopped }: RunSteps): Promise<{ error: unknown } | null> {
  for (const id of ids) {
    if (isStopped()) return null
    onStart(id)
    try {
      await call(id)
    } catch (error) {
      const why = refusedFor(error)
      if (!why) return { error }
      onRefused(id, why)
      continue
    }
    onDone(id)
  }
  return null
}
