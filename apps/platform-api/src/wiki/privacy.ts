/**
 * The wikis of repositories in exports (WIS-3). `tables/repository_wiki*.jsonl` of an organisation holds them with their pages, for the
 * repositories that whoever asked may open at the Git host; `wiki-pages.json` of a person holds the parts of pages that they wrote.
 *
 * The columns are in `EXPORTED_COLUMNS` (privacy/export-tables.ts), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts.
 */
import type { OrgTx } from '@nexgile/db'
import type { PersonAccessDeps } from '../modules/repository-rights/person-access.ts'
import { TABLE_COUNT, type TableFile, writeTableFile } from '../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'
import { openWikis } from './access.ts'
import { WIKI_ORG_COLUMNS } from './export-columns.ts'

export const WIKI_EXPORT_PART = 'repository_wikis'
const MINE_FILE = 'wiki-pages.json'
const PAGE = 500

/** SQL: whether the repository `id` is one of `ids`; every one when it is null. */
const isOpenRepository = (tx: OrgTx, id: ReturnType<OrgTx['fragment']>, ids: readonly string[] | null) =>
  ids === null ? tx.fragment`true` : tx.fragment`${id} = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`

type Row = Record<string, unknown>
const at = (after: Row | null, key = 'id') => (after ? (after[key] as string) : null)

const files = (ids: readonly string[] | null): Record<string, TableFile> => ({
  repository_wikis: {
    columns: WIKI_ORG_COLUMNS.repository_wikis,
    exact: ['commit_sha', 'pr_commit'],
    page: (tx, after, limit) => tx.named('privacy.export_t_repository_wikis')<Row>`
      select t.org_id, t.repository_id, t.is_on, t.is_automatic, t.pace, t.monthly_usd::float8 as monthly_usd, t.audience, t.language, to_jsonb(t.left_out) as left_out, t.model, t.version, t.file, t.folder, t.commit_sha,
        t.checked_at, t.unread, t.pr_number, t.pr_url, t.pr_branch, t.pr_state, t.pr_commit, t.created_by, t.created_at, t.updated_at
      from repository_wikis t where t.org_id = ${tx.orgId} and ${isOpenRepository(tx, tx.fragment`t.repository_id`, ids)} and (${at(after, 'repository_id')}::uuid is null or t.repository_id > ${at(after, 'repository_id')}::uuid)
      order by t.repository_id limit ${limit}`,
  },
  repository_wiki_pages: {
    columns: WIKI_ORG_COLUMNS.repository_wiki_pages,
    exact: ['commit_sha'],
    page: (tx, after, limit) => tx.named('privacy.export_t_repository_wiki_pages')<Row>`
      select t.id, t.org_id, t.repository_id, t.slug, t.parent, t.kind, t.title, t.about, t.position, to_jsonb(t.files) as files, t.commit_sha, t.checked_at, t.written_at, t.version
      from repository_wiki_pages t where t.org_id = ${tx.orgId} and ${isOpenRepository(tx, tx.fragment`t.repository_id`, ids)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  repository_wiki_sections: {
    columns: WIKI_ORG_COLUMNS.repository_wiki_sections,
    exact: ['look_commit'],
    pageRows: 200,
    page: (tx, after, limit) => tx.named('privacy.export_t_repository_wiki_sections')<Row>`
      select t.id, t.org_id, t.page_id, t.position, t.heading, t.body, t.by_hand, t.written_by, t.written_at, t.is_removed, t.look_commit, t.look_at, t.offer
      from repository_wiki_sections t where t.org_id = ${tx.orgId} and ${ofOpenPage(tx, ids)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  repository_wiki_runs: {
    columns: WIKI_ORG_COLUMNS.repository_wiki_runs,
    exact: ['commit_sha'],
    page: (tx, after, limit) => tx.named('privacy.export_t_repository_wiki_runs')<Row>`
      select t.id, t.org_id, t.repository_id, t.kind, t.state, t.problem, t.commit_sha, t.pages, t.written, t.model, t.calls, t.tokens_in::float8 as tokens_in, t.tokens_out::float8 as tokens_out, t.cost_usd::float8 as cost_usd,
        t.requested_by, t.started_at, t.ended_at
      from repository_wiki_runs t where t.org_id = ${tx.orgId} and ${isOpenRepository(tx, tx.fragment`t.repository_id`, ids)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  org_wiki_settings: {
    columns: WIKI_ORG_COLUMNS.org_wiki_settings,
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_org_wiki_settings')<Row>`select org_id, is_automatic, automatic_from, monthly_usd::float8 as monthly_usd, version, updated_by, updated_at from org_wiki_settings where org_id = ${tx.orgId}`,
  },
})

const ofOpenPage = (tx: OrgTx, ids: readonly string[] | null) =>
  ids === null ? tx.fragment`true` : tx.fragment`exists (select 1 from repository_wiki_pages p where p.org_id = t.org_id and p.id = t.page_id and ${isOpenRepository(tx, tx.fragment`p.repository_id`, ids)})`

async function orgPart(ctx: ExportPartContext, git: PersonAccessDeps['git']): Promise<void> {
  const open = await openWikis({ db: ctx.db, git, now: () => ctx.now.getTime() }, ctx.orgId!, ctx.userId)
  for (const [table, file] of Object.entries(files(open))) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
  if (open !== null) ctx.note(WIKI_EXPORT_PART, 'only the wikis of repositories that the person who asked may open on the Git host, as the organisation says')
}

interface Written {
  id: string
  repositoryId: string
  page: string
  title: string
  heading: string
  text: string
  isRemoved: boolean
  at: Date
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('wiki.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'wiki.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    for (let after: string | null = null; ; ) {
      const rows: Written[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('wiki.export_mine')<Written>`
          select s.id, p.repository_id as "repositoryId", p.slug as page, p.title, s.heading, s.body as text, s.is_removed as "isRemoved", s.written_at as at
          from repository_wiki_sections s join repository_wiki_pages p on p.org_id = s.org_id and p.id = s.page_id
          where s.org_id = ${tx.orgId} and s.written_by = ${ctx.userId} and (${after}::uuid is null or s.id > ${after}::uuid) order by s.id limit ${PAGE}`,
        { name: 'wiki.export_mine' },
      )
      mine.push(...rows.map(({ id: _, at: when, ...part }) => ({ orgId, ...part, at: when.toISOString() })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson(MINE_FILE, mine)
  ctx.count('wikiParts', mine.length)
}

let isRegistered = false

/** Adds both parts, once in a process (main.ts, at the start of the worker). */
export function registerWikiExportParts(git: PersonAccessDeps['git']): void {
  if (isRegistered) return
  registerExportPart('org', WIKI_EXPORT_PART, (ctx) => orgPart(ctx, git))
  registerExportPart('personal', WIKI_EXPORT_PART, minePart)
  isRegistered = true
}
