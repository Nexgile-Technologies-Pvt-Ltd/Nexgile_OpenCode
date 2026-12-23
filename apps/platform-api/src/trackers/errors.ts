/** JSY-1.1 (#1087): why reading a tracker cannot go on, besides what is wrong with its connection (`ConnectionProblem`). */
import type { TRACKER_PROBLEMS } from '@nexgile/platform-client'

export type TrackerErrorCode = (typeof TRACKER_PROBLEMS)[number]

export class TrackerError extends Error {
  override readonly name = 'TrackerError'
  constructor(readonly code: TrackerErrorCode) {
    super(`tracker: ${code}`)
  }
}
