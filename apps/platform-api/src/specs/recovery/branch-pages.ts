/**
 * WHL-3: the pages of a run with a tree (docs/specs/recovery-runs.md, "Branches"): what each is called and goes under, which a branch wrote
 * and which are left, and what becomes of the links between them. The rules are in page-names.ts, page-links.ts and course.ts; here are the rows.
 *
 * A page belongs to a feature of the tree (`recovery_documents.feature_id`), and a feature to one branch, so no page is written twice: not by
 * two branches, and not by a branch that was started again. Nothing here logs a name or a word of a page.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatProposal, RecoveryArea } from '@nexgile/platform-client'
import { titlesLeft, pagesOf } from '../agent-chat/written-pages.ts'
import { fullDepthOf } from '../full-depth.ts'
import { titleKey } from '../work-items/extract.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { PageLeft, PromptPage } from './branch-prompt.ts'
import { pagesLeft, pagesOfBranch, type BranchPage, type WrittenPage } from './course.ts'
import { keptFeatures } from './cut.ts'
import { pageFinder, withoutLostLinks, type LinkedPage } from './page-links.ts'
import { designNameOf, newPageNames, pageMeant, pageTitles, type AskedPage, type OwnPage } from './page-names.ts'
import { PRODUCT_PAGES, productPageMeant, productPagesSaid, productPagesThere, productPageTitle } from './product-pages.ts'
import { projectWritingStandard } from '../templates.ts'
import type { AreaBranch, AreaRow, RunRow } from './store.ts'
import { readFeatures } from './tree-store.ts'
import type { RecoveryDocumentKind } from './work-store.ts'

type RunRef = Pick<RunRow, 'id' | 'projectId' | 'isNew'>

/** A feature of the tree with its page. */
export interface TreePage {
  id: string
  parentId: string | null
  code: string
  title: string
  /** Its title in the tree: another one when somebody wrote its page by hand meanwhile. */
  called: string
  /** Of the page that is there, or that a branch writes; null: it is not approved yet. */
  name: string | null
  /** The page that the project has of it, from before the run or written by hand since; no page of this run. */
  documentId: string | null
  /** No branch writes its design: the project has something in that place, or the product has no code, so nobody decides yet how it is built. */
  hasDesign: boolean
  /** It comes after the first release: its page says what it is for, and has no requirement (WHL-7). */
  isLater: boolean
  /** DGN-3: no branch writes its design, but an answer after them, once it is known what is open about the features (feature-designs.ts). */
  isDesignLater: boolean
}

interface ProjectPage {
  id: string
  kind: string
  name: string
  title: string
}

/** The features and the designs that the project has. Those that were made of a page of this run are not among them. */
async function pagesOfProject(tx: OrgTx, run: Pick<RunRef, 'id' | 'projectId'>): Promise<ProjectPage[]> {
  return tx.named('specs.recovery.pages_project')<ProjectPage>`
    select s.id, s.kind, s.name, s.title from spec_documents s
    where s.org_id = ${tx.orgId} and s.project_id = ${run.projectId} and s.spec_id is null and s.name is not null and (s.kind = 'feature' or s.name like '%-design') and s.deleted_at is null
      and not exists (select 1 from recovery_documents d where d.org_id = s.org_id and d.run_id = ${run.id} and d.document_id = s.id)`
}

async function pageNamesOf(tx: OrgTx, runId: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.recovery.page_names')<{ id: string; name: string }>`
    select id, page_name as name from recovery_features where org_id = ${tx.orgId} and run_id = ${runId} and page_name is not null`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/**
 * Settles the names of the pages that a person approved and that have none yet; the caller holds the run's row. The names of deleted features
 * are not free either: the project keeps them.
 */
export async function namePages(tx: OrgTx, run: RunRef, at: Date): Promise<void> {
  const features = keptFeatures(await readFeatures(tx, run.id))
  const known = await pageNamesOf(tx, run.id)
  const open = features.filter((f) => f.approvedAt !== null && f.documentId === null && !known.has(f.id))
  if (open.length === 0) return
  const taken = await tx.named('specs.recovery.page_names_taken')<{ name: string }>`
    select name from spec_documents where org_id = ${tx.orgId} and project_id = ${run.projectId} and spec_id is null and name is not null
    union select name from recovery_documents where org_id = ${tx.orgId} and run_id = ${run.id}
    union select page_name as name from recovery_features where org_id = ${tx.orgId} and run_id = ${run.id} and page_name is not null`
  // the pages of the product are written before those of its features, and have the names of the starter documents
  const names = newPageNames(open, new Set([...taken.map((r) => r.name), ...(run.isNew ? PRODUCT_PAGES : [])]))
  await tx.named('specs.recovery.page_names_give')`
    update recovery_features f set page_name = w.name, updated_at = ${at} from jsonb_to_recordset((${{ v: [...names].map(([id, name]) => ({ id, name })) }}::jsonb) -> 'v') as w(id uuid, name text)
    where f.org_id = ${tx.orgId} and f.run_id = ${run.id} and f.id = w.id and f.page_name is null`
}

/** The features of the tree in its order, each with its page. */
export async function treePages(tx: OrgTx, run: RunRef): Promise<TreePage[]> {
  const features = keptFeatures(await readFeatures(tx, run.id))
  const names = await pageNamesOf(tx, run.id)
  const titles = pageTitles(features)
  const project = await pagesOfProject(tx, run)
  const pages = project.filter((d) => d.kind === 'feature')
  const others = new Set(project.filter((d) => d.kind !== 'feature').map((d) => d.name))
  const byId = new Map(pages.map((d) => [d.id, d]))
  const byTitle = new Map(pages.map((d) => [titleKey(d.title), d]))
  const byName = new Map(pages.map((d) => [d.name, d]))
  // of a product without code no branch decides how it is built, whatever the switch says by now
  const isDesignLater = run.isNew || fullDepthOf(tx.orgId)
  return features.map((f): TreePage => {
    const title = titles.get(f.id)!
    const settled = f.approvedAt === null ? null : (names.get(f.id) ?? null)
    // what somebody wrote by hand meanwhile is the page of its feature: no branch writes a second one
    const own = f.documentId === null ? (byTitle.get(titleKey(title)) ?? (settled === null ? undefined : byName.get(settled))) : byId.get(f.documentId)
    return { id: f.id, parentId: f.parentId, code: f.code, title: own?.title ?? title, called: title, name: own?.name ?? settled, documentId: own?.id ?? f.documentId, hasDesign: settled !== null && others.has(designNameOf(settled)), isLater: f.later === true, isDesignLater }
  })
}

export interface RunPage extends WrittenPage {
  name: string
  title: string
  messageId: string
  proposalId: string
  /** The document that a person made of it. */
  documentId: string | null
  /** The titles that its agent planned and did not write yet. */
  missing: string[]
}

type OfBranch = Partial<Pick<AreaBranch, 'features' | 'product'>>

/** The pages that the branches of a run wrote; `of`: those of these features and of the product with these names only. */
export async function writtenPages(tx: OrgTx, runId: string, of?: OfBranch): Promise<RunPage[]> {
  const only = of ? uuidArray(of.features ?? []) : null
  const names = of ? textArray(of.product ?? []) : null
  const rows = await tx.named('specs.recovery.pages_written')<Omit<RunPage, 'isWhole' | 'missing'> & { pages: unknown }>`
    select coalesce(d.feature_id::text, d.name) as "featureId", d.kind, d.name, d.title, d.message_id as "messageId", d.proposal_id as "proposalId", d.document_id as "documentId", m.written_pages as pages
    from recovery_documents d left join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
    where d.org_id = ${tx.orgId} and d.run_id = ${runId} and (d.feature_id is not null or d.kind = 'product')
      and (${only}::uuid[] is null or d.feature_id = any(${only}::uuid[]) or (d.kind = 'product' and d.name = any(${names}::text[]))) order by d.created_at, d.id`
  return rows.map(({ pages, ...d }) => {
    // a person took it over: it is theirs, and nobody writes the rest of it
    const page = d.documentId === null ? pagesOf(pages).find((p) => p.proposalId === d.proposalId) : undefined
    const missing = page ? titlesLeft(page) : []
    return { ...d, missing, isWhole: missing.length === 0 }
  })
}

/**
 * How many pages an answer brought further: whole ones, and those that have a title more than an earlier answer of the same chat left. An
 * answer that only says again what is there brought nothing, else it would be followed by the next one until the money is gone.
 */
export async function broughtBy(tx: OrgTx, messageId: string, written: readonly RunPage[]): Promise<number> {
  const own = written.filter((p) => p.messageId === messageId)
  const begun = own.filter((p) => !p.isWhole)
  if (begun.length === 0) return own.length
  const [now, ...before] = await tx.named('specs.recovery.pages_before')<{ pages: unknown }>`
    select o.written_pages as pages from spec_agent_chat_messages m join spec_agent_chat_messages o on o.org_id = m.org_id and o.chat_id = m.chat_id and o.created_at <= m.created_at and jsonb_array_length(o.written_pages) > 0
    where m.org_id = ${tx.orgId} and m.id = ${messageId} order by o.id = m.id desc, o.created_at desc limit 20`
  const isSame = begun.filter((p) => {
    const key = pagesOf(now?.pages).find((s) => s.proposalId === p.proposalId)?.key
    const last = before.flatMap((r) => pagesOf(r.pages)).find((s) => s.key === key)
    return last !== undefined && titlesLeft(last).length <= p.missing.length
  })
  return own.length - isSame.length
}

export interface BranchState {
  /** All pages of the branch, in its order. */
  pages: BranchPage[]
  written: RunPage[]
  left: BranchPage[]
}

/** The pages of the product that say something without this run, of those that its branches would write. */
export const saidOfProduct = (tx: OrgTx, run: Pick<RunRef, 'id' | 'projectId'>, areas: ReadonlyArray<Pick<AreaRow, 'branch'>>): Promise<ReadonlySet<string>> => productPagesSaid(tx, run, areas.flatMap((a) => a.branch?.product ?? []))

/** How far a branch is. `tree`: `treePages` of its run; `written`: `writtenPages` of it; `said`: `saidOfProduct` of its branches. */
export function branchState(area: Pick<AreaRow, 'branch'>, tree: readonly TreePage[], written: readonly RunPage[], said: ReadonlySet<string>): BranchState {
  const byId = new Map(tree.map((p) => [p.id, p]))
  const features = (area.branch?.features ?? []).filter((id) => byId.has(id))
  const product = area.branch?.product ?? []
  const own = written.filter((w) => (w.kind === 'product' ? product : features).includes(w.featureId))
  // a page of the product that says something by now is done, whoever wrote it: a person may do it while the branch waits
  const ofProduct = product.map((name): BranchPage => ({ featureId: name, kind: 'product' }))
  const ofFeatures = pagesOfBranch(features, { pages: new Set(features.filter((id) => byId.get(id)!.documentId !== null)), designs: new Set(features.filter((id) => byId.get(id)!.hasDesign)) }, tree.some((p) => p.isDesignLater))
  const pages = [...ofProduct, ...ofFeatures]
  return { pages, written: own, left: pagesLeft(pages, own).filter((p) => p.kind !== 'product' || !said.has(p.featureId)) }
}

/** How long the answers of each area of a run worked until `at`: not while the run was paused, nor while a try that failed rested. */
export async function workedOf(tx: OrgTx, runId: string, at: Date): Promise<Map<string, number>> {
  const rows = await tx.named('specs.recovery.branch_worked')<{ areaId: string; ms: number }>`
    select area_id as "areaId", greatest(0, sum(extract(epoch from coalesce(finished_at, ${at}) - started_at)) * 1000)::float8 as ms from recovery_jobs
    where org_id = ${tx.orgId} and run_id = ${runId} and area_id is not null group by area_id`
  return new Map(rows.map((r) => [r.areaId, Math.round(r.ms)]))
}

/** What the API says of the branches of a run, by area. */
export async function branchesJson(tx: OrgTx, run: RunRef, areas: readonly AreaRow[], at: Date): Promise<Map<string, NonNullable<RecoveryArea['branch']>>> {
  const branches = areas.filter((a) => a.branch !== null)
  if (branches.length === 0) return new Map()
  const [tree, written, worked, said] = [await treePages(tx, run), await writtenPages(tx, run.id), await workedOf(tx, run.id, at), await saidOfProduct(tx, run, branches)]
  const titles = new Map(tree.map((p) => [p.id, p.title]))
  const { language } = branches.some((a) => a.branch?.product) ? await projectWritingStandard(tx, run.projectId) : { language: 'en' as const }
  return new Map(
    branches.map((area) => {
      const { pages, written: own, left } = branchState(area, tree, written, said)
      const begun = left.find((p) => own.some((w) => w.featureId === p.featureId && w.kind === p.kind))
      const next = area.state === 'running' || area.state === 'waiting' ? (begun ?? left[0]) : undefined
      return [
        area.id,
        {
          features: new Set(pages.filter((p) => p.kind !== 'product').map((p) => p.featureId)).size,
          pages: { all: pages.length, written: pages.length - left.length },
          now: next ? { title: next.kind === 'product' ? productPageTitle(next.featureId, language) : (titles.get(next.featureId) ?? ''), kind: next.kind, begun: next === begun } : null,
          workedMs: worked.get(area.id) ?? 0,
          maxCostUsd: area.maxCostUsd,
        },
      ]
    }),
  )
}

/** The pages of the tree by their features, as an answer is told of them: whether one can be read, and what is left of it. */
export async function promptPages(tx: OrgTx, run: RunRef): Promise<Map<string, PromptPage>> {
  const written = Map.groupBy(await writtenPages(tx, run.id), (w) => w.featureId)
  const leftOf = (kind: RecoveryDocumentKind, own: readonly RunPage[], byHand: boolean, isLater = false): PageLeft => {
    if (isLater) return 'later'
    const page = own.find((w) => w.kind === kind)
    return byHand || page?.isWhole ? 'nothing' : page ? { missing: page.missing } : 'all'
  }
  return new Map((await treePages(tx, run)).map((p): [string, PromptPage] => {
    const own = written.get(p.id) ?? []
    return [p.id, { title: p.title, isThere: p.documentId !== null || own.some((w) => w.kind === 'feature'), page: leftOf('feature', own, p.documentId !== null), design: leftOf('system_design', own, p.hasDesign, p.isDesignLater) }]
  }))
}

// ---- a page that an answer proposes ----

export interface SettledPage {
  /** Null: a page of the product itself, which is of no feature. */
  featureId: string | null
  name: string
  title: string
  /** The name of the page that a feature goes under. */
  parent: string | null
  /** The page of a feature that comes after the first release (WHL-7). */
  isLater: boolean
}

/** WHL-7: a page of the product itself, as the branch that writes them proposes it. */
async function settledProductPage(tx: OrgTx, run: RunRef, names: readonly string[], asked: AskedPage & { messageId: string }): Promise<SettledPage | { refused: string }> {
  const { language } = await projectWritingStandard(tx, run.projectId)
  const own = names.map((name) => `"${productPageTitle(name, language)}" (name \`${name}\`)`).join(', ')
  const name = asked.kind === 'product' ? productPageMeant(names, asked) : null
  if (!name) return { refused: `title: this answer writes no such page. Nothing was proposed. It writes these pages of the product with type \`product\`, and no others: ${own}. The features get pages of their own from other answers.` }
  const [there] = await productPagesThere(tx, run, [name])
  if (there) return { refused: `The project has the page "${there.title}" (${there.documentId}) already, so nothing was proposed. Suggest in it what is missing: suggest_spec_change with document "${there.documentId}". Change no sentence that a person wrote.` }
  const [before] = await writtenPages(tx, run.id, { product: [name] })
  if (before && before.documentId !== null) return { refused: `title: a person took over "${before.title}" already, and it is theirs now. Nothing was proposed. Leave it out, and write what is left.` }
  if (before?.isWhole && before.messageId !== asked.messageId) return { refused: `title: "${before.title}" is written already, by an earlier answer. Nothing was proposed. Leave it as it is, and write what is left.` }
  return { featureId: null, name, title: productPageTitle(name, language), parent: null, isLater: false }
}

/** What a page of a branch is called and goes under; a text for the agent when it is none of its branch, or is there already. */
export async function settledPage(tx: OrgTx, run: RunRef, area: Pick<AreaRow, 'branch'>, asked: AskedPage & { /** The answer that proposes it. */ messageId: string }): Promise<SettledPage | { refused: string }> {
  if (area.branch?.product) return settledProductPage(tx, run, area.branch.product, asked)
  const tree = await treePages(tx, run)
  const byId = new Map(tree.map((p) => [p.id, p]))
  const own = (area.branch?.features ?? []).flatMap((id): OwnPage[] => {
    const page = byId.get(id)
    return page?.name ? [{ featureId: id, title: page.title, name: page.name }] : []
  })
  if (run.isNew && asked.kind === 'system_design') return { refused: 'type: nothing of this product is built, and how it is built is not decided here. Nothing was proposed. Write the pages of the features and no design. A limit that a document sets for the technology is on the page of the constraints.' }
  const page = pageMeant(own, asked)
  if (!page) return { refused: `title: this branch writes no such page. Nothing was proposed. It writes the page${tree.some((p) => p.isDesignLater) ? '' : ' and the design'} of these features and of no others: ${own.map((p) => `"${p.title}"`).join(', ')}. What belongs to another feature is written by another branch: name it, and leave it out here.` }
  const { featureId, name } = page
  const { documentId, hasDesign, isDesignLater, parentId, isLater } = byId.get(featureId)!
  const isDesign = asked.kind === 'system_design'
  if (isDesign && isDesignLater) return { refused: 'type: no design is written by this branch. Nothing was proposed. Another answer of this run writes how each feature works inside, once it is known what is open about it. Leave the designs out, and write the pages that are left of this branch.' }
  const what = `${isDesign ? 'the design' : 'the page'} of "${page.title}"`
  if (isDesign ? hasDesign : documentId !== null) return { refused: `title: somebody wrote ${what} themselves already. Nothing was proposed. Leave it out, and write what is left of this branch.` }
  const before = (await writtenPages(tx, run.id, { features: [featureId] })).find((w) => w.kind === asked.kind)
  if (before && before.documentId !== null) return { refused: `title: a person took over ${what} already, and it is theirs now. Nothing was proposed. Leave it out, and write what is left of this branch.` }
  // (its own answer may still correct what it wrote)
  if (before?.isWhole && before.messageId !== asked.messageId) return { refused: `title: ${what} is written already, by an earlier answer of this branch. Nothing was proposed. Leave it as it is, and write what is left of this branch.` }
  if (!isDesign) return { featureId, name, title: page.title, parent: (parentId === null ? undefined : byId.get(parentId))?.name ?? null, isLater }
  // a title stands once in a run, so a design is called after its feature, and what was begun keeps its title
  const title = before?.title ?? (titleKey(asked.title).includes(titleKey(page.title)) ? asked.title : `${page.title} design`)
  return { featureId, name: designNameOf(name), title, parent: null, isLater }
}

/** Finds a page of the project, or one that a branch writes, by the title or the name that an answer gives in double brackets. `origin`: of the web app. */
export async function findPages(tx: OrgTx, run: RunRef, origin: string): Promise<(named: string) => LinkedPage | null> {
  const there = await tx.named('specs.recovery.pages_linked')<{ kind: string; name: string; title: string }>`
    select kind, name, title from spec_documents where org_id = ${tx.orgId} and project_id = ${run.projectId} and spec_id is null and kind in ('feature', 'system_design', 'product') and name is not null and deleted_at is null
    union all select kind, name, title from recovery_documents where org_id = ${tx.orgId} and run_id = ${run.id} and document_id is null`
  const tree = (await treePages(tx, run)).flatMap(({ name, title, called }) => (name ? [{ name, title, called }] : []))
  // (the last one of a title counts: a feature before a design, and what a page is called now before what the tree calls it)
  const all = [
    ...tree.map((p) => ({ kind: 'feature', name: p.name, title: p.called })),
    ...there.toSorted((a, b) => Number(a.kind === 'feature') - Number(b.kind === 'feature')),
    ...tree.map((p) => ({ kind: 'feature', name: p.name, title: p.title })),
  ]
  const project = `${origin}${await projectPath(tx, run.projectId)}`
  return pageFinder(all.map((p) => ({ name: p.name, title: p.title, address: pagePath(project, p.kind, p.name) })))
}

export type FoundPage = { title: string; kind: RecoveryDocumentKind } & ({ state: 'project'; markdown: string } | { state: 'draft'; markdown: string; /** What its answer got words of (TRC-9). */ givenFiles: string[] } | { state: 'coming'; /** The person approved it: a branch of this round writes it. */ isAskedFor: boolean })

/** A page as an answer of the run may read it (`read_run_page`), by its title or its name: of the project, the draft of a branch, or one that is still to come; null: there is no such page. */
export async function pageOfRun(tx: OrgTx, run: RunRef, named: string): Promise<FoundPage | null> {
  const [key, name] = [titleKey(named), named.trim().toLowerCase()]
  const [there] = await tx.named('specs.recovery.page_named')<{ title: string; kind: RecoveryDocumentKind; markdown: string }>`
    select title, kind, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${run.projectId} and spec_id is null and kind in ('feature', 'system_design', 'product') and deleted_at is null and (name = ${name} or lower(title) = lower(${named.trim()}))
    order by name = ${name}, kind limit 1`
  if (there) return { ...there, state: 'project' }
  const [draft] = await tx.named('specs.recovery.draft_named')<{ title: string; kind: RecoveryDocumentKind; markdown: string | null; givenFiles: string[] }>`
    select d.title, d.kind, m.given_files::text[] as "givenFiles", (select p.value ->> 'markdown' from jsonb_array_elements(m.proposals) as p(value) where p.value ->> 'id' = d.proposal_id limit 1) as markdown
    from recovery_documents d join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
    where d.org_id = ${tx.orgId} and d.run_id = ${run.id} and d.document_id is null and (d.name = ${name} or d.title_key = ${key}) order by d.name = ${name}, d.kind limit 1`
  if (draft?.markdown) return { title: draft.title, kind: draft.kind, state: 'draft', markdown: draft.markdown, givenFiles: draft.givenFiles }
  // (a feature without a name of its page yet is one that the person did not have written so far)
  const coming = (await treePages(tx, run)).find((p) => titleKey(p.title) === key || (p.name !== null && p.name === name))
  return coming ? { title: coming.title, kind: 'feature', state: 'coming', isAskedFor: coming.name !== null } : null
}

// ---- when a branch, or the run, is over ----

/** A page that nobody goes on with is whole or not there: what was begun and not finished leaves the list, and stays in the chat of its branch. */
export async function dropUnfinished(tx: OrgTx, runId: string, of?: OfBranch): Promise<number> {
  const begun = (await writtenPages(tx, runId, of)).filter((p) => !p.isWhole)
  for (const { name, kind } of begun) {
    await tx.named('specs.recovery.page_drop')`delete from recovery_documents where org_id = ${tx.orgId} and run_id = ${runId} and name = ${name} and kind = ${kind} and document_id is null`
  }
  if (begun.length > 0) {
    await tx.named('specs.recovery.pages_count')`
      update recovery_areas a set documents = (select count(*) from recovery_documents d where d.org_id = a.org_id and d.area_id = a.id) where a.org_id = ${tx.orgId} and a.run_id = ${runId} and a.branch is not null`
  }
  return begun.length
}

/** What an answer wrote that never had the code: it is not of this product. */
export async function dropPagesOf(tx: OrgTx, runId: string, messageId: string): Promise<void> {
  await tx.named('specs.recovery.pages_drop')`delete from recovery_documents where org_id = ${tx.orgId} and run_id = ${runId} and message_id = ${messageId} and (feature_id is not null or kind = 'product') and document_id is null`
}

/** The run ended: a link of its pages to one that was never written becomes plain words. What a person took over is theirs and stays as it is. */
export async function dropLostLinks(tx: OrgTx, run: RunRef): Promise<number> {
  const project = await projectPath(tx, run.projectId)
  const rows = await tx.named('specs.recovery.links_of_pages')<{ messageId: string; ids: string[]; proposals: AgentChatProposal[] }>`
    select m.id as "messageId", d.ids, m.proposals from spec_agent_chat_messages m
      join (select message_id, array_agg(proposal_id) as ids from recovery_documents where org_id = ${tx.orgId} and run_id = ${run.id} and document_id is null group by message_id) d on d.message_id = m.id
    where m.org_id = ${tx.orgId} and strpos(m.proposals::text, ${`${project}/`}) > 0 for no key update of m`
  if (rows.length === 0) return 0
  const names = await tx.named('specs.recovery.links_there')<{ kind: string; name: string }>`
    select kind, name from spec_documents where org_id = ${tx.orgId} and project_id = ${run.projectId} and spec_id is null and kind in ('feature', 'system_design', 'product') and name is not null and deleted_at is null
    union select kind, name from recovery_documents where org_id = ${tx.orgId} and run_id = ${run.id} and document_id is null`
  const there = new Set(names.map((n) => pagePath(project, n.kind, n.name)))
  let changed = 0
  for (const { messageId, ids, proposals } of rows) {
    const next = proposals.map((p) => (p.kind === 'document' && ids.includes(p.id) ? { ...p, markdown: withoutLostLinks(p.markdown, project, (path) => there.has(path)) } : p))
    if (Bun.deepEquals(next, proposals)) continue
    changed++
    await tx.named('specs.recovery.links_write')`update spec_agent_chat_messages set proposals = (${{ v: next }}::jsonb) -> 'v' where org_id = ${tx.orgId} and id = ${messageId}`
  }
  return changed
}

/** Where a page of the project is in the web app. `project`: the path of the project, or its address. */
export const pagePath = (project: string, kind: string, name: string): string => `${project}/${kind === 'feature' ? 'features' : kind === 'product' ? 'product' : 'design'}/${encodeURIComponent(name)}`

/** The path of a project in the web app. */
export async function projectPath(tx: OrgTx, projectId: string): Promise<string> {
  const [row] = await tx.named('specs.recovery.project_path')<{ slug: string; key: string }>`
    select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  return `/o/${encodeURIComponent(row!.slug)}/specs/${encodeURIComponent(row!.key)}`
}
