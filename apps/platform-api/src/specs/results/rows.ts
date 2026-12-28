/**
 * What a number of Results was counted from (SHL-5): the rows of counts.ts for one project and one period, so that the list and the number cannot
 * say different things. What went wrong stands first: what was sent back, what no test proved, what came through.
 *
 * A page is a place in the list and not a row of it (`cursor` is how many came before): a period that is over does not change any more, and in a
 * running one a row is at worst read twice.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { ResultNumberName, ResultRow, ResultRows, ResultWork } from '@nexgile/platform-client'
import type { ResultPeriod } from '@nexgile/shared/specs/project-results'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../work-items/rules.ts'
import { agreedRows, differenceRows, finishedRows, reviewedRows, workRows } from './counts.ts'
import { readReleaseCriteria } from './release-criteria.ts'

const TITLE_CHARS = 300
const TEXT_CHARS = 500

interface Page {
  limit: number
  skip: number
}
type Rows = Pick<ResultRows, 'total' | 'part' | 'items'> & Partial<Pick<ResultRows, 'release' | 'work'>>

function skipOf(cursor: string | undefined): number {
  if (cursor === undefined) return 0
  if (!/^\d{1,7}$/.test(cursor)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return Number(cursor)
}

interface Counts {
  total: number
  part: number
}
/** One page of `rows`, with how many there are of them in all and in `part`. The counts come with a page that has no row, too. */
async function pageOf<R extends object>(tx: OrgTx, name: string, rows: SqlFragment, order: SqlFragment, part: SqlFragment, page: Page): Promise<{ rows: R[] } & Counts> {
  const [found] = await tx.named(name)<Counts & { rows: R[] | null }>`
    with r as materialized (${rows})
    select (select count(*)::int from r) as total, (select (count(*) filter (where ${part}))::int from r) as part,
      (select jsonb_agg(to_jsonb(x) order by x.n) from (select r.*, row_number() over (order by ${order}) as n from r order by n limit ${page.limit} offset ${page.skip}) x) as rows`
  return { rows: found?.rows ?? [], total: found?.total ?? 0, part: found?.part ?? 0 }
}

const iso = (at: string): string => new Date(at).toISOString()
const cut = (text: string, chars = TITLE_CHARS): string => text.slice(0, chars)
const days = (value: number): number => Math.round(value * 1e4) / 1e4

type ItemRow = { id: string; number: number; title: string; at: string; days: number | null; times?: number }
const itemJson = (r: ItemRow): ResultRow => ({ kind: 'item', itemId: r.id, number: r.number, title: cut(r.title), at: iso(r.at), days: r.days === null ? null : days(r.days), times: r.times ?? null })

const READ: Record<ResultNumberName, (tx: OrgTx, projectId: string, period: ResultPeriod, page: Page) => Promise<Rows>> = {
  async agreed(tx, projectId, p, page) {
    const found = await pageOf<{ id: string; slug: string; title: string; at: string; days: number }>(
      tx, 'specs.results.rows_agreed', tx.fragment`select r.id, r.slug, r.title, r.at, r.days from (${agreedRows(tx, uuidArray([projectId]))}) r where r.at >= ${p.start} and r.at < ${p.end}`, tx.fragment`r.at desc, r.id`, tx.fragment`true`, page,
    )
    return { total: found.total, part: null, items: found.rows.map((r) => ({ kind: 'requirements', specId: r.id, slug: r.slug, title: cut(r.title), at: iso(r.at), days: days(r.days) })) }
  },

  async merged(tx, projectId, p, page) {
    const found = await finished(tx, projectId, p, page, 'specs.results.rows_merged', tx.fragment`r.days is not null`)
    return { total: found.total, part: null, items: found.rows.map(itemJson) }
  },

  async sentBack(tx, projectId, p, page) {
    const found = await pageOf<ItemRow>(
      tx, 'specs.results.rows_sent_back',
      tx.fragment`
        select r.id, r.number, r.title, coalesce(max(r.at) filter (where r.back), max(r.at)) as at, null::float8 as days, (count(*) filter (where r.back))::int as times
        from (${reviewedRows(tx, uuidArray([projectId]))}) r where r.at >= ${p.start} and r.at < ${p.end} group by r.id, r.number, r.title`,
      tx.fragment`(r.times > 0) desc, r.at desc, r.id`, tx.fragment`r.times > 0`, page,
    )
    return { total: found.total, part: found.part, items: found.rows.map(itemJson) }
  },

  async tested(tx, projectId, p, page) {
    const [release] = await tx.named('specs.results.last_release')<{ id: string; name: string; frozenAt: Date }>`
      select id, left(name, 200) as name, frozen_at as "frozenAt" from spec_releases
      where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'release' and state = 'frozen' and deleted_at is null and frozen_at >= ${p.start} and frozen_at < ${p.end}
      order by frozen_at desc, id desc limit 1`
    if (!release) return { total: 0, part: 0, items: [] }
    const criteria = await readReleaseCriteria(tx, release.id)
    const inOrder = [...criteria.filter((c) => !c.passed), ...criteria.filter((c) => c.passed)]
    return {
      total: criteria.length,
      part: criteria.filter((c) => c.passed).length,
      items: inOrder.slice(page.skip, page.skip + page.limit).map((c) => ({ kind: 'criterion', specId: c.specId, slug: c.slug, spec: cut(c.spec), criterion: cut(c.criterion, 200), text: cut(c.text, TEXT_CHARS), passed: c.passed })),
      release: { id: release.id, name: release.name, frozenAt: release.frozenAt.toISOString() },
    }
  },

  async differences(tx, projectId, p, page) {
    const found = await pageOf<{ id: string; number: number; question: string; at: string; early: boolean }>(
      tx, 'specs.results.rows_differences',
      tx.fragment`select r.id, r.number, r.question, r.at, r.early from (${differenceRows(tx, uuidArray([projectId]))}) r where r.at >= ${p.start} and r.at < ${p.end}`,
      tx.fragment`r.early, r.at desc, r.id`, tx.fragment`r.early`, page,
    )
    return { total: found.total, part: found.part, items: found.rows.map((r) => ({ kind: 'difference', differenceId: r.id, number: r.number, question: cut(r.question), at: iso(r.at), cameThrough: !r.early })) }
  },

  async cost(tx, projectId, p, page) {
    const found = await finished(tx, projectId, p, page, 'specs.results.rows_cost', tx.fragment`true`)
    const work = await tx.named('specs.results.work_of')<{ work: ResultWork; times: number; usd: number; unknown: number }>`
      select r.work, count(*)::int as times, sum(r.usd)::float8 as usd, (count(*) filter (where r.unknown))::int as unknown
      from (${workRows(tx, uuidArray([projectId]), p.start, p.end)}) r group by r.work order by usd desc, r.work`
    return { total: found.total, part: null, items: found.rows.map((r) => itemJson({ ...r, days: null })), work: work.map((w) => ({ ...w, usd: Math.round(w.usd * 1e4) / 1e4 })) }
  },
}

const finished = (tx: OrgTx, projectId: string, p: ResultPeriod, page: Page, name: string, which: SqlFragment) =>
  pageOf<ItemRow>(
    tx, name,
    tx.fragment`select r.id, r.number, r.title, r.at, r.days from (${finishedRows(tx, uuidArray([projectId]))}) r where r.at >= ${p.start} and r.at < ${p.end} and (r.until is null or r.until >= ${p.end}) and ${which}`,
    tx.fragment`r.at desc, r.id`, tx.fragment`true`, page,
  )

export async function resultRows(tx: OrgTx, projectId: string, number: ResultNumberName, period: ResultPeriod, query: { limit: number; cursor?: string | undefined }): Promise<ResultRows> {
  const page = { limit: query.limit, skip: skipOf(query.cursor) }
  const { release = null, work = [], ...rows } = await READ[number](tx, projectId, period, page)
  const next = page.skip + rows.items.length
  return { ...rows, release, work, nextCursor: rows.items.length > 0 && next < rows.total ? String(next) : null }
}
