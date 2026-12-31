/**
 * RPL-8: the target as the choices make it: its feature tree before it is made (`treeJson`), and making it (`makeTree`).
 *
 * - A feature that is taken from a side is a copy of that side's document, with ids of this project for its rules, and with
 *   the names of the old places in the code instead of links to them (this project does not have that repository); one that
 *   is built new has its title only. A row whose old feature is paired with a feature of the target already (RPL-1) uses
 *   that one, and nothing is made twice.
 * - DGN-5, behind `specs.full_depth`: what is written of how the taken feature works inside comes along, as the design of the new one.
 * - Each side's parity list says the same then: what was taken is kept, the others are changed, for the reason of the
 *   choice, and what was dropped is asked for there, where a second person agrees (`settleFeatures`).
 * - Rows without a choice are listed as open. They stop it, unless the person says that they stay open; their features are
 *   made the next time.
 */
import type { OrgTx } from '@nexgile/db'
import { PRODUCT_MERGE_LIMITS, type MakeMergeTreeBody, type ProductMergeTree } from '@nexgile/platform-client'
import { codeReferencesAsNames } from '@nexgile/spec-model/code-reference'
import { replaceRuleIds, ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { withFeatureName } from '@nexgile/spec-model/project-docs'
import { nextFreeSpecName, slugifySpecName } from '@nexgile/spec-model/spec-names'
import { ApiError } from '../../http/errors.ts'
import { arrangeFeatures, liveFeatures, placeNew } from '../feature-tree.ts'
import { freeDesignNames } from '../feature-designs/names.ts'
import { isUnwritten } from '../feature-designs/store.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { fullDepthOf } from '../full-depth.ts'
import { mayDecide, settleFeatures, type SettledFeature } from '../parity/service.ts'
import { documentRepositorySql } from '../design-docs/link-repository.ts'
import { checkRoom, createProjectDoc, documentCounts, lockProject, type ProjectDocRow } from '../project-docs.ts'
import { claimOrRenumber } from '../rule-ids.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { variantsNotHere } from '../variants/state.ts'
import { isDone, isMade, loadMerge, type Loaded } from './load.ts'
import { recordMerge, refused } from './service.ts'
import { documentsOf, pairedWith, touchMerge, writeRows, type RowRow } from './store.ts'
import { leading, nameOfRow, targetTree, type TreeNode, type TreeRow } from './tree.ts'

const treeRow = (r: RowRow): TreeRow => ({ ...r, features: r.features.map((f) => ({ ...f, aboveIds: f.above.map((a) => a.id) })) })

interface Target {
  nodes: TreeNode[]
  /** The feature of the target that a row has: the one it was made into, or the one its features are paired with. */
  documentOf: Map<string, string>
}

async function targetOf(tx: OrgTx, l: Loaded): Promise<Target & { folderLevel: number; folderId: string | null }> {
  const folderId = l.sides[0]?.plan.newFeatureId ?? null
  const arranged = arrangeFeatures(await liveFeatures(tx, l.merge.projectId))
  const folderLevel = folderId === null ? 0 : (arranged.find((f) => f.id === folderId)?.level ?? 0)
  const nodes = targetTree(l.rows.map(treeRow), folderLevel)
  const there = new Set(arranged.map((f) => f.id))
  const paired = await pairedWith(tx, l.rows.flatMap((r) => r.features.map((f) => f.itemId)))
  const documentOf = new Map<string, string>()
  const taken = new Set(l.rows.flatMap((r) => (isMade(l, r) ? [r.featureId!] : [])))
  for (const r of l.rows) {
    if (isMade(l, r)) documentOf.set(r.id, r.featureId!)
    else {
      // one feature of the target stands for one row: the first that is paired with it
      const found = r.features.map((f) => paired.get(f.itemId)).find((id) => id !== undefined && there.has(id) && !taken.has(id))
      if (found === undefined || r.choice === null || r.choice === 'drop') continue
      taken.add(found)
      documentOf.set(r.id, found)
    }
  }
  return { nodes, documentOf, folderLevel, folderId }
}

export async function treeJson(tx: OrgTx, l: Loaded): Promise<ProductMergeTree> {
  const { nodes, documentOf } = await targetOf(tx, l)
  const documents = await documentsOf(tx, [...documentOf.values()])
  const open = l.rows.filter((r) => r.choice === null)
  const waiting = l.rows.filter((r) => r.choice !== null && !isDone(l, r))
  return {
    nodes: nodes.map(({ parent: _p, ...n }) => ({ ...n, document: documents.get(documentOf.get(n.row) ?? '') ?? null })),
    open: { total: open.length, rows: open.slice(0, PRODUCT_MERGE_LIMITS.openListed).map((r) => ({ row: r.id, name: nameOfRow(treeRow(r)) })) },
    waiting: { features: waiting.filter((r) => r.choice !== 'drop').length, drops: waiting.filter((r) => r.choice === 'drop').length },
    variants: (await variantsNotHere(tx, l.merge.projectId, new Set(documentOf.values()))).slice(0, PRODUCT_MERGE_LIMITS.variantsListed),
  }
}

/** The first heading of a text, behind its front matter (the first group). */
export const HEADING = /^(\ufeff?(?:---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n)?(?:[ \t]*\r?\n)*)#[ \t]+[^\r\n]*/
/** The old text under the name it has in the target. */
export function copyOf(markdown: string, title: string): string {
  const heading = `# ${title.replace(/\s+/g, ' ').trim()}`
  return HEADING.test(markdown) ? markdown.replace(HEADING, (_m, before: string) => `${before}${heading}`) : `${heading}\n\n${markdown}`
}

export async function makeTree(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, mergeId: string, body: MakeMergeTreeBody): Promise<{ made: number; dropped: number }> {
  const l = await loadMerge(tx, actor, projectId, mergeId, { enabled: true, now: ctx.now(), lock: true })
  for (const s of l.sides) mayDecide(s.viewer)
  if (l.merge.version !== body.version) throw new ApiError('version_conflict', undefined, { details: { version: l.merge.version } })
  const open = l.rows.filter((r) => r.choice === null).length
  if (open > 0 && !body.leaveOpen) throw refused('merge_open_rows', 'Rows have no choice yet. Choose for them, or say that they stay open.', { open })
  const waiting = l.rows.filter((r) => r.choice !== null && !isDone(l, r))
  if (waiting.length === 0) throw refused('merge_nothing_to_make', 'Every choice was carried out.')

  await lockProject(tx, projectId)
  const { nodes, documentOf, folderId } = await targetOf(tx, l)
  const byId = new Map(waiting.map((r) => [r.id, r]))
  const toMake = nodes.filter((n) => byId.has(n.row) && !documentOf.has(n.row))
  // said before anything is made, and not after half of it
  if (toMake.length > 0) checkRoom(ctx, await documentCounts(tx, projectId), toMake.length, 'feature')
  // a deleted feature keeps its name, so that it can come back
  const names = new Set((await tx.named('specs.product_merge.names')<{ name: string }>`select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null`).map((d) => d.name))
  const copied = new Set<string>()
  const below = new Map<string | null, string[]>()
  for (const node of toMake) {
    const row = byId.get(node.row)!
    const from = row.choice === 'side' ? leading(row) : undefined
    const name = nextFreeSpecName(slugifySpecName(node.name) || 'feature', (n) => names.has(n))
    names.add(name)
    const old = from && !from.gone && from.documentId ? await textOf(tx, from.documentId) : null
    let markdown: string | undefined
    if (old !== null) {
      const text = codeReferencesAsNames(old.markdown, old.repository)
      const ids = await claimOrRenumber(tx, { projectId, documentId: null, title: node.name }, ruleIdsOf(text), new Set())
      markdown = copyOf(replaceRuleIds(text, ids), node.name)
      copied.add(row.id)
    }
    const doc = await createProjectDoc(tx, ctx, actor, projectId, { kind: 'feature', name, title: node.name, ...(markdown === undefined ? { titleOnly: true } : { markdown }) })
    documentOf.set(row.id, doc.id)
    if (markdown !== undefined) await syncFeatureRules(tx, doc.id, l.at)
    if (markdown !== undefined && fullDepthOf(tx.orgId)) await copyDesign(tx, ctx, actor, { projectId, from: from!.documentId!, to: doc })
    // a parent comes before what is below it, so its feature is there
    const parent = node.parent === null ? folderId : (documentOf.get(node.parent) ?? folderId)
    below.set(parent, [...(below.get(parent) ?? []), doc.id])
  }
  for (const [parent, ids] of below) await placeNew(tx, projectId, parent, ids)

  await writeRows(tx, l.merge, waiting.map((r) => ({ ...r, version: r.version + 1, featureId: documentOf.get(r.id) ?? null, madeAt: l.at })), l.at)
  await touchMerge(tx, l.merge, l.at)
  for (const s of l.sides) {
    const settled = waiting.flatMap((r) =>
      r.features.filter((f) => f.side === s.side).map((f): SettledFeature => {
        const featureId = documentOf.get(r.id) ?? null
        if (r.choice === 'drop') return { itemId: f.itemId, decision: 'dropped', reason: r.reason, featureId: null, copied: false }
        const isCopy = copied.has(r.id) && r.side === f.side && leading(r)!.id === f.id
        // taken as it is; one that the target had before is compared by people, as in any parity plan
        if (r.side === f.side && !isCopy) return { itemId: f.itemId, decision: null, reason: null, featureId, copied: false }
        return { itemId: f.itemId, decision: isCopy ? 'kept' : 'changed', reason: isCopy ? null : r.reason, featureId, copied: isCopy }
      }),
    )
    await settleFeatures(tx, ctx, actor, projectId, s.planId, settled)
  }
  await recordMerge(tx, ctx, actor, l.merge, 'made', waiting.length)
  return { made: toMake.length, dropped: waiting.filter((r) => r.choice === 'drop').reduce((n, r) => n + r.features.length, 0) }
}

/** The design of a taken feature becomes the design of its copy. One that the person does not see, or that nobody wrote in, stays where it is. */
async function copyDesign(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, { projectId, from, to }: { projectId: string; from: string; to: Pick<ProjectDocRow, 'id' | 'name' | 'title'> }): Promise<void> {
  const [design] = await tx.named('specs.product_merge.design')<{ id: string; projectId: string; title: string; markdown: string }>`
    select id, project_id as "projectId", title, markdown from spec_documents where org_id = ${tx.orgId} and design_feature_id = ${from} and kind = 'system_design' and deleted_at is null`
  if (!design || (await isUnwritten(tx, { ...design, scope: 'feature' }))) return
  const text = await textOf(tx, design.id)
  const [name] = await freeDesignNames(tx, projectId, to.name!)
  if (!text || name === undefined) return
  const markdown = withFeatureName(copyOf(codeReferencesAsNames(text.markdown, text.repository), to.title), to.name!)
  await createProjectDoc(tx, ctx, actor, projectId, { kind: 'system_design', scope: 'feature', featureId: to.id, name, title: to.title, compose: () => markdown })
}

/** A text, and the full name of the repository that its code references point into. */
async function textOf(tx: OrgTx, documentId: string): Promise<{ markdown: string; repository: string | null } | null> {
  const [doc] = await tx.named('specs.product_merge.text')<{ markdown: string; repository: string | null }>`
    select d.markdown, (select g.full_name from spec_project_repositories c join repositories g on g.org_id = c.org_id and g.id = c.git_repository_id
                        where c.org_id = d.org_id and c.id = ${documentRepositorySql(tx)}) as repository
    from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  return doc ?? null
}
