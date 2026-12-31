/** How a source hears of what is new in its system, for people (KNW-7). */
import { placeOfNotices } from '@nexgile/document-systems/notices'
import type { NewsNow, SourceRow } from '../store/index.ts'
import { NOTICES_AT, renewsAt } from './news.ts'
import { systemOf } from './there.ts'

/**
 * - `arrive`: the system sends notices.
 * - `asked`: it was asked for them just now, and nobody knows yet whether they arrive.
 * - `looks`: it sends none, so it is asked every few minutes. `why` says why.
 * - `off`: nobody asks it between two readings.
 */
export type NewsState = 'arrive' | 'asked' | 'looks' | 'off'

export interface SourceNewsView {
  state: NewsState
  why: string | null
  /** A word of the system, or what is wrong with the connection. */
  aboutWhy: string | null
  /** The one address of this Runtime that the system has to reach. Null: it sends no notices for this place. */
  address: string | null
  /** Of the notices, or since none arrive. */
  since: Date | null
  /** The last notice. */
  noticeAt: Date | null
  /** When they are renewed by themselves. */
  renewsAt: Date | null
  /** Notices with the right proof, those without it, and those that were here before. Several sources in one library have the same ones. */
  taken: number
  refused: number
  repeated: number
  /** When somebody has asked whether something is new, and when somebody does so next. Null: when a notice comes. */
  lookedAt: Date | null
  lookAt: Date | null
  /** When somebody has seen last that others may read something now. */
  rightsAt: Date | null
}

export function newsView({ kind, settings, pausedAt, atOnce, repeats }: Pick<SourceRow, 'kind' | 'settings' | 'pausedAt' | 'atOnce' | 'repeats'>, news: NewsNow | undefined, origin: string | null): SourceNewsView {
  const place = placeOfNotices(kind, systemOf(settings).settings)
  const watch = news?.watch ?? null
  // nobody has looked at these settings yet, and what they say is clear
  const why = pausedAt !== null ? 'paused' : !atOnce || repeats === null ? 'off' : place === null ? 'no_notices' : (watch?.why ?? (watch ? null : (news?.why ?? null)))
  const state: NewsState = why === 'paused' || why === 'off' ? 'off' : why === 'no_notices' || why === 'no_address' ? 'looks' : watch === null ? 'asked' : watch.state === 'none' ? 'looks' : watch.state
  const { endsAt = null, askedAt = null } = watch ?? {}
  return {
    state, why, aboutWhy: watch?.aboutWhy ?? null, address: place === null || origin === null ? null : `${origin}${NOTICES_AT[kind as keyof typeof NOTICES_AT]}`,
    since: watch?.since ?? null, noticeAt: watch?.lastAt ?? null, renewsAt: state === 'arrive' && endsAt !== null && askedAt !== null ? renewsAt({ askedAt, endsAt }) : null,
    taken: watch?.taken ?? 0, refused: watch?.refused ?? 0, repeated: watch?.repeated ?? 0, lookedAt: news?.lookedAt ?? null, lookAt: state === 'off' ? null : (news?.lookAt ?? null), rightsAt: news?.rightsAt ?? null,
  }
}
