/**
 * The end of what no connection to a system has: the certificate of a bot in a chat program, of a connection to models and of whoever sends events,
 * and what stands in the settings file. The operators of an area read it before the day, and once more when it is over (docs/agents/change-secrets.md).
 */
import type { Clock } from '../contracts/index.ts'
import { END_NOTICE_DAYS, momentOf } from '../ledger/index.ts'
import { getArea, settleTroubles, type Store } from '../store/index.ts'
import { certificatesIn, UnusableKey } from './keys.ts'

/** As the page "Problems" has them. */
export const END_TROUBLES = ['channel.certificate_ends', 'model.certificate_ends', 'event_address.certificate_ends', 'settings.ends_soon'] as const
export type EndTrouble = (typeof END_TROUBLES)[number]

const DAY = 86_400_000
/** Some companies give a certificate for a few days only and renew it by a program. That one is late when only this part of its life is left. */
const LATE_PART = 1 / 3

export interface ThingThatEnds {
  code: EndTrouble
  /** What it belongs to, by its names. */
  about: Record<string, string>
  begin: Date
  end: Date
  /** So many days before, somebody hears of it. Without it, 14. */
  days?: number
  /** `day`: of its end, as the area has it. */
  say(day: string, isOver: boolean): string
}
/** `notLookedAt`: what cannot be read now. Of its end, what was said stays. */
export interface EndsToTell {
  there: readonly ThingThatEnds[]
  notLookedAt?: ReadonlyArray<Pick<ThingThatEnds, 'code' | 'about'>>
}

export const isNearEnd = ({ begin, end, days = END_NOTICE_DAYS }: Pick<ThingThatEnds, 'begin' | 'end' | 'days'>, at: Date): boolean =>
  end.getTime() - at.getTime() < Math.min(days * DAY, (end.getTime() - begin.getTime()) * LATE_PART)

/** From when to when a chain of certificates holds: the first end in it counts, because from then on nobody can follow it to its authority. Null: there is none in this text, or it cannot be read. */
export function spanIn(text: string): { begin: Date; end: Date } | null {
  try {
    const first = certificatesIn(text).reduce((first, one) => (Date.parse(one.validTo) < Date.parse(first.validTo) ? one : first))
    return { begin: new Date(first.validFrom), end: new Date(first.validTo) }
  } catch (error) {
    if (error instanceof UnusableKey) return null
    throw error
  }
}

/** Brings what the operators of an area read to what ends soon now. Several programs may do it at the same moment: each thing is said once. */
export async function tellEnds({ store, clock }: { store: Pick<Store, 'inArea'>; clock: Pick<Clock, 'now'> }, areaId: string, { there, notLookedAt = [] }: EndsToTell): Promise<void> {
  const at = clock.now()
  const near = there.filter((one) => isNearEnd(one, at))
  await store.inArea(areaId, async (tx) => {
    const { timeZone } = (await getArea(tx))!
    for (const code of END_TROUBLES) {
      const news = near.filter((one) => one.code === code).map(({ about, end, say }) => {
        const isOver = end <= at
        return { about: { ...about, state: isOver ? 'ended' : 'ends', until: end.toISOString() }, message: say(momentOf(end, timeZone), isOver) }
      })
      await settleTroubles(tx, code, news, at, { firstWordsStay: true, notLookedAt: notLookedAt.filter((one) => one.code === code).map(({ about }) => about) })
    }
  }, 'secrets.ends')
}
