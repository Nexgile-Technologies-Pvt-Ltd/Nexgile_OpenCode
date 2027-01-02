/**
 * DGN-4: the features on the map of a project's system, and what stands behind one box or one feature of it
 * (docs/specs/design-documents.md#the-features-on-the-map).
 *
 * - The numbers of a feature are those of its page and of the list of features: `featureNumbers` counts them once for all three.
 * - **Somebody with a role on a part of the project** may not read the designs, and so not the map. They get the features that they may read, and of the map
 *   what these stand on: the names of those parts, and boxes without a word for the rest (`maskedMap`). Where a feature of theirs lives is worked
 *   out from the whole project (`wholeProject`); the lines, the documents and the state behind it are not answered.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import { CLOUD_RUN_ACTIVE_STATUSES, MAP_FEATURE_LIMITS, type DesignMapWork, type FeatureNumbers, type FindingKind, type MapAbout, type MapCode, type MapFeature, type MapFeaturePlaces, type MapPart, type MapStep } from '@nexgile/platform-client'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { lastTelling, type LastResult } from '../connections/details.ts'
import { featureNumbers } from '../depth/numbers.ts'
import { requireProjectDoc } from '../project-docs.ts'
import { filePage } from '../repo-sync/host-pages.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { boxFinder, buildMap, documentJson, HIDDEN_REPOSITORY, levelOf, type MapBox, type Place, type SystemMap } from './build.ts'
import { codeOfFeatures, readFeatureFacts, writeSaid, type FeatureFacts } from './feature-facts.ts'
import { boxesOfCode, placesOfFeatures, sayPlaces, type PlacesOfFeature } from './feature-places.ts'
import { shortened } from './facts.ts'
import { readMap, type MapOptions } from './read.ts'
import { wayOf } from './way.ts'
import { ofToday } from '../past-work/today.ts'

export interface MapReader {
  userId: string
  /** The reader may read the project's test cases. */
  tests: boolean
  /** The reader has a role on a part of the project only. */
  isForParts: boolean
  /** The reader may know what agents do now; a guest of the project may not. */
  runs: boolean
}

interface FeaturesOnMap {
  map: SystemMap
  facts: FeatureFacts[]
  places: Map<string, PlacesOfFeature>
}

/** The map with every live feature on it. For somebody with a part it is read as a whole, and nothing of it may be answered as it is. */
async function featuresOnMap(tx: OrgTx, projectId: string, options: MapOptions, isForParts: boolean): Promise<FeaturesOnMap> {
  const read = async (): Promise<FeaturesOnMap> => {
    const map = buildMap(await readMap(tx, projectId, { ...options, oddities: false }))
    const facts = await readFeatureFacts(tx, projectId, new Set(map.input.documents.map((d) => d.id)))
    return { map, facts, places: placesOfFeatures(map, facts) }
  }
  return isForParts ? wholeProject(tx, read) : read()
}

const saidOf = (f: FeatureFacts | undefined): Pick<MapFeature, 'said' | 'version'> => ({
  said: f?.said && f.said.lives.length + f.said.notHere.length > 0 ? { by: f.said.by, at: f.said.at.toISOString() } : null,
  version: f?.said?.version ?? 0,
})
const NOWHERE: PlacesOfFeature = { boxes: [], lost: [] }

const featureJson = (n: FeatureNumbers, on: PlacesOfFeature, facts: FeatureFacts | undefined): MapFeature => ({
  id: n.id,
  name: n.name,
  title: n.title,
  parentId: n.parentId,
  flags: n.flags,
  work: n.work,
  hasTests: n.hasTests,
  code: n.code.count,
  boxes: on.boxes,
  lost: on.lost.slice(0, MAP_FEATURE_LIMITS.places),
  ...saidOf(facts),
})

/** The map as far as somebody with a part may know it: the parts that these features live on by name, the others as boxes without a word, and ids that mean nothing. */
export function maskedMap(map: SystemMap, features: readonly PlacesOfFeature[]): { part: MapPart; idOf: (box: string) => string; boxOf: (id: string) => string | null } {
  const system = levelOf(map, 'system')!
  const parts = system.boxes.filter((b) => b.parent === null)
  const top = new Map(system.boxes.map((b) => [b.id, b.parent ?? b.id]))
  const ids = new Map(parts.map((b, i) => [b.id, `part:${i + 1}`]))
  const back = new Map([...ids].map(([box, id]) => [id, box]))
  const idOf = (box: string) => ids.get(top.get(box)!)!
  const named = new Set(features.flatMap((f) => f.boxes.map((b) => top.get(b.box)!)))
  return {
    part: {
      boxes: parts.map((b) => ({ id: ids.get(b.id)!, name: named.has(b.id) ? b.name : null, kind: named.has(b.id) ? b.kind : null, place: b.place })),
      // what goes over an arrow is a word of the designs: only between two parts of theirs
      arrows: system.arrows.flatMap((a) => (ids.has(a.from) && ids.has(a.to) ? [{ from: ids.get(a.from)!, to: ids.get(a.to)!, word: named.has(a.from) && named.has(a.to) ? a.word : null }] : [])),
    },
    idOf,
    boxOf: (id) => back.get(id) ?? null,
  }
}

/** Places of a feature on the masked map: each part once, and not why. */
const maskedPlaces = (on: PlacesOfFeature, idOf: (box: string) => string): PlacesOfFeature => ({ boxes: [...new Set(on.boxes.map((b) => idOf(b.box)))].map((box) => ({ box, by: ['design'], files: 0 })), lost: [] })

export async function mapFeatures(tx: OrgTx, projectId: string, reader: MapReader, options: MapOptions): Promise<{ items: MapFeature[]; part: MapPart | null }> {
  const { items } = await featureNumbers(tx, projectId, reader)
  const { map, facts, places } = await featuresOnMap(tx, projectId, options, reader.isForParts)
  if (!reader.isForParts) {
    const factsOf = new Map(facts.map((f) => [f.id, f]))
    return { items: items.map((n) => featureJson(n, places.get(n.id) ?? NOWHERE, factsOf.get(n.id))), part: null }
  }
  const { part, idOf } = maskedMap(map, items.map((n) => places.get(n.id) ?? NOWHERE))
  return { items: items.map((n) => featureJson(n, maskedPlaces(places.get(n.id) ?? NOWHERE, idOf), undefined)), part }
}

// ── what stands behind one box, or one feature ──────────────────────────────

const ids = (tx: OrgTx, values: readonly string[]) => tx.fragment`array(select v::uuid from jsonb_array_elements_text((${{ v: [...values] }}::jsonb) -> 'v') as v)`
const MAX = MAP_FEATURE_LIMITS.about

/** The open findings on the pages of these features, as `openFindingCounts` counts them, the newest first. */
async function flagsOf(tx: OrgTx, features: readonly string[]): Promise<MapAbout['flags']> {
  const rows = await tx.named('specs.map_features.flags')<{ threadId: string; documentId: string; kind: FindingKind; words: string | null; at: Date; count: number }>`
    select t.id as "threadId", t.document_id as "documentId", t.kind, t.created_at as at, count(*) over ()::int as count,
      (select left(c.body, 2000) from spec_comments c where c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null order by c.seq limit 1) as words
    from spec_comment_threads t where t.org_id = ${tx.orgId} and t.document_id = any(${ids(tx, features)}) and t.status = 'open' and t.kind is not null
    order by t.created_at desc, t.id limit ${MAX}`
  return { count: rows[0]?.count ?? 0, items: rows.map(({ count: _, words, at, ...r }) => ({ ...r, words: shortened(plainHeading(words ?? ''), MAP_FEATURE_LIMITS.wordChars), at: at.toISOString() })) }
}

/** The items of these features that are not done: those of their changes, and those that were made from their pages. What is being worked on comes first. */
async function workOf(tx: OrgTx, projectId: string, features: readonly string[], runs: boolean): Promise<MapAbout['work']> {
  const running = tx.fragment`${`{${CLOUD_RUN_ACTIVE_STATUSES.join(',')}}`}::text[]`
  const rows = await tx.named('specs.map_features.work')<DesignMapWork & { count: number }>`
    with tied as (
      select i.id from spec_feature_links l join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null join work_items i on i.org_id = l.org_id and i.spec_id = l.spec_id
      where l.org_id = ${tx.orgId} and l.document_id = any(${ids(tx, features)})
      union
      select i.id from work_item_context_links l join work_items i on i.org_id = l.org_id and i.id = l.item_id and i.spec_id is null
      where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.document_id = any(${ids(tx, features)})
    ), run as (
      select x.item, (array_agg(x.status order by x.at desc))[1] as status from (
        select r.work_item_id as item, r.status, r.created_at as at from work_item_runs r where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.work_item_id is not null and r.status = any(${running})
        union all
        select m.item_id, r.status, r.created_at from work_item_runs r join work_item_run_items m on m.org_id = r.org_id and m.run_id = r.id where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.status = any(${running})
      ) x where ${runs} group by x.item)
    select i.id, p.key || '-' || i.number as key, left(i.title, 300) as title, i.status, run.status as run, count(*) over ()::int as count
    from tied join work_items i on i.org_id = ${tx.orgId} and i.id = tied.id join spec_projects p on p.org_id = i.org_id and p.id = i.project_id left join run on run.item = i.id
    where i.status not in ('done', 'canceled') and ${ofToday(tx, 'i')}
    order by (run.status = 'needs_you') desc nulls last, (run.status is not null) desc, (i.status in ('in_progress', 'in_review')) desc, i.number limit ${MAX}`
  return { count: rows[0]?.count ?? 0, items: rows.map(({ count: _, ...r }) => r) }
}

/** The test cases that check these features: one of their rules, or a criterion of a change of them. Those that failed come first, then those that never ran. */
async function testsOf(tx: OrgTx, features: readonly string[]): Promise<NonNullable<MapAbout['tests']>> {
  const rows = await tx.named('specs.map_features.tests')<{ id: string; number: number; title: string; last: LastResult | null; count: number }>`
    with tied as (
      select t.case_id from test_case_rules t join feature_rules r on r.org_id = t.org_id and r.id = t.rule_id and r.gone_at is null
      where t.org_id = ${tx.orgId} and t.status = 'accepted' and r.document_id = any(${ids(tx, features)})
      union
      select t.case_id from spec_feature_links l join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null join test_case_criteria t on t.org_id = l.org_id and t.spec_id = l.spec_id
      where l.org_id = ${tx.orgId} and l.document_id = any(${ids(tx, features)})
    )
    select x.*, count(*) over ()::int as count from (select c.id, c.number, left(c.title, 300) as title, ${lastTelling(tx)} as last from tied join test_cases c on c.org_id = ${tx.orgId} and c.id = tied.case_id and c.deleted_at is null) x
    order by case x.last ->> 'result' when 'fail' then 0 when 'blocked' then 1 when 'pass' then 3 else 2 end, x.number limit ${MAX}`
  return { count: rows[0]?.count ?? 0, items: rows.map(({ last, count: _, ...r }) => ({ ...r, result: last?.result ?? null, at: last ? new Date(last.at).toISOString() : null })) }
}

/** The lines that these features name, in the boxes `within` (null: anywhere), with where each is opened. */
async function codeOf(tx: OrgTx, projectId: string, on: FeaturesOnMap, features: readonly string[], within: ReadonlySet<string> | null, nameOf: (id: string | null) => string | null): Promise<MapAbout['code']> {
  const { map } = on
  const boxesAt = boxFinder(map.boxes, { whole: true })
  const factsOf = new Map(on.facts.map((f) => [f.id, f]))
  const boxesFor = new Map(features.map((id) => [id, boxesOfCode(boxesAt, factsOf.get(id)?.code ?? [])]))
  const isIn = (feature: string, at: Place) => within === null || boxesFor.get(feature)!(at).some((box) => within.has(box))
  const lines = await codeOfFeatures(tx, projectId, features, new Map(features.map((id) => [id, factsOf.get(id)?.designs ?? []])))
  const withLines = new Set(lines.map((l) => l.featureId))
  const all = [
    ...lines.map((l) => ({ ...l, repository: nameOf(l.repositoryId) ?? l.repository, path: l.path.replace(/\/+$/, '') })),
    // of a feature whose page names no line yet: what the run read for it
    ...features.flatMap((id) => (withLines.has(id) ? [] : (factsOf.get(id)?.code ?? []).map((p) => ({ featureId: id, repository: p.repository, path: p.path, lineFrom: null, lineTo: null, commit: null, routine: null })))),
  ]
  const found = new Map<string, MapCode>()
  const files = new Set<string>()
  for (const { featureId, repository, path, lineFrom, lineTo, commit, routine } of all) {
    if (!isIn(featureId, { repository, path })) continue
    const file = `${repository?.toLowerCase() ?? ''}//${path}`
    files.add(file)
    const key = `${file}:${lineFrom ?? ''}-${lineTo ?? ''}`
    const there = found.get(key)
    if (there) {
      if (!there.features.includes(featureId) && there.features.length < MAX) there.features.push(featureId)
      continue
    }
    const host = repository === null ? undefined : map.input.hosts?.get(repository.toLowerCase())
    const url = !host ? null : commit !== null && lineFrom !== null ? codeLinesUrl(host, { path, lineFrom, lineTo: lineTo ?? lineFrom, commit, routine }) : filePage(host, { path, commit: null, branch: host.branch, from: lineFrom, to: lineTo })
    found.set(key, { repository: repository === null || repository.startsWith(HIDDEN_REPOSITORY) ? null : repository.slice(0, 512), path: path.slice(0, 1024), lineFrom, lineTo, url, features: [featureId] })
  }
  return { count: found.size, files: files.size, items: [...found.values()].slice(0, MAX) }
}

/** The features themselves and everything below them. */
function withBelow(facts: readonly Pick<FeatureFacts, 'id' | 'parentId'>[], id: string): string[] {
  const below = Map.groupBy(facts.filter((f) => f.parentId !== null), (f) => f.parentId!)
  const out = new Set([id])
  for (const at of out) for (const f of below.get(at) ?? []) out.add(f.id)
  return [...out]
}

const noSuchBox = () => new ApiError('not_found', 'The map has no such box. It may have another name by now: open the whole system.')

export async function aboutMap(tx: OrgTx, projectId: string, reader: MapReader, options: MapOptions, at: { box?: string | undefined; feature?: string | undefined }, nameOf: () => Promise<(id: string | null) => string | null>): Promise<MapAbout> {
  // what the reader may read: for somebody with a part it is less than what stands on the map
  const readable = await tx.named('specs.map_features.readable')<{ id: string; parentId: string | null }>`
    select d.id, d.parent_id as "parentId" from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null order by d.id`
  const mine = new Set(readable.map((r) => r.id))
  if (at.feature !== undefined && !mine.has(at.feature)) throw new ApiError('not_found')
  const on = await featuresOnMap(tx, projectId, options, reader.isForParts)
  const { map, places } = on

  let box: MapBox | null = null
  if (at.box !== undefined) {
    const id = reader.isForParts ? maskedMap(map, []).boxOf(at.box) : at.box
    box = map.boxes.find((b) => b.id === id) ?? null
    if (!box) throw noSuchBox()
  }
  const within = box ? new Set([box.id, ...map.boxes.flatMap((b) => (b.parent === box.id ? [b.id] : []))]) : null
  const features = within ? readable.flatMap((r) => ((places.get(r.id)?.boxes ?? []).some((b) => within.has(b.box)) ? [r.id] : [])) : withBelow(readable, at.feature!)

  const flags = await flagsOf(tx, features)
  const work = await workOf(tx, projectId, features, reader.runs)
  const tests = reader.tests ? await testsOf(tx, features) : null
  const behind = { features, flags, work, tests }
  if (reader.isForParts) return { ...behind, code: { count: 0, files: 0, items: [] }, designs: [], way: [] }

  const documents = new Map(map.input.documents.map((d) => [d.id, d]))
  const factsOf = new Map(on.facts.map((f) => [f.id, f]))
  const designs = [...new Set([...(box?.documents ?? []), ...features.flatMap((id) => (factsOf.get(id)?.designs ?? []).flatMap((d) => documents.get(d) ?? []))])]
  // the lasting design of the feature before those of its changes
  const own = at.feature === undefined ? [] : (factsOf.get(at.feature)?.designs ?? []).flatMap((d) => documents.get(d) ?? []).sort((a, b) => Number(b.scope === 'feature') - Number(a.scope === 'feature'))
  let way: MapStep[] = []
  for (const design of own) {
    const [text] = await tx.named('specs.map_features.design')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${design.id}`
    way = text ? wayOf(map, design.id, text.markdown) : []
    if (way.length > 0) break
  }
  return { ...behind, code: await codeOf(tx, projectId, on, features, within, await nameOf()), designs: designs.slice(0, MAX).map(documentJson), way }
}

// ── a person's word ─────────────────────────────────────────────────────────

export async function placeFeature(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor & { userId: string },
  documentId: string,
  change: { add: readonly string[]; remove: readonly string[]; version: number },
  optionsOf: (projectId: string) => MapOptions,
): Promise<{ projectId: string; places: MapFeaturePlaces }> {
  const doc = await requireProjectDoc(tx, documentId, { lock: true })
  const { projectId } = doc
  const map = buildMap(await readMap(tx, projectId, { ...optionsOf(projectId), oddities: false }))
  const onMap = new Set(map.input.documents.map((d) => d.id))
  const read = async () => (await readFeatureFacts(tx, projectId, onMap, documentId))[0]
  const facts = await read()
  if (doc.kind !== 'feature' || !facts) throw new ApiError('conflict', 'Only a feature that the product has lives somewhere on the map.', { details: { reason: 'not_feature' } })
  const now = sayPlaces(map, facts, change)
  if ('unknown' in now) throw noSuchBox()
  const answer = (f: FeatureFacts): { projectId: string; places: MapFeaturePlaces } => ({ projectId, places: { id: documentId, ...placesOfFeatures(map, [f]).get(documentId)!, ...saidOf(f) } })
  // it says that already: the same request twice, or two people who agree
  if (!now.isChanged) return answer(facts)
  if (now.said.lives.length > MAP_FEATURE_LIMITS.places || now.said.notHere.length > MAP_FEATURE_LIMITS.places) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.add', message: `at most ${MAP_FEATURE_LIMITS.places} places can be said of a feature` }] })
  }
  const at = new Date(ctx.now())
  if (change.version !== (facts.said?.version ?? 0) || !(await writeSaid(tx, { projectId, documentId, userId: actor.userId, now: at }, now.said, change.version))) {
    throw new ApiError('conflict', 'Somebody else said where this feature lives in the meantime. Look at the map again.', { details: { reason: 'changed_meanwhile', by: facts.said?.by ?? null } })
  }
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.feature.placed',
    objectType: 'spec_document',
    objectId: documentId,
    documentId,
    ...eventActor(actor),
    data: { project_id: projectId, added: change.add.length, removed: change.remove.length },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, at)
  return answer((await read())!)
}
