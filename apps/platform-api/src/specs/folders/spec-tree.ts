/**
 * PGE-4: the one tree beside a document (docs/specs/spec-folders.md#the-tree-beside-a-document): the folders, specs, documents and
 * features of a project down to each single requirement, and what is open on each of them.
 *
 * - Two questions to the database, whatever the size of the project: what is there, and what is open. Texts are read and parsed
 *   once (`outlines.ts`).
 * - Both run as the reader, so the row-level security leaves out what they may not open, and what is open on it counts nowhere.
 * - Counting has a transaction of its own: when it fails, the tree comes without numbers (`counted: false`).
 * - A thing that is open is counted once in a document and once in a spec, however many places it has there. What is open only on the
 *   design of a spec is counted on the design: the designs have a tree of their own.
 * - DPH-6: with the switch `specs.full_depth`, how complete each page is stands beside it, counted like the Features page (`depth/numbers.ts`),
 *   from facts, so no text is read for it. When that fails, the tree comes without it.
 * - DGN-5: with the same switch, the features without a design have the place of one (`feature-designs/places.ts`), which counts nowhere.
 */
import type { Db } from '@nexgile/db'
import type { OpenFlags, PageDepth, SpecTree, TreeSearch } from '@nexgile/platform-client'
import { SPEC_TREE_LIMITS } from '@nexgile/platform-client'
import type { DocumentParts } from '@nexgile/spec-model/document-parts'
import { flowPhases, isGatedFlow, isPhaseApproved, parseWorkflowState } from '@nexgile/spec-model/flows'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { JsonText } from '../../http/bind-routes.ts'
import type { Logger } from '../../observability/logger.ts'
import { countFresh } from '../depth/fresh.ts'
import { pageDepths } from '../depth/numbers.ts'
import { designsByFeature, isPlace } from '../feature-designs/places.ts'
import { arrangeFeatures } from '../feature-tree.ts'
import { pendingSuggestions } from '../pending-suggestions.ts'
import { outlines, partsOf } from './outlines.ts'
import { readFlags, readTree, type FlagReader, type FlagRow, type TreeDocumentRow, type TreeRows, type TreeSpecRow } from './spec-tree-store.ts'

export interface TreeEnv {
  db: Pick<Db, 'withOrg'>
  logger: Pick<Logger, 'warn'>
}

/** What is open somewhere, by its id: whether it waits for the reader. */
class Open {
  private readonly flags = new Map<string, boolean>()

  add(flag: Pick<FlagRow, 'id' | 'mine'>): void {
    this.flags.set(flag.id, flag.mine || this.flags.get(flag.id) === true)
  }

  json(): OpenFlags {
    return { open: this.flags.size, mine: [...this.flags.values()].filter(Boolean).length }
  }
}

/** What is open, by document, by part of a document and by spec. */
class FlagsOf {
  private readonly documents = new Map<string, Open>()
  /** By document, then by part. */
  private readonly parts = new Map<string, Map<number, Open>>()
  private readonly specs = new Map<string, Open>()

  constructor(rows: readonly FlagRow[], documents: readonly TreeDocumentRow[], partsOfDocument: ReadonlyMap<string, DocumentParts>) {
    const byId = new Map(documents.map((d) => [d.id, d]))
    const at = <K>(map: Map<K, Open>, key: K) => map.get(key) ?? map.set(key, new Open()).get(key)!
    for (const row of rows) {
      const document = row.documentId === null ? null : byId.get(row.documentId)
      // on something that is gone, or that the reader does not see
      if (document === undefined) continue
      const specId = document ? document.specId : row.specId
      // the designs have a tree of their own
      if (specId && document?.kind !== 'design') at(this.specs, specId).add(row)
      if (!document) continue
      at(this.documents, document.id).add(row)
      const parts = partsOfDocument.get(document.id)
      const part = (row.anchor ? parts?.withAnchor(row.anchor) : null) ?? (row.quote ? parts?.withQuote(row.quote) : null)
      if (part !== null && part !== undefined) at(this.parts.get(document.id) ?? this.parts.set(document.id, new Map()).get(document.id)!, part).add(row)
    }
  }

  ofSpec = (id: string): OpenFlags => this.specs.get(id)?.json() ?? { open: 0, mine: 0 }
  ofDocument = (id: string): OpenFlags => this.documents.get(id)?.json() ?? { open: 0, mine: 0 }
  /** By the number of the part; undefined where nothing is open in any of them. */
  ofParts = (id: string): ReadonlyMap<number, Open> | undefined => this.parts.get(id)
}

/** Whether the phase of a spec's document is approved; null where nobody has to approve it. */
function agreedOn(spec: TreeSpecRow, kind: TreeDocumentRow['kind']): boolean | null {
  const state = parseWorkflowState(spec.workflow)
  const phase = kind as SpecDocKind
  return state && isGatedFlow(state.flow) && flowPhases(state.flow).includes(phase) ? isPhaseApproved(state, phase) : null
}

const isoOf = (timestamp: string) => new Date(timestamp).toISOString()

/** The folders with their places, without those of specs and documents that are in the bin. */
function contentsOf({ folders, places, specs, documents }: TreeRows, partial: boolean): SpecTree['tree'] {
  const live = new Set([...specs.map((s) => s.id), ...documents.map((d) => d.id)])
  return {
    folders: folders.map((f) => ({ ...f, description: partial ? null : f.description, updatedAt: isoOf(f.updatedAt) })),
    places: places.filter((p) => live.has(p.id)),
  }
}

/** What the reader may do in the tree. */
export interface TreeReader {
  orgId: string
  userId: string
  enabled: boolean
  mayEdit: boolean
  partial: boolean
  /** DPH-7: a feature is the one page of its name, and its changes stand below it. */
  onePage: boolean
  /** Null: nothing is counted for them. */
  flags: FlagReader
  /** `specs.full_depth` is on for them: how complete each page is. */
  depth: boolean
}

interface InDepth {
  depths: ReadonlyMap<string, PageDepth>
  /** The places of designs that nobody wrote yet; null: they could not be read. */
  places: NonNullable<SpecTree['designPlaces']> | null
}

/** How complete each page is, for the reader, and which feature has no design; nothing when it could not be counted. */
async function inDepth(env: TreeEnv, projectId: string, reader: TreeReader): Promise<InDepth> {
  if (!reader.depth) return { depths: new Map(), places: null }
  const about = { orgId: reader.orgId, projectId, userId: reader.userId, name: 'specs.contents.tree.depth' }
  return countFresh(env.db, about, async (tx) => ({
    depths: await pageDepths(tx, projectId),
    places: (await designsByFeature(tx, projectId)).filter(isPlace).map(({ featureId, name }) => ({ featureId, name })),
  })).catch((err: unknown) => {
    env.logger.warn('How complete the pages of a specification are could not be counted', { event: 'specs.contents.depth_failed', project_id: projectId, err })
    return { depths: new Map(), places: null }
  })
}

/** The parts of a text as JSON, as long as the text is kept (`outlines.ts`): a large product has 14,000 of them, and the tree is asked for all day. */
const jsonOfParts = new WeakMap<DocumentParts, string>()
function keptJson(of: DocumentParts): string {
  let json = jsonOfParts.get(of)
  if (json === undefined) jsonOfParts.set(of, (json = JSON.stringify(of.parts)))
  return json
}

/** The tree of a project for somebody who reads its documents, as the text that goes out. */
export async function specTree(env: TreeEnv, projectId: string, reader: TreeReader, rows: TreeRows): Promise<JsonText<SpecTree>> {
  const parts = await partsOf(env.db, reader, projectId, rows.documents)
  const counted = await env.db
    .withOrg(reader.orgId, async (tx) => ({ flags: await readFlags(tx, projectId, reader.flags), suggestions: await pendingSuggestions(tx, projectId) }), { userId: reader.userId, name: 'specs.contents.tree.flags' })
    .catch((err: unknown) => {
      env.logger.warn('What is open in a specification could not be counted', { event: 'specs.contents.flags_failed', project_id: projectId, err })
      return null
    })
  const { depths, places } = await inDepth(env, projectId, reader)
  const flags = new FlagsOf(counted?.flags ?? [], rows.documents, parts)
  /** `about` with what every document has, as JSON. */
  const documentJson = (id: string, about: object): string => {
    const of = parts.get(id)
    const suggestions = counted?.suggestions.get(id)
    const depth = depths.get(id)
    const open = flags.ofParts(id)
    const rest = JSON.stringify({ ...about, openFlags: flags.ofDocument(id), ...(suggestions ? { suggestions } : {}), ...(depth ? { depth } : {}), more: of?.more ?? 0 })
    // most of the ten thousand parts of a large product have nothing open: they go out as they are kept
    const own = !of ? '[]' : open ? JSON.stringify(of.parts.map((part, i) => (open.has(i) ? { ...part, openFlags: open.get(i)!.json() } : part))) : keptJson(of)
    return `${rest.slice(0, -1)},"parts":${own}}`
  }
  const ofSpec = Map.groupBy(rows.documents, (d) => d.specId)
  const features = arrangeFeatures(rows.documents.flatMap((d) => (d.kind === 'feature' ? [{ ...d, updatedAt: new Date(d.updatedAt) }] : [])))
  const shown = new Set(features.map((f) => f.id))
  const list = (of: readonly string[]) => `[${of.join(',')}]`
  const specs = rows.specs.map((spec) => {
    // one that the reader does not see is not told
    const featureIds = reader.onePage ? spec.featureIds.filter((id) => shown.has(id)) : []
    const about = { id: spec.id, slug: spec.slug, title: spec.title, type: spec.type, openFlags: flags.ofSpec(spec.id), ...(featureIds.length > 0 ? { featureIds } : {}) }
    const documents = (ofSpec.get(spec.id) ?? []).map((d) => documentJson(d.id, { id: d.id, kind: d.kind, agreed: agreedOn(spec, d.kind) }))
    return `${JSON.stringify(about).slice(0, -1)},"documents":${list(documents)}}`
  })
  const documents = (ofSpec.get(null) ?? []).flatMap((d) =>
    d.kind === 'product' || d.kind === 'steering' || d.kind === 'system_design' ? [documentJson(d.id, { id: d.id, kind: d.kind, name: d.name, title: d.title, ...(d.featureId ? { featureId: d.featureId } : {}) })] : [],
  )
  const about = {
    enabled: reader.enabled,
    mayEdit: reader.mayEdit,
    partial: reader.partial,
    counted: counted !== null,
    tree: contentsOf(rows, reader.partial),
    // a feature that was deleted between the two readings is in neither
    ...(places ? { designPlaces: places.filter((p) => shown.has(p.featureId)) } : {}),
    ...(reader.onePage ? { onePage: true as const } : {}),
  }
  const ofFeatures = features.map((f) => documentJson(f.id, { id: f.id, name: f.name, title: f.title, parentId: f.treeParentId, position: f.position ?? '' }))
  return new JsonText(`${JSON.stringify(about).slice(0, -1)},"specs":${list(specs)},"documents":${list(documents)},"features":${list(ofFeatures)}}`)
}

/** The documents that have parts with all of the words of `text`, in their name or in what they say, and those parts. */
export async function searchTree(env: TreeEnv, projectId: string, reader: Pick<TreeReader, 'orgId' | 'userId'>, rows: TreeRows, text: string): Promise<TreeSearch> {
  const parts = await partsOf(env.db, reader, projectId, rows.documents)
  const found = [...parts].flatMap(([id, of]) => {
    const hits = of.withWords(text)
    return hits.length > 0 ? [{ id, parts: hits.map((i) => of.parts[i]!.id) }] : []
  })
  return { documents: found.slice(0, SPEC_TREE_LIMITS.found), more: Math.max(0, found.length - SPEC_TREE_LIMITS.found) }
}

/** What the reader sees of the project, in their transaction: the texts that are not kept come along. */
export const treeRows = (tx: Parameters<typeof readTree>[0], projectId: string): Promise<TreeRows> => readTree(tx, projectId, (kind, sha) => outlines.get(kind, sha))
