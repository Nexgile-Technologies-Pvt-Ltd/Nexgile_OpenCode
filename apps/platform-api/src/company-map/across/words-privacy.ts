/**
 * USE-1 (#2465) in exports: what words with several meanings mean for a person, in `map-words.json`, for them alone. An organisation gets nothing of it: a choice says what one person means, and
 * which entry it is stands in the map.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const MAP_WORDS_EXPORT_PART = 'company-map-words'

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('map_words.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'map_words.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    // as many as are kept of a person (chosen.ts)
    const rows = await ctx.db.withOrg(orgId, (tx) => tx.named('map_words.export_mine')<Record<string, unknown>>`
      select org_id, id, person_id, word, said, means, chosen_at from company_map_word_choices where org_id = ${tx.orgId} and person_id = ${ctx.userId} order by id`, { name: 'map_words.export_mine', userId: ctx.userId })
    mine.push(...rows.map((row) => ({ ...row })))
  }
  ctx.archive.addRedactedJson('map-words.json', mine)
  ctx.count('mapWords', mine.length)
}

let isRegistered = false

/** Adds the part, once in a process (main.ts, at the start of the worker). */
export function registerMapWordsExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', MAP_WORDS_EXPORT_PART, minePart)
  isRegistered = true
}
