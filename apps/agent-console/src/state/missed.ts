/**
 * What a person sent and did not wait for. When the Runtime says no, or does not answer, they are on another page by then, and the page that would say it is gone. So the frame
 * says it, until they close it (`shell/MissedNotices.tsx`). What was done needs no word: the page that they left shows it.
 */
import type { ApiError, Unreachable } from '../api/client.ts'
import type { RouteId } from '../api/routes.ts'

export interface Missed {
  /** The heading of the page on which they sent it, and its address. */
  page: string
  to: string
  what: RouteId
  why: ApiError | Unreachable
}

/** The same mistake comes more than once when a part of a page is loaded by itself, or when somebody presses again: whoever shows them leaves that out. */
export class MissedOnes {
  private list: readonly Missed[] = []
  private readonly listeners = new Set<() => void>()

  readonly get = (): readonly Missed[] => this.list

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** From now on there are only these. */
  readonly set = (list: readonly Missed[]): void => {
    this.list = list
    for (const listener of this.listeners) listener()
  }
}
