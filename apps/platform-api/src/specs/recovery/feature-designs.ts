/**
 * DGN-3: the designs of the features that one area of a long run wrote (docs/specs/recovery-runs.md#the-designs-of-the-features): how each works inside.
 *
 * - They are written after all areas, and after the answers that read what people wrote and look for features that are the same: only then every flag
 *   is known, and a design can begin with what is not settled. One answer writes those of a whole area, since its features share their code.
 * - A feature has its design when a document of the project is it, or when anybody of the run proposed it with all of its sections. What a person
 *   wrote is no page to fill: it gets suggestions.
 * - The design is called as the feature with `-design` behind, by which Create makes it the design of that feature (proposals.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { designPageHeadings, designPageProblems } from '@nexgile/spec-model/design-pages'
import { readMessage } from '../agent-chat/store.ts'
import { flagsOfDocument, flagsOfProposed, type FeatureFlag } from '../flags/of-feature.ts'
import { flagsOfProposal } from '../flags/stored.ts'
import { projectTemplateText, projectWritingStandard } from '../templates.ts'
import { treePages, type TreePage } from './branch-pages.ts'
import { featureAddress, isUnwritten, type DesignNow } from './page-docs.ts'
import { insertAreas, readArea, readAreas, readOrder, writeArea, writeOrder, type AreaBranch, type AreaRow, type NewArea, type RunRow } from './store.ts'
import { DESIGN_OF_CHARS, DESIGN_SUFFIX, designNameOf, readDocuments, type DocumentRow } from './work-store.ts'

/** What stands in `page_key` of the row that writes the designs of an area. */
export const designsKey = (areaId: string): string => `designs:${areaId}`
export const areaOfDesigns = (key: string): string | null => (key.startsWith('designs:') ? key.slice('designs:'.length) : null)

/** By it and by its name (`designNameOf`) Create knows whose design it is. */
export const designTitleOf = (feature: string): string => `${feature.trim()} design`

export interface FeatureToDesign {
  name: string
  title: string
  address: string
  /** What the feature says, as its design will rest on it. */
  markdown: string
  /** Its document; null while it is a proposal. */
  documentId: string | null
  /** When it was proposed. */
  proposedAt: Date
  flags: FeatureFlag[]
  design: {
    name: string
    title: string
    /** The document that the project has as its design. */
    doc: DesignNow | null
    /** What was proposed as its design in this run, and whether this row did. */
    proposed: { markdown: string; isOwn: boolean } | null
  }
}

interface Live {
  id: string
  name: string
  title: string
  markdown: string
  designId: string | null
  designTitle: string | null
  designMarkdown: string | null
}

/** WHL-3: the features of a branch whose page the project has, from somebody who wrote it by hand after the tree was approved: no answer proposed them. */
function pagesByHand(branch: AreaBranch | null, tree: readonly TreePage[]): Array<Pick<DocumentRow, 'name' | 'title' | 'documentId'> & { messageId: null; proposalId: null }> {
  if (!branch) return []
  const pages = new Map(tree.map((p) => [p.id, p]))
  return branch.features.flatMap((id) => {
    const page = pages.get(id)
    return page?.documentId && page.name && !page.isLater ? [{ name: page.name, title: page.title, documentId: page.documentId, messageId: null, proposalId: null }] : []
  })
}

/** The names of the pages of what comes after the first release (WHL-7): such a page has a purpose and no requirement, so there is nothing to design. */
const laterPages = (tree: readonly TreePage[]): ReadonlySet<string> => new Set(tree.flatMap((p) => (p.isLater && p.name ? [p.name] : [])))

/** The documents that a person made of these features, with the design that each has. */
async function liveFeatures(tx: OrgTx, projectId: string, rows: ReadonlyArray<Pick<DocumentRow, 'documentId'>>): Promise<Map<string, Live>> {
  const ids = rows.flatMap((r) => r.documentId ?? [])
  if (ids.length === 0) return new Map()
  const found = await tx.named('specs.recovery.designed_features')<Live>`
    select f.id, f.name, f.title, f.markdown, d.id as "designId", d.title as "designTitle", d.markdown as "designMarkdown"
    from spec_documents f left join lateral (
      select x.id, x.title, x.markdown from spec_documents x
      where x.org_id = f.org_id and x.project_id = f.project_id and x.spec_id is null and x.kind = 'system_design' and x.deleted_at is null and x.retired_at is null
        and (x.design_feature_id = f.id or (x.design_feature_id is null and x.name = rtrim(left(f.name, ${DESIGN_OF_CHARS}), '-') || ${DESIGN_SUFFIX}))
      order by (x.design_feature_id = f.id) desc nulls last limit 1) d on true
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.id = any(${`{${ids.join(',')}}`}::uuid[]) and f.deleted_at is null and f.retired_at is null`
  return new Map(found.map((f) => [f.id, f]))
}

const markdownOf = (proposals: readonly AgentChatProposal[], id: string): { text: string; proposal: AgentChatProposal } | null => {
  const proposal = proposals.find((p) => p.id === id)
  return proposal?.kind === 'document' ? { text: proposal.markdown, proposal } : null
}

/**
 * The features that the area proposed, in their order, then those of its branch whose page somebody wrote by hand meanwhile. One that a person
 * deleted since, or whose answer is gone, is none any more. `areaId`: the row that writes the designs. `userId`: whose rights decide what of the
 * flags is read.
 */
export async function featuresToDesign(tx: OrgTx, of: { runId: string; projectId: string; userId: string; isNew: boolean }, area: { id: string; key: string }): Promise<FeatureToDesign[]> {
  const from = areaOfDesigns(area.key)
  if (from === null) return []
  const documents = await readDocuments(tx, of.runId)
  const branch = (await readArea(tx, of.runId, from))?.branch ?? null
  const tree = branch ? await treePages(tx, { id: of.runId, projectId: of.projectId, isNew: of.isNew }) : []
  const later = laterPages(tree)
  const rows = documents.filter((d) => d.areaId === from && d.kind === 'feature' && !later.has(d.name))
  const byHand = pagesByHand(branch, tree)
  const live = await liveFeatures(tx, of.projectId, [...rows, ...byHand])
  const messages = new Map<string, Awaited<ReturnType<typeof readMessage>>>()
  const messageOf = async (id: string) => {
    if (!messages.has(id)) messages.set(id, await readMessage(tx, id))
    return messages.get(id) ?? null
  }
  const out: FeatureToDesign[] = []
  for (const row of [...rows, ...byHand]) {
    const message = row.messageId === null ? null : await messageOf(row.messageId)
    const proposed = message && row.proposalId !== null && markdownOf(message.proposals, row.proposalId)
    const there = row.documentId === null ? undefined : live.get(row.documentId)
    if (row.documentId === null ? !proposed : !there) continue
    const [name, title, markdown] = there ? [there.name, there.title, there.markdown] : [row.name, row.title, (proposed as { text: string }).text]
    const own = documents.find((d) => d.kind === 'system_design' && (d.name === designNameOf(row.name) || d.name === designNameOf(name)))
    const text = own && markdownOf((await messageOf(own.messageId))?.proposals ?? [], own.proposalId)?.text
    out.push({
      name,
      title,
      address: featureAddress(name),
      markdown,
      documentId: there?.id ?? null,
      proposedAt: message?.createdAt ?? new Date(0),
      flags: there ? await flagsOfDocument(tx, of.userId, of.projectId, there.id, markdown) : await flagsOfProposed(tx, of.userId, of.projectId, `${row.messageId}:${row.proposalId}`, markdown, flagsOfProposal((proposed as { proposal: AgentChatProposal }).proposal)),
      design: {
        name: designNameOf(name),
        title: designTitleOf(title),
        doc: there?.designId ? { id: there.designId, title: there.designTitle!, markdown: there.designMarkdown! } : null,
        proposed: text ? { markdown: text, isOwn: own!.areaId === area.id } : null,
      },
    })
  }
  return out
}

/** The sections that the design of a feature has in this project; `isNew`: no code has it yet. */
export async function headingsOfDesign(tx: OrgTx, projectId: string, isNew: boolean): Promise<string[]> {
  const { language } = await projectWritingStandard(tx, projectId)
  return designPageHeadings('feature', language, await projectTemplateText(tx, projectId, 'system-design-feature'), isNew)
}

/** Whether nothing is left to write of a design: a document that somebody wrote in, or a proposal with all of its sections. */
export const isDesigned = (f: Pick<FeatureToDesign, 'design'>, headings: readonly string[]): boolean => {
  const { doc } = f.design
  return (doc !== null && !isUnwritten(doc.markdown)) || isProposed(f, headings)
}

/** Whether a run proposed the design with all of its sections. */
function isProposed({ design: { proposed } }: Pick<FeatureToDesign, 'design'>, headings: readonly string[]): boolean {
  if (!proposed) return false
  const { missing, empty } = designPageProblems(proposed.markdown, headings)
  return missing.length === 0 && empty.length === 0
}

/** Whether every design of a row is proposed. One that people wrote is not: an answer still has to compare it with the code. */
export async function areAllProposed(tx: OrgTx, of: { runId: string; projectId: string; userId: string; isNew: boolean }, area: { id: string; key: string }): Promise<boolean> {
  const headings = await headingsOfDesign(tx, of.projectId, of.isNew)
  return (await featuresToDesign(tx, of, area)).every((f) => isProposed(f, headings))
}

/** Whether a row that writes designs has to look at a feature: it has none, or people wrote one that no answer of this row compared with the code. */
export async function leftToDesign(tx: OrgTx, of: { runId: string; projectId: string; userId: string; isNew: boolean }, area: { id: string; key: string }): Promise<string[]> {
  const headings = await headingsOfDesign(tx, of.projectId, of.isNew)
  return (await featuresToDesign(tx, of, area)).filter((f) => !isDesigned(f, headings)).map((f) => f.title)
}

/** Whether an area can have features whose designs are still to be written. */
const isOver = (state: AreaRow['state']) => state === 'done' || state === 'failed'

/**
 * Makes a row for the designs of each area that has features and no row yet: asked at every look once the areas are over. A row that is over waits
 * again when its area was written on afterwards (a branch that got more money, one that was tried again) and has a feature more. The overview stays
 * the last. Answers how many rows wait since then. Whoever makes them holds the run's row.
 */
export async function makeDesignRows(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'startedBy' | 'isNew' | 'treeVersion'>, at: Date): Promise<number> {
  const areas = await readAreas(tx, run.id)
  const has = new Set(areas.flatMap((a) => (a.page?.kind === 'features' ? [a.page.key] : [])))
  const documents = await readDocuments(tx, run.id)
  const designs = new Set(documents.flatMap((d) => (d.kind === 'system_design' ? [d.name] : [])))
  // an area that was written before the switch was on has the designs with its features
  const tree = run.treeVersion > 0 ? await treePages(tx, run) : []
  const later = laterPages(tree)
  const wrote = new Set(documents.filter((d) => d.kind === 'feature' && !designs.has(designNameOf(d.name)) && !later.has(d.name)).map((d) => d.areaId))
  if (tree.length > 0) {
    const byHand = new Set(tree.flatMap((p) => (p.documentId !== null && !p.hasDesign && !p.isLater ? [p.id] : [])))
    for (const a of areas) if (a.branch?.features.some((id) => byHand.has(id))) wrote.add(a.id)
  }
  const again = await writtenOn(tx, run, areas, at)
  const without = areas.filter((a) => !a.page && isOver(a.state) && wrote.has(a.id) && !has.has(designsKey(a.id)))
  if (without.length === 0) return again
  const first = (await readOrder(tx, run.id)).length + 1
  const rows = without.map(
    (a, i): NewArea => ({
      id: Bun.randomUUIDv7(),
      position: first + i,
      repositoryId: a.repositoryId,
      repositoryName: a.repositoryName,
      name: a.name,
      paths: a.paths.map((p) => ({ path: p.path, files: 0 })),
      files: 0,
      state: 'waiting',
      reason: null,
      commitSha: null,
      words: a.words,
      page: { kind: 'features', key: designsKey(a.id), name: `designs-${a.position}` },
    }),
  )
  await insertAreas(tx, run, rows, at)
  const overview = areas.filter((a) => a.page?.kind === 'overview').map((a) => a.id)
  if (overview.length > 0) await writeOrder(tx, run.id, [...areas.flatMap((a) => (overview.includes(a.id) ? [] : [a.id])), ...rows.map((r) => r.id), ...overview])
  return rows.length + again
}

/** Has the rows wait again whose area was written on after they were over, when a feature has no design now. Answers how many. */
async function writtenOn(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'startedBy' | 'isNew'>, areas: readonly AreaRow[], at: Date): Promise<number> {
  let again = 0
  for (const row of areas) {
    if (row.page?.kind !== 'features' || !isOver(row.state) || row.finishedAt === null || run.startedBy === null) continue
    const from = areas.find((a) => a.id === areaOfDesigns(row.page!.key))
    if (!from?.finishedAt || !isOver(from.state) || from.finishedAt <= row.finishedAt) continue
    if ((await leftToDesign(tx, { runId: run.id, projectId: run.projectId, userId: run.startedBy, isNew: run.isNew }, { id: row.id, key: row.page.key })).length === 0) continue
    await writeArea(tx, { ...row, state: 'waiting', tries: 0, lastError: null, finishedAt: null }, at)
    again++
  }
  return again
}
