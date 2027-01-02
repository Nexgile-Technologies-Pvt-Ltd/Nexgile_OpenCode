/**
 * FDB-3: when a theme was live (`feedback_theme_lives`), one row for each time (docs/specs/feedback.md#when-it-is-live). The
 * newest row counts: without an end the theme is live, one that ended `came_back` says that it was reported again. What
 * makes and ends them is live.ts; whom they tell is tell.ts.
 */
import type { OrgTx } from '@nexgile/db'
import type { Theme, ThemeLiveSource } from '@nexgile/platform-client'
import type { VerdictLiveMark } from '@nexgile/spec-model/feedback-verdict'
import { uuidArray } from './store.ts'

export type LifeEnd = 'came_back' | 'taken_back' | 'undone'

export interface LifeRow {
  id: string
  themeId: string
  liveAt: Date
  source: ThemeLiveSource
  releaseId: string | null
  version: string | null
  markedBy: string | null
  markedByName: string | null
  madeAt: Date
  goesOutAt: Date | null
  subject: string | null
  words: string | null
  toldBy: string | null
  toldByName: string | null
  toldAt: Date | null
  byItself: boolean
  endedAt: Date | null
  ended: LifeEnd | null
  backItemId: string | null
  backItemNumber: number | null
  backAt: Date | null
  backVersion: string | null
}

/** The theme's lives, the newest first. */
export async function livesOf(tx: OrgTx, themeId: string, limit = 1): Promise<LifeRow[]> {
  return tx.named('feedback.lives')<LifeRow>`
    select l.id, l.theme_id as "themeId", l.live_at as "liveAt", l.source, l.release_id as "releaseId", l.version, l.marked_by as "markedBy", m.display_name as "markedByName", l.made_at as "madeAt",
      l.goes_out_at as "goesOutAt", l.subject, l.words, l.told_by as "toldBy", t.display_name as "toldByName", l.told_at as "toldAt", l.by_itself as "byItself",
      l.ended_at as "endedAt", l.ended, l.back_item_id as "backItemId", i.number as "backItemNumber", l.back_at as "backAt", l.back_version as "backVersion"
    from feedback_theme_lives l
    left join users m on m.id = l.marked_by
    left join users t on t.id = l.told_by
    left join feedback_items i on i.org_id = l.org_id and i.id = l.back_item_id
    where l.org_id = ${tx.orgId} and l.theme_id = ${themeId}
    order by l.made_at desc, l.id desc limit ${limit}`
}

/**
 * From when a report says that it is there again. A person names a day, and where they are it may have begun hours before it does in UTC: what is
 * written in those hours counts as well.
 */
export function countsFrom(life: Pick<LifeRow, 'liveAt' | 'madeAt' | 'source'>): number {
  const at = new Date(life.liveAt).getTime()
  return life.source === 'person' ? Math.min(at, new Date(life.madeAt).getTime()) : at
}

/** The theme's life that counts now; null when it is not live. */
export async function currentLife(tx: OrgTx, themeId: string): Promise<LifeRow | null> {
  const [newest] = await livesOf(tx, themeId)
  return newest && newest.endedAt === null ? newest : null
}

/** What a person said by hand, for the verdict: also after it was reported again, and not once somebody took it back. */
export async function liveMark(tx: OrgTx, themeId: string): Promise<VerdictLiveMark | null> {
  const [newest] = await livesOf(tx, themeId)
  if (!newest || newest.source !== 'person' || (newest.ended !== null && newest.ended !== 'came_back')) return null
  return { at: countsFrom(newest), version: newest.version, saidAt: new Date(newest.madeAt).getTime() }
}

/** Of the themes of a list, since when each one is live, or that it came back; without an entry it is neither. */
export async function livesOfList(tx: OrgTx, themeIds: readonly string[]): Promise<Map<string, Pick<Theme, 'liveSince' | 'cameBack'>>> {
  if (themeIds.length === 0) return new Map()
  const rows = await tx.named('feedback.lives_newest')<{ themeId: string; liveAt: Date; ended: LifeEnd | null }>`
    select distinct on (theme_id) theme_id as "themeId", live_at as "liveAt", ended from feedback_theme_lives
    where org_id = ${tx.orgId} and theme_id = any(${uuidArray(themeIds)}::uuid[])
    order by theme_id, made_at desc, id desc`
  return new Map(rows.map((r) => [r.themeId, { liveSince: r.ended === null ? new Date(r.liveAt).toISOString() : null, cameBack: r.ended === 'came_back' }]))
}
