/**
 * WHL-7: the other pages of the product that a page is held against (docs/specs/checks.md#is-it-complete). Several agents write the pages of one product at
 * the same time, and each knows the others by their names alone: so one page says that every invoice goes on at once, and another one that the second of two
 * equal ones waits.
 *
 * - **Which ones:** those that name the page or that it names (a link is a name), and those that stand at the same place of the tree. The nearest first, and
 *   only as many as a reader can hold beside the page.
 * - **From where:** the other pages of the same check, those that the run wrote and nobody took over yet, and the features of the project.
 * - **What of them:** their requirements, no text around them.
 */
import type { OrgTx } from '@nexgile/db'
import { depthPageParts } from '@nexgile/spec-model/depth-page'
import type { ShownSource } from '@nexgile/spec-model/depth-shown'
import type { PageNow } from './check-course.ts'
import type { CheckedSource, DepthCheckRow } from './check-store.ts'

/** Pages beside one page, and characters of them together. */
const BESIDE = 6
const BESIDE_CHARS = 24_000
/** Rows of the database for one page, before the nearest are chosen. */
const CANDIDATES = 30
/** A shorter name ("List") stands in too many texts to say anything. */
const NAME_CHARS = 6

export interface PageBeside {
  /** One of its own, so that a page that touches two of a check is shown once. */
  id: string
  title: string
  kind: PageNow['kind']
  markdown: string
  /** It stands below the same feature, or directly above or below this one. */
  isNear: boolean
}

const names = (text: string, title: string): boolean => title.length >= NAME_CHARS && text.toLocaleLowerCase('en').includes(title.toLocaleLowerCase('en'))

/** The pages that touch this one, the nearest first; what neither names it nor stands beside it is not among them. */
export function pagesThatTouch(page: Pick<PageNow, 'title' | 'markdown'>, others: readonly PageBeside[]): PageBeside[] {
  const near = (o: PageBeside): number => (names(page.markdown, o.title) ? 2 : 0) + (names(o.markdown, page.title) ? 2 : 0) + (o.isNear ? 1 : 0)
  return others.map((o) => ({ o, n: near(o) })).filter(({ n }) => n > 0).sort((a, b) => b.n - a.n).map(({ o }) => o)
}

/** The requirements of a page as another one is held against them. '' for a page without any. */
export function requirementsText(page: Pick<PageNow, 'kind' | 'markdown'>): string {
  return depthPageParts(page.markdown, page.kind).requirements.flatMap((r) => (r.criteria.length === 0 ? [] : [[r.title || r.anchor, ...r.criteria.map((c) => `- ${c.text}`)].join('\n')])).join('\n\n')
}

/** What of them a reader holds beside the page: whole pages, as long as they fit. */
export function fitting(pages: readonly PageBeside[]): Array<{ id: string; title: string; text: string }> {
  let room = BESIDE_CHARS
  const out: Array<{ id: string; title: string; text: string }> = []
  for (const p of pages) {
    if (out.length === BESIDE) break
    const text = requirementsText(p)
    if (text === '' || text.length > room) continue
    room -= text.length
    out.push({ id: p.id, title: p.title, text })
  }
  return out
}

/** A page beside others, with the pages of the check that it is shown to. */
export type SourceBeside = ShownSource & { isBeside: true; of: ReadonlySet<string> }

/** The pages beside those of a check, each once, as sources behind `sources`: a finding names them in the same way. */
export async function besideOf(tx: OrgTx, check: Pick<DepthCheckRow, 'projectId' | 'runId' | 'messageId' | 'pages'>, pages: readonly PageNow[], sources: readonly CheckedSource[]): Promise<{ shown: SourceBeside[]; kept: CheckedSource[] }> {
  const byId = new Map<string, { title: string; text: string; of: Set<string> }>()
  for (const page of pages) {
    const own = pages.filter((p) => p !== page).map((p): PageBeside => ({ id: p.key, title: p.title, kind: p.kind, markdown: p.markdown, isNear: true }))
    const here = new Set(check.pages.map((p) => p.documentId))
    const others = [...(await pagesOfRun(tx, check, page)), ...(await featuresOf(tx, check.projectId, page)).filter((o) => !here.has(o.id))]
    for (const { id, title, text } of fitting(pagesThatTouch(page, [...own, ...others]))) {
      const one = byId.get(id) ?? { title, text, of: new Set() }
      one.of.add(page.key)
      byId.set(id, one)
    }
  }
  const taken = new Set(sources.map((s) => s.name))
  const all = [...byId.values()].map(({ title, text, of }, i) => {
    let name = title
    while (taken.has(name)) name += ' (page)'
    taken.add(name)
    return { key: `S${sources.length + i + 1}`, name, kind: 'page' as const, date: null, text, isBeside: true as const, of }
  })
  return { shown: all, kept: all.map(({ name, kind }) => ({ name, kind, fileId: null })) }
}

/** What the other answers of the run wrote until now and nobody took over: the pages that name this one or that it names, and those beside it in the tree. */
async function pagesOfRun(tx: OrgTx, { runId, messageId }: Pick<DepthCheckRow, 'runId' | 'messageId'>, page: PageNow): Promise<PageBeside[]> {
  if (runId === null || messageId === null) return []
  return tx.named('specs.depth_check.beside_run')<PageBeside>`
    with own as (select f.id, f.parent_id from recovery_documents d join recovery_features f on f.org_id = d.org_id and f.id = d.feature_id where d.org_id = ${tx.orgId} and d.run_id = ${runId} and d.message_id = ${messageId} and d.proposal_id = ${page.key} limit 1)
    select x.* from (
      select d.id, d.title, 'feature' as kind, p.proposal ->> 'markdown' as markdown, coalesce(f.parent_id = own.parent_id or f.parent_id = own.id or f.id = own.parent_id, false) as "isNear", d.created_at as at
      from recovery_documents d
        join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
        join lateral (select e as proposal from jsonb_array_elements(case when jsonb_typeof(m.proposals) = 'array' then m.proposals else '[]'::jsonb end) e where e ->> 'id' = d.proposal_id limit 1) p on true
        left join recovery_features f on f.org_id = d.org_id and f.id = d.feature_id left join own on true
      where d.org_id = ${tx.orgId} and d.run_id = ${runId} and d.kind = 'feature' and d.document_id is null and d.message_id <> ${messageId}) x
    where x."isNear" or strpos(lower(${page.markdown}), lower(x.title)) > 0 or strpos(lower(x.markdown), lower(${page.title})) > 0
    order by x."isNear" desc, x.at, x.id limit ${CANDIDATES}`
}

/** The features of the project that name this one or that it names. */
async function featuresOf(tx: OrgTx, projectId: string, page: PageNow): Promise<PageBeside[]> {
  return tx.named('specs.depth_check.beside_features')<PageBeside>`
    select d.id, d.title, d.kind, d.markdown, false as "isNear" from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null
      and (strpos(lower(${page.markdown}), lower(d.title)) > 0 or strpos(lower(d.markdown), lower(${page.title})) > 0)
    order by d.updated_at desc, d.id limit ${CANDIDATES}`
}
