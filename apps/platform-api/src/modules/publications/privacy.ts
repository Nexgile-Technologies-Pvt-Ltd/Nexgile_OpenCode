/**
 * SHW-3 in a person's own export, `published-pages.json`: the creations that they published in each of their organisations, and what they wrote into published
 * pages. The columns are `EXPORTED_COLUMNS.personal`.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const PUBLISHED_PAGES_EXPORT_PART = 'published_pages'

export async function publishedPagesPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('publications.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'publications.export_orgs' },
  )
  const pages: object[] = []
  const written: object[] = []
  for (const { id } of orgs) {
    await ctx.db.withOrg(id, async (tx) => {
      pages.push(...(await tx.named('publications.export_pages')<object>`
        select org_id, id, title, type, audience, version, created_at, published_at, expires_at, ended_at from publications where org_id = ${tx.orgId} and created_by = ${ctx.userId} order by created_at, id`))
      written.push(...(await tx.named('publications.export_rows')<object>`
        select org_id, publication_id, collection, id, data, updated_at from publication_rows where org_id = ${tx.orgId} and user_id = ${ctx.userId} and data is not null order by updated_at, publication_id, id`))
    }, { name: 'publications.export', userId: ctx.userId })
  }
  ctx.archive.addRedactedJson('published-pages.json', { pages, written })
  ctx.count(PUBLISHED_PAGES_EXPORT_PART, pages.length + written.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerPublishedPagesExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', PUBLISHED_PAGES_EXPORT_PART, publishedPagesPart)
  isRegistered = true
}
