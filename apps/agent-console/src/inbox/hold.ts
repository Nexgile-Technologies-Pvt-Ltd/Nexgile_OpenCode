/** What somebody has decided goes into the bar over every page until it counts. */
import { serverNow } from '@nexgile/ui/server-clock'
import type { HeldAnswer, HeldAnswers } from '../state/held.ts'

/** `countsAt`: as the Runtime said it. */
export function hold(held: HeldAnswers, { countsAt, ...one }: Omit<HeldAnswer, 'until' | 'longMs'> & { countsAt: string }): void {
  const until = Date.parse(countsAt)
  held.add({ ...one, until, longMs: Math.max(until - serverNow(), 1000) })
}
