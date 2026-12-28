/** LRN-2: uses of skills are counted for twelve months, and kept a little longer than that. */
import type { Db } from '@nexgile/db'

export const SKILL_USE_DAYS = 400
const BATCH = 10_000

export async function forgetSkillUses(db: Db, nowMs: number): Promise<number> {
  const before = new Date(nowMs - SKILL_USE_DAYS * 86_400_000)
  for (let deleted = 0; ; ) {
    const rows = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.skill_uses.forget')`
        delete from spec_skill_uses where ctid = any(array(select ctid from spec_skill_uses where used_at < ${before} limit ${BATCH})) returning 1`,
      { name: 'specs.skill_uses.forget' },
    )
    deleted += rows.length
    if (rows.length < BATCH) return deleted
  }
}
