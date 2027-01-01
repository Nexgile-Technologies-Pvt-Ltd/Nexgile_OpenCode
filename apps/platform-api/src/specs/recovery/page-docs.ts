/**
 * DGN-2: what is there of the pages of a run's design (page-rows.ts): the document of a page, when the project has it, else what an answer proposed.
 * Every page and every feature has the address that it will have, so that one links to another that nobody created yet: once a person did, the link
 * leads there (design-docs/links.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { designPageHeadings, designPageProblems, designPageScope, type DesignPageKind, type SystemPageKind } from '@nexgile/spec-model/design-pages'
import { featureFilePath } from '@nexgile/spec-model/features'
import { sectionHeadings, unwrittenSections } from '@nexgile/spec-model/feature-template'
import { defaultDesignExportPath } from '@nexgile/spec-model/project-docs'
import { textArray } from '../../modules/oauth/clients.ts'
import { turnWritesOf } from '../agent-chat/limits.ts'
import { readMessage } from '../agent-chat/store.ts'
import { projectRepositories } from '../design-docs/coverage.ts'
import { DEFAULT_STEERING_ROOT } from '../store.ts'
import { projectTemplateText, projectWritingStandard } from '../templates.ts'
import { readAreas, type AreaPage, type AreaRow } from './store.ts'
import { readDocuments, type DocumentRow } from './work-store.ts'

export interface DesignNow {
  id: string
  title: string
  markdown: string
}

/** The system design of the project that has this file name; one that was deleted or that was retired is none. */
export async function liveDesign(tx: OrgTx, projectId: string, name: string): Promise<DesignNow | null> {
  const [doc] = await tx.named('specs.recovery.page_design')<DesignNow>`
    select id, title, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'system_design' and name = ${name} and deleted_at is null and retired_at is null`
  return doc ?? null
}

/** The documents of these pages that the project of the run has, by file name. */
export async function designIdsOf(tx: OrgTx, runId: string, names: readonly string[]): Promise<Map<string, string>> {
  if (names.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.page_documents')<{ id: string; name: string }>`
    select d.id, d.name from spec_documents d join recovery_runs r on r.org_id = d.org_id and r.project_id = d.project_id
    where r.org_id = ${tx.orgId} and r.id = ${runId} and d.spec_id is null and d.kind = 'system_design' and d.name = any(${textArray(names)}::text[]) and d.deleted_at is null and d.retired_at is null`
  return new Map(rows.map((r) => [r.name, r.id]))
}

/** Whether most of a page's sections still hold nothing but the line that says what belongs there. */
export const isUnwritten = (markdown: string): boolean => unwrittenSections(markdown).length * 2 > sectionHeadings(markdown).length

/** The sections that a page has to have in this project. */
export async function headingsOfPage(tx: OrgTx, projectId: string, page: { kind: DesignPageKind }): Promise<string[]> {
  const { language } = await projectWritingStandard(tx, projectId)
  return designPageHeadings(page.kind, language, await projectTemplateText(tx, projectId, `system-design-${designPageScope(page.kind)}`))
}

interface Suggested {
  status: 'pending' | 'rejected'
  before: string
  after: string
  quote: string
}

/** What agents suggested in a design: what waits for a person, and what one refused. */
async function suggestedIn(tx: OrgTx, documentId: string): Promise<Suggested[]> {
  return tx.named('specs.recovery.page_suggestions')<Suggested>`
    select status, before_text as before, after_text as after, coalesce(anchor -> 'quote' ->> 'exact', '') as quote from spec_suggestions
    where org_id = ${tx.orgId} and document_id = ${documentId} and source = 'agent' and status in ('pending', 'rejected') order by created_at desc, id desc limit 200`
}

const plainText = (s: string) => s.replace(/[_*`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
const HINT_CHARS = 40

/** The sections of a design that hold nothing but the line that says what belongs there, and that no waiting suggestion fills either. Pure. */
export function stillUnwritten(markdown: string, waiting: ReadonlyArray<Pick<Suggested, 'before' | 'quote'>>): string[] {
  const lines = markdown.split('\n')
  return unwrittenSections(markdown).filter((heading) => {
    const at = lines.findIndex((l) => /^#{1,6}\s/.test(l) && plainText(l.replace(/^#+/, '')) === plainText(heading))
    const hint = plainText(lines.slice(at + 1).find((l) => l.trim() !== '') ?? '').slice(0, HINT_CHARS)
    return !waiting.some((s) => (hint.length === HINT_CHARS && [s.before, s.quote].some((t) => plainText(t).includes(hint))) || plainText(s.quote) === plainText(heading))
  })
}

/**
 * What a page of a run does not say yet, by section: of the document that the project has (with what waits there; a page that people wrote lacks
 * nothing), else of what was proposed. Null: nobody wrote anything of it.
 */
export async function leftOfPage(tx: OrgTx, run: { id: string; projectId: string }, area: Pick<AreaRow, 'id' | 'suggested'> & { page: NonNullable<AreaRow['page']> }, headings: () => Promise<string[]>): Promise<string[] | null> {
  const doc = await liveDesign(tx, run.projectId, area.page.name)
  if (doc) {
    if (!isUnwritten(doc.markdown)) return []
    const waiting = (await suggestedIn(tx, doc.id)).filter((s) => s.status === 'pending')
    return waiting.length === 0 ? null : stillUnwritten(doc.markdown, waiting)
  }
  const text = await proposedText(tx, (await readDocuments(tx, run.id)).find((d) => d.areaId === area.id))
  if (text === null) return null
  const { missing, empty } = designPageProblems(text, await headings())
  return [...missing, ...empty]
}

async function proposedText(tx: OrgTx, row: Pick<DocumentRow, 'messageId' | 'proposalId'> | undefined): Promise<string | null> {
  if (!row) return null
  const proposal = (await readMessage(tx, row.messageId))?.proposals.find((p) => p.id === row.proposalId)
  return proposal?.kind === 'document' ? proposal.markdown : null
}

/** What this run proposed as the page before, while no document holds it. */
export const proposedPage = async (tx: OrgTx, runId: string, areaId: string): Promise<string | null> => proposedText(tx, (await readDocuments(tx, runId)).find((d) => d.areaId === areaId))

const SHOWN = 40
const SHOWN_CHARS = 300
/** What waits in a design, and what a person refused there, in short: neither is suggested once more. */
export async function decidedIn(tx: OrgTx, documentId: string): Promise<{ waiting: string[]; refused: string[] }> {
  const all = await suggestedIn(tx, documentId)
  const short = (status: Suggested['status']) => all.filter((s) => s.status === status).slice(0, SHOWN).map((s) => [...(s.after || `(take out) ${s.before}`)].slice(0, SHOWN_CHARS).join(''))
  return { waiting: short('pending'), refused: short('rejected') }
}

/** How many suggestions an answer made. */
export async function suggestedBy(tx: OrgTx, messageId: string): Promise<number> {
  const [row] = await tx.named('specs.recovery.page_suggested')<{ writes: unknown }>`select turn_writes as writes from spec_agent_chat_messages where org_id = ${tx.orgId} and id = ${messageId}`
  return turnWritesOf(row?.writes).suggestions
}

/** Where a design of the project is, from the root of its repository. */
export async function designAddress(tx: OrgTx, projectId: string): Promise<(name: string) => string> {
  const root = (await projectRepositories(tx, projectId))[0]?.steeringRoot ?? DEFAULT_STEERING_ROOT
  return (name) => `/${defaultDesignExportPath(root, name)}`
}
export const featureAddress = (name: string): string => `/${featureFilePath(name)}`

/** Somebody will find a page there: it is written, or will be. */
const willBe = (state: AreaRow['state']) => state !== 'failed' && state !== 'left_out'

/** The files of documents that a page may link to although the repository does not have them: every page of the run, and every feature of the run and the project. */
export async function addressesOfRun(tx: OrgTx, runId: string, projectId: string): Promise<Set<string>> {
  const address = await designAddress(tx, projectId)
  const pages = (await readAreas(tx, runId)).flatMap((a) => (a.page && a.page.kind !== 'features' && willBe(a.state) ? [address(a.page.name)] : []))
  const proposed = (await readDocuments(tx, runId)).map((d) => (d.kind === 'feature' ? featureAddress(d.name) : address(d.name)))
  const there = await tx.named('specs.recovery.page_addresses')<{ kind: string; name: string }>`
    select kind, name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind in ('feature', 'system_design') and name is not null and deleted_at is null`
  return new Set([...pages, ...proposed, ...there.map((d) => (d.kind === 'feature' ? featureAddress(d.name) : address(d.name)))].map((path) => path.slice(1)))
}

/** A page about the system, and not the designs of an area's features. */
export const isOfSystem = (page: AreaPage): page is AreaPage & { kind: SystemPageKind } => page.kind !== 'features'

export interface PageNow {
  id: string
  kind: SystemPageKind
  key: string
  title: string
  address: string
  /** The project has it, or this run writes it. */
  isThere: boolean
  /** What it says: of the document, else of the proposal; null while nobody wrote it, or when it was not asked for. */
  text: string | null
}

/** The pages of a run in their order; `texts`: with what each says. */
export async function pagesOfDesign(tx: OrgTx, runId: string, projectId: string, opts: { texts: boolean }): Promise<PageNow[]> {
  const address = await designAddress(tx, projectId)
  const documents = opts.texts ? await readDocuments(tx, runId) : []
  const out: PageNow[] = []
  const rows = (await readAreas(tx, runId)).flatMap((a) => (a.page && isOfSystem(a.page) ? [{ ...a, page: a.page }] : []))
  const there = await designIdsOf(tx, runId, rows.map((a) => a.page.name))
  for (const a of rows) {
    let text: string | null = null
    if (opts.texts) {
      const doc = await liveDesign(tx, projectId, a.page.name)
      text = doc ? (isUnwritten(doc.markdown) ? null : doc.markdown) : await proposedText(tx, documents.find((d) => d.areaId === a.id))
    }
    out.push({ id: a.id, kind: a.page.kind, key: a.page.key, title: a.name, address: address(a.page.name), isThere: willBe(a.state) || there.has(a.page.name), text })
  }
  return out
}
