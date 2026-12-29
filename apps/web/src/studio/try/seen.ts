/** What the page holds of a try (STU-10). Beside the store, so that a test of another program can read what the page makes of it. */
import type { TryResult, TrySaid, TryStep } from '@nexgile/agent-spec/studio-link'
import type { StudioTryFile, StudioTryLook } from '@nexgile/platform-client'

/** What a person says to a try. Its files are those of the page: of one that was handed in, the service knows the rest. */
export type SaidHere = WithFiles<TrySaid>
type WithFiles<T> = T extends { do: 'answer' | 'go_on' } ? Omit<T, 'files'> & { files?: StudioTryFile[] } : T

export interface SaidToTry extends Omit<StudioTryLook['said'][number], 'what'> {
  what: SaidHere
}
export interface SeenTry extends Omit<StudioTryLook, 'steps' | 'said' | 'result' | 'at' | 'more'> {
  /** In the order in which they began. */
  steps: readonly TryStep[]
  said: readonly SaidToTry[]
  result: TryResult | null
  /** False while the rest of its steps is still on its way. */
  isWhole: boolean
  /** The browser's time of the last answer. */
  seenAt: number
}
