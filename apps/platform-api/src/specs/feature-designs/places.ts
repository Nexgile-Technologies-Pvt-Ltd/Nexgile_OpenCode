/**
 * DGN-5: the place of a design that nobody has written yet (docs/specs/features.md#how-a-feature-works-inside). A feature of the product has
 * one from the start: Designs shows it where the feature stands, and its page says what belongs there. In the database there is nothing
 * of it until somebody writes the first word (`beginDesign`) or lets the agent draft it (`writeDesigns`), so 200 new features make no
 * empty page, and no count, limit, export or search meets one.
 *
 * - A feature that only holds others together, with no text of its own, has no place: there is nothing to say how it works.
 * - The name of the place is the name that the document will have, so its address stays the same when the page is made.
 * - Two people who begin at the same moment get one page: the project's row is locked, and the second is told of the first.
 *
 * Behind `specs.full_depth`.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import type { DesignPlace, FeatureOfDesigns } from '@nexgile/platform-client'
import { serializeSpecDoc } from '@nexgile/spec-editor'
import { startParts, withFirstWords } from '@nexgile/spec-model/feature-design'
import { ApiError } from '../../http/errors.ts'
import { arrangeFeatures } from '../feature-tree.ts'
import { createProjectDoc, lockProject, requireProjectDoc, startOfProjectDoc, type ProjectDocRow } from '../project-docs.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { firstFree, freeDesignNames } from './names.ts'

interface PlaceRow {
  id: string
  name: string
  title: string
  parentId: string | null
  position: string | null
  updatedAt: Date
  isWritten: boolean
  /** The design that is there; null for none, or for one that the reader does not see. */
  design: string | null
  hasDesign: boolean
}

/** The live features of a project in the order of their tree, each with its design or the place of one; one that only holds others together has its name alone. */
export async function designsByFeature(tx: OrgTx, projectId: string): Promise<FeatureOfDesigns[]> {
  const rows = await tx.named('specs.feature_designs.by_feature')<PlaceRow>`
    with designs as materialized (
      select design_feature_id as id, name from spec_documents
      where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'system_design' and design_feature_id is not null and deleted_at is null)
    select f.id, f.name, left(f.title, 200) as title, f.parent_id as "parentId", f.position, f.updated_at as "updatedAt", coalesce(f.is_written, false) as "isWritten", d.name as design, d.id is not null as "hasDesign"
    from spec_documents f left join designs d on d.id = f.id
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.kind = 'feature' and f.deleted_at is null and f.retired_at is null`
  if (rows.length === 0) return []
  // a design that the reader does not see is no empty place, and the names of all of them are taken
  const taken = await wholeProject(tx, () => tx.named('specs.feature_designs.all_names')<{ name: string; featureId: string | null }>`
    select name, case when deleted_at is null then design_feature_id end as "featureId" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'system_design' and spec_id is null and name is not null`)
  const names = new Set(taken.map((row) => row.name))
  // the name of another feature is for that one's design
  const others = new Set([...names, ...rows.map((row) => row.name)])
  const designed = new Set(taken.map((row) => row.featureId))
  const byId = new Map(rows.map((row) => [row.id, row]))
  const above = new Set(rows.map((row) => row.parentId))
  const all = arrangeFeatures(rows).map((feature): FeatureOfDesigns => {
    const row = byId.get(feature.id)!
    const about = { featureId: row.id, title: row.title, level: feature.level }
    if (row.hasDesign) return { ...about, name: row.design, isPlace: false }
    if (designed.has(row.id) || (above.has(row.id) && !row.isWritten)) return { ...about, name: null, isPlace: false }
    return { ...about, name: names.has(row.name) ? firstFree(row.name, others) : row.name, isPlace: true, hasText: row.isWritten }
  })
  // a name alone leads nowhere: it stays for what is below it
  const shown: FeatureOfDesigns[] = []
  for (const one of all.reverse()) if (one.name !== null || (shown.at(-1)?.level ?? 0) > one.level) shown.push(one)
  return shown.reverse()
}

export const isPlace = (one: FeatureOfDesigns): one is FeatureOfDesigns & { name: string } => one.isPlace && one.name !== null

/** The place that is called `name`, or was under an earlier name of its feature; null when there is none (any more). */
export async function placeCalled(tx: OrgTx, ctx: SpecsContext, projectId: string, name: string): Promise<DesignPlace | null> {
  const places = (await designsByFeature(tx, projectId)).filter(isPlace)
  let found = places.find((one) => one.name === name)
  if (!found) {
    const [renamed] = await tx.named('specs.feature_designs.place_before')<{ id: string }>`
      select id from spec_documents
      where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and deleted_at is null and retired_at is null and former_names && array[${name}, ${name.replace(/-\d+$/, '')}]::text[]
      order by updated_at desc, id limit 1`
    found = places.find((one) => one.featureId === renamed?.id)
  }
  if (!found) return null
  const [feature] = await tx.named('specs.feature_designs.place_feature')<{ name: string }>`select name from spec_documents where org_id = ${tx.orgId} and id = ${found.featureId}`
  if (!feature) return null
  const start = await startOfProjectDoc(tx, ctx, projectId, { kind: 'system_design', scope: 'feature', featureId: found.featureId, name: found.name, title: found.title })
  return { featureId: found.featureId, featureName: feature.name, featureTitle: found.title, name: found.name, hasText: found.hasText === true, ...startParts(start) }
}

/** The names for the design of a feature, the one of its place first, so that its address stays the same when the page is made. */
export async function namesForDesign(tx: OrgTx, projectId: string, feature: { id: string; name: string }): Promise<string[]> {
  const place = (await designsByFeature(tx, projectId)).find((one) => one.featureId === feature.id)?.name
  return [...new Set([...(place ? [place] : []), ...(await freeDesignNames(tx, projectId, feature.name))])]
}

/** What somebody typed, as Markdown that shows it as they typed it: each line is a paragraph, and no sign in it means anything. */
const typedText = (text: string): string => {
  const lines = text.split(/\r\n?|\n/).map((line) => line.trim()).filter((line) => line !== '')
  return serializeSpecDoc({ type: 'doc', content: lines.map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })) }).trim()
}

/**
 * The first words of a feature's design, and with them its page. One that is there already is answered as it is (`isNew: false`): the words
 * are then for its editor, where nothing of the other person's is lost.
 */
export async function beginDesign(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, featureId: string, text: string): Promise<{ doc: ProjectDocRow; isNew: boolean }> {
  await lockProject(tx, projectId)
  const [feature] = await tx.named('specs.feature_designs.begun')<{ name: string; title: string; designId: string | null }>`
    select f.name, f.title, d.id as "designId" from spec_documents f left join spec_documents d on d.org_id = f.org_id and d.design_feature_id = f.id and d.deleted_at is null
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.id = ${featureId} and f.kind = 'feature' and f.deleted_at is null and f.retired_at is null`
  if (!feature) throw new ApiError('not_found')
  if (feature.designId) return { doc: await requireProjectDoc(tx, feature.designId), isNew: false }
  const markdown = typedText(text)
  for (const name of await namesForDesign(tx, projectId, { id: featureId, name: feature.name })) {
    try {
      const doc = await createProjectDoc(tx, ctx, actor, projectId, { kind: 'system_design', scope: 'feature', featureId, name, title: feature.title, compose: (start) => withFirstWords(start, markdown) })
      return { doc, isNew: true }
    } catch (err) {
      // another document of the project is exported to the file of this name: the next name has a file of its own
      if (!(err instanceof ApiError) || err.code !== 'export_path_taken') throw err
    }
  }
  throw new ApiError('name_taken')
}
