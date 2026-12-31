/**
 * PGE-4: the one tree beside a document, with no React: which nodes it has, what a search and a filter leave of them, the rows that
 * show, and what a key does on one.
 *
 * - The folders, specs and documents are those of the contents (`model.ts`), in the same order. The product overview, where nobody
 *   put it in a folder, stands first; the features come last, below one another as on the Features page.
 * - A document opens to its requirements. One without requirements opens to its headings.
 * - Beside a design the tree has the designs only: those of the specs and of the system, in their folders. How each feature works
 *   inside comes last, in a group of its own (MAP-4). DGN-5, where the server names the places (`designPlaces`): in that group each feature
 *   stands where it stands among the features, with its design, or with the place where somebody will write it. A place counts nowhere.
 * - A folder's number is the sum of what stands directly in it. A feature's is its own.
 * - DPH-7, where the server says `onePage`: each name stands there once. The features come right after the overview, one with others below it
 *   looks like a folder, and a spec stands below the feature that it changes, under **Changes**, wherever its folder is. A folder that holds
 *   nothing else is left out.
 */
import type { DocumentPart, OpenFlags, PageDepth, SpecFolder, SpecTree, TreeDocument, TreeFeature, TreeSpec } from '@nexgile/platform-client'
import { searchWords } from '@nexgile/spec-model/document-parts'
import { arrangeContents, contentsKey, looseItems, type ContentsItem } from '@nexgile/spec-model/spec-contents'
import { documentsApart } from '../by-name'
import { designDocPath, designPath, featurePath, projectDocPath, projectPath, SPEC_DOCUMENT_KINDS, specPath } from '../paths'
import { restOfName } from './names-apart'

export type TreeHalf = 'requirements' | 'designs'

/** Which documents the tree shows. */
export const TREE_CHOICES = ['all', 'flags', 'mine', 'notAgreed'] as const
export type TreeChoice = (typeof TREE_CHOICES)[number]
export interface TreeFilter {
  text: string
  only: TreeChoice
}
export const NO_TREE_FILTER: TreeFilter = { text: '', only: 'all' }
export const isTreeFiltered = (filter: TreeFilter): boolean => filter.only !== 'all' || searchWords(filter.text) !== ''

/** Where the address has the part of a document: `<document>#REQ-SAV-001`, `#3`, `#words-we-use`. */
export const partHash = (anchor: string): string => `#${encodeURIComponent(anchor.replace(/^#/, ''))}`

/** The tree's part of a document that `hash` names. */
export function anchorOfHash(parts: readonly DocumentPart[], hash: string): string | null {
  if (hash.length < 2) return null
  let wanted = hash.slice(1)
  try {
    wanted = decodeURIComponent(wanted)
  } catch {
    // not written by us: compared as it stands
  }
  return parts.find((p) => p.id === wanted || p.id === `#${wanted}`)?.id ?? null
}

/** A spec or a document of the project, with where it is. */
export interface TreeItem extends ContentsItem {
  spec?: TreeSpec
  document?: TreeDocument
}

interface NodeBase {
  key: string
  title: string
  /** How a narrow row shows the title of a document that another one has too: the end is never cut off. */
  inShort?: { title: string; end: string }
  href: string | null
  flags: OpenFlags
  /** Changes of its text that wait to be accepted or rejected; of a folder: of all documents in it. */
  suggestions?: number
  /** DPH-6: cases without an answer on its page; of a folder: on all pages in it. */
  openCases?: number
  /** How complete its page is. */
  depth?: PageDepth
  children: TreeNode[]
  /** With a filter: it is there for what is below it. */
  onTheWay?: boolean
  /** With a filter: what is below it shows before anybody opened it. */
  startsOpen?: boolean
}
export interface FolderNode extends NodeBase {
  kind: 'folder'
  folder: SpecFolder
}
export interface ItemNode extends NodeBase {
  kind: 'item'
  item: TreeItem
  /** The document whose parts stand below it, and whether it is agreed; null where nobody has to agree. */
  documentId: string
  agreed: boolean | null
  /** It stands with what it belongs to, wherever its folder is (MAP-4): nobody moves it here. */
  isFixed?: boolean
  /** DGN-5: the design of a feature that holds others together: theirs stand below it. */
  isGroup?: boolean
}
/** DGN-5: a feature among the designs that has no page there: the place of one, or without `href`, only what stands below it. */
export interface PlaceNode extends NodeBase {
  kind: 'place'
  feature: TreeFeature
  /** What the design will be called. */
  name: string | null
}
export interface FeatureNode extends NodeBase {
  kind: 'feature'
  feature: TreeFeature
  documentId: string
  /** DPH-7: it holds others together, as a folder does. */
  isGroup?: boolean
}
/** DPH-7: the specs that change a feature, below it. */
export interface ChangesNode extends NodeBase {
  kind: 'changes'
  children: ItemNode[]
}
export interface FeaturesNode extends NodeBase {
  kind: 'features'
}
export interface PartNode extends NodeBase {
  kind: 'part'
  part: DocumentPart
  documentId: string
}
/** The parts of a document that the tree leaves out, because it has too many. */
export interface MoreNode extends NodeBase {
  kind: 'more'
  count: number
}
export type TreeNode = FolderNode | ItemNode | PlaceNode | FeatureNode | FeaturesNode | ChangesNode | PartNode | MoreNode

export const FEATURES_KEY = 'features'
export const changesKey = (featureId: string): string => `changes:${featureId}`
/** What the groups of the tree are called, in the language of the reader. */
export interface GroupNames {
  features: string
  changes: string
}
/** Beside a design: how each feature works inside. */
export const FEATURE_DESIGNS_KEY = 'feature-designs'
const NOTHING: OpenFlags = { open: 0, mine: 0 }
const sumOf = (nodes: readonly TreeNode[]): OpenFlags => nodes.reduce((sum, { flags }) => ({ open: sum.open + flags.open, mine: sum.mine + flags.mine }), NOTHING)

const suggestedIn = (nodes: readonly { suggestions?: number }[]): number => nodes.reduce((sum, { suggestions = 0 }) => sum + suggestions, 0)
const casesIn = (nodes: readonly { openCases?: number }[]): number => nodes.reduce((sum, { openCases = 0 }) => sum + openCases, 0)
/** What a row says of its page. */
const depthIn = ({ depth }: { depth?: PageDepth }) => (depth ? { depth, openCases: depth.open } : {})

/** BIG-1: a longer tree says how many features, specs and documents it has and how many stand below each row, and its search is open from the start. */
export const LONG_SPEC_TREE = 200

/** How many features, specs and documents stand below each row that has some; the parts of a text are none of them. */
export function countsBelow(nodes: readonly TreeNode[]): Map<string, number> {
  const counts = new Map<string, number>()
  const count = (node: TreeNode): number => {
    const below = node.children.reduce((sum, child) => sum + count(child), 0)
    if (below > 0) counts.set(node.key, below)
    return below + (node.kind === 'feature' || node.kind === 'item' ? 1 : 0)
  }
  for (const node of nodes) count(node)
  return counts
}

/** The specs and documents with the place that the tree gives them. */
export function treeItems(tree: Pick<SpecTree, 'specs' | 'documents' | 'tree'>): TreeItem[] {
  const places = new Map(tree.tree.places.map((p) => [contentsKey(p), p]))
  const at = (kind: TreeItem['kind'], id: string) => {
    const place = places.get(`${kind}:${id}`)
    return { kind, id, folderId: place?.folderId ?? null, position: place?.position ?? null }
  }
  return [
    ...tree.specs.map((spec): TreeItem => ({ ...at('spec', spec.id), title: spec.title, spec })),
    ...tree.documents.map((document): TreeItem => ({ ...at('document', document.id), title: document.title, document })),
  ]
}

/** Where the pages of a project are. */
export interface TreePlace {
  orgSlug: string
  projectKey: string
}

/** The half of the tree that belongs beside the page at `path`. */
export function halfAt({ orgSlug, projectKey }: TreePlace, path: string): TreeHalf {
  const designs = designPath(orgSlug, projectKey)
  if (path === designs || path.startsWith(`${designs}/`)) return 'designs'
  const specs = `${projectPath(orgSlug, projectKey)}/s/`
  return path.startsWith(specs) && path.slice(specs.length).split('/')[1] === 'design' ? 'designs' : 'requirements'
}

/** The document of a spec that its row in this half opens. */
const documentOf = (spec: TreeSpec, half: TreeHalf) =>
  half === 'designs' ? spec.documents.find((d) => d.kind === 'design') : (spec.documents.find((d) => d.kind === 'requirements' || d.kind === 'bugfix') ?? spec.documents[0])

function partNodes(documentId: string, href: string, { parts, more }: Pick<TreeDocument, 'parts' | 'more'>): TreeNode[] {
  const nodes: TreeNode[] = parts.map((part) => ({ kind: 'part', key: `part:${documentId}:${part.id}`, title: part.title, href: href + partHash(part.id), flags: part.openFlags ?? NOTHING, children: [], part, documentId }))
  if (more > 0) nodes.push({ kind: 'more', key: `more:${documentId}`, title: '', href, flags: NOTHING, children: [], count: more })
  return nodes
}

function itemNode({ orgSlug, projectKey }: TreePlace, item: TreeItem, half: TreeHalf): ItemNode | null {
  const node = { kind: 'item', key: contentsKey(item), title: item.title, item } as const
  if (item.document) {
    const { document } = item
    if (half === 'designs' && document.kind !== 'system_design') return null
    const href = document.kind === 'system_design' ? designDocPath(orgSlug, projectKey, document.name) : projectDocPath(orgSlug, projectKey, document.name)
    return { ...node, href, flags: document.openFlags, suggestions: document.suggestions, children: partNodes(document.id, href, document), documentId: document.id, agreed: null }
  }
  const spec = item.spec!
  const document = documentOf(spec, half)
  if (!document) return half === 'designs' ? null : { ...node, href: specPath(orgSlug, projectKey, spec.slug), flags: spec.openFlags, children: [], documentId: spec.id, agreed: null }
  // an API contract has its place on the page of its spec
  const href = specPath(orgSlug, projectKey, spec.slug, SPEC_DOCUMENT_KINDS.find((kind) => kind === document.kind))
  return { ...node, href, flags: half === 'designs' ? document.openFlags : spec.openFlags, suggestions: half === 'designs' ? document.suggestions : suggestedIn(spec.documents.filter((d) => d.kind !== 'design')), children: partNodes(document.id, href, document), documentId: document.id, agreed: document.agreed, ...depthIn(document) }
}

function featureNodes(place: TreePlace, features: readonly TreeFeature[], isOnePage = false): FeatureNode[] {
  const below = Map.groupBy(features, (f) => f.parentId)
  const nodesOf = (parentId: string | null): FeatureNode[] =>
    (below.get(parentId) ?? []).map((feature) => {
      const href = featurePath(place.orgSlug, place.projectKey, feature.name)
      const others = nodesOf(feature.id)
      const isGroup = isOnePage && others.length > 0
      // of a page that only holds others together, the headings say nothing that its own page does not say better
      const parts = isGroup && feature.parts.every((part) => part.number === null) ? [] : partNodes(feature.id, href, feature)
      return { kind: 'feature', key: `feature:${feature.id}`, title: feature.title, href, flags: feature.openFlags, suggestions: feature.suggestions, ...depthIn(feature), children: [...parts, ...others], feature, documentId: feature.id, ...(isGroup ? { isGroup } : {}) }
    })
  return nodesOf(null)
}

/** DPH-7: puts each spec below the feature that it changes; below the first of them in the tree, where it changes several. Answers with the items that stand there. */
function putChanges(place: TreePlace, features: readonly FeatureNode[], items: readonly TreeItem[], title: string): Set<TreeItem> {
  const at = new Map<string, { node: FeatureNode; order: number }>()
  for (const { node } of eachNode(features)) if (node.kind === 'feature') at.set(node.feature.id, { node, order: at.size })
  const placed = new Set<TreeItem>()
  const ofFeature = new Map<FeatureNode, ItemNode[]>()
  for (const item of looseItems([], items)) {
    const first = (item.spec?.featureIds ?? []).flatMap((id) => at.get(id) ?? []).toSorted((a, b) => a.order - b.order)[0]
    const node = first && itemNode(place, item, 'requirements')
    if (!node) continue
    placed.add(item)
    ofFeature.set(first.node, [...(ofFeature.get(first.node) ?? []), { ...node, isFixed: true }])
  }
  for (const [node, children] of ofFeature) node.children.push({ kind: 'changes', key: changesKey(node.feature.id), title, href: null, flags: sumOf(children), suggestions: suggestedIn(children), openCases: casesIn(children), children })
  return placed
}

/** MAP-4: the designs of features, in the order of the features; one whose feature is not in the tree comes last. */
function featureDesignNodes(place: TreePlace, features: readonly FeatureNode[], items: readonly TreeItem[]): ItemNode[] {
  const order = new Map<string, number>()
  for (const { node } of eachNode(features)) if (node.kind === 'feature') order.set(node.feature.id, order.size)
  const at = (item: TreeItem) => order.get(item.document!.featureId!) ?? order.size
  return items
    .filter(isFeatureDesign)
    .toSorted((a, b) => at(a) - at(b))
    .flatMap((item) => itemNode(place, item, 'designs') ?? [])
    .map((node) => ({ ...node, isFixed: true }))
}
/** DGN-5: how each feature works inside, where the feature stands among the others: its design, or the place of one. */
function designsByFeature(place: TreePlace, features: readonly FeatureNode[], items: readonly TreeItem[], places: NonNullable<SpecTree['designPlaces']>): TreeNode[] {
  const designs = new Map(items.filter(isFeatureDesign).map((item) => [item.document!.featureId!, item]))
  const names = new Map(places.map((p) => [p.featureId, p.name]))
  const nodesOf = (among: readonly TreeNode[]): TreeNode[] =>
    among.flatMap((node): TreeNode[] => {
      if (node.kind !== 'feature') return []
      const { feature } = node
      const below = nodesOf(node.children)
      const item = designs.get(feature.id)
      designs.delete(feature.id)
      const design = item && itemNode(place, item, 'designs')
      if (design) return [{ ...design, isFixed: true, ...(below.length > 0 ? { isGroup: true, children: [...(design.children.every(isHeading) ? [] : design.children), ...below] } : {}) }]
      const name = names.get(feature.id) ?? null
      if (name === null && below.length === 0) return []
      const counted = name === null ? { flags: sumOf(below), suggestions: suggestedIn(below) } : { flags: NOTHING }
      return [{ kind: 'place', key: `place:${feature.id}`, title: feature.title, href: name === null ? null : designDocPath(place.orgSlug, place.projectKey, name), ...counted, children: below, feature, name }]
    })
  const nodes = nodesOf(features)
  // one whose feature is not in the tree comes last
  return [...nodes, ...[...designs.values()].flatMap((item) => itemNode(place, item, 'designs') ?? []).map((node) => ({ ...node, isFixed: true }))]
}
/** Of a page that only holds others together, the headings say nothing that its own page does not say better. */
const isHeading = (node: TreeNode): boolean => node.kind === 'more' || (node.kind === 'part' && node.part.number === null)
const isFeatureDesign = (item: TreeItem): boolean => item.document?.featureId !== undefined

/** Two of one title are told apart, whatever they are: a design, a feature and a product document stand near each other. A spec has its title alone. */
function tellApart(nodes: TreeNode[]): TreeNode[] {
  const documents = [...eachNode(nodes)].flatMap(({ node }) => {
    const document = node.kind === 'feature' ? node.feature : node.kind === 'item' ? node.item.document : node.kind === 'place' && node.name !== null ? { title: node.title, name: node.name } : undefined
    return document ? [{ id: node.key, title: document.title, name: document.name, node }] : []
  })
  const titles = documentsApart(documents)
  for (const { id, title, name, node } of documents) {
    const told = titles.get(id)!
    if (told !== (title || name)) Object.assign(node, { title: told, inShort: { title, end: restOfName(title, name) } })
  }
  return nodes
}

/** Every node of one half. */
export const treeNodes = (place: TreePlace, tree: SpecTree, items: readonly TreeItem[], half: TreeHalf, names: GroupNames): TreeNode[] => tellApart(nodesOfHalf(place, tree, items, half, names))

function nodesOfHalf(place: TreePlace, tree: SpecTree, items: readonly TreeItem[], half: TreeHalf, names: GroupNames): TreeNode[] {
  const isOnePage = tree.onePage === true && half === 'requirements'
  const ofFeatures = featureNodes(place, tree.features, isOnePage)
  const placed = isOnePage ? putChanges(place, ofFeatures, items, names.changes) : new Set<TreeItem>()
  const top: TreeNode[] = []
  const folders = new Map<string, FolderNode>()
  const first: TreeNode[] = []
  const inFolders = items.filter((item) => (half === 'designs' ? !isFeatureDesign(item) : !placed.has(item)))
  for (const row of arrangeContents(tree.tree.folders, inFolders)) {
    const into = row.parentId === null ? top : folders.get(row.parentId)!.children
    if (row.folder) {
      const node: FolderNode = { kind: 'folder', key: `folder:${row.folder.id}`, title: row.folder.name, href: null, flags: NOTHING, children: [], folder: row.folder }
      folders.set(row.folder.id, node)
      into.push(node)
      continue
    }
    const node = itemNode(place, row.item!, half)
    if (node) (row.number === '' && row.item!.document?.kind === 'product' ? first : into).push(node)
  }
  // what stands below a feature is not lost from an empty folder: that folder has nothing to show here
  const emptied = new Set([...placed].map((item) => item.folderId))
  const finish = (nodes: TreeNode[]): TreeNode[] =>
    nodes.flatMap((node): TreeNode[] => {
      if (node.kind !== 'folder') return [node]
      const had = node.children.length
      node.children = finish(node.children)
      node.flags = sumOf(node.children)
      node.suggestions = suggestedIn(node.children)
      node.openCases = casesIn(node.children)
      if (node.children.length > 0) return [node]
      // a folder without a design has no place among the designs
      return half === 'designs' || had > 0 || emptied.has(node.folder.id) ? [] : [node]
    })
  const others = finish(top)
  if (half === 'designs') {
    const children = tree.designPlaces ? designsByFeature(place, ofFeatures, items, tree.designPlaces) : featureDesignNodes(place, ofFeatures, items)
    const designs = [...eachNode(children)].flatMap(({ node }) => (node.kind === 'item' ? [node] : []))
    return children.length === 0 ? [...first, ...others] : [...first, ...others, { kind: 'features', key: FEATURE_DESIGNS_KEY, title: names.features, href: null, flags: sumOf(designs), suggestions: suggestedIn(designs), children }]
  }
  if (isOnePage) return [...first, ...ofFeatures, ...others]
  if (tree.features.length === 0) return [...first, ...others]
  const flags = tree.features.reduce((sum, { openFlags }) => ({ open: sum.open + openFlags.open, mine: sum.mine + openFlags.mine }), NOTHING)
  return [...first, ...others, { kind: 'features', key: FEATURES_KEY, title: names.features, href: null, flags, suggestions: suggestedIn(tree.features), openCases: tree.features.reduce((sum, { depth }) => sum + (depth?.open ?? 0), 0), children: ofFeatures }]
}

/** Each node with the nodes above it, from the top. */
export function* eachNode(nodes: readonly TreeNode[], above: readonly TreeNode[] = []): Generator<{ node: TreeNode; above: readonly TreeNode[] }> {
  for (const node of nodes) {
    yield { node, above }
    if (node.children.length > 0) yield* eachNode(node.children, [...above, node])
  }
}

export interface OpenPlace {
  key: string
  /** Null: the place of a design that nobody wrote yet. */
  documentId: string | null
  above: readonly string[]
}

/** The document whose page is at `path`, or null. */
export function openAt({ orgSlug, projectKey }: TreePlace, nodes: readonly TreeNode[], path: string): OpenPlace | null {
  const find = (among: readonly TreeNode[], above: readonly string[]): OpenPlace | null => {
    for (const node of among) {
      if (node.kind === 'part' || node.kind === 'more') continue
      if (node.kind === 'item' || node.kind === 'feature') {
        const href = node.kind === 'item' && node.item.spec ? specPath(orgSlug, projectKey, node.item.spec.slug) : node.href!
        if (path === href || path.startsWith(`${href}/`)) return { key: node.key, documentId: node.documentId, above }
      }
      if (node.kind === 'place' && path === node.href) return { key: node.key, documentId: null, above }
      const found = find(node.children, [...above, node.key])
      if (found) return found
    }
    return null
  }
  return find(nodes, [])
}

// ---- the search and the filter ----

/** The parts whose text has the words of the search, by document: the answer of `specs.contents.search`. */
export type TreeHits = ReadonlyMap<string, ReadonlySet<string>>

const wordsOfNode = new WeakMap<TreeNode, string>()
function hasWords(node: TreeNode, wanted: readonly string[]): boolean {
  let words = wordsOfNode.get(node)
  if (words === undefined) {
    const more = node.kind === 'part' ? (node.part.id.startsWith('#') ? '' : node.part.id) : node.kind === 'folder' ? (node.folder.description ?? '') : node.kind === 'feature' ? node.feature.name : node.kind === 'place' ? (node.name ?? node.feature.name) : node.kind === 'item' ? (node.item.spec?.slug ?? node.item.document!.name) : ''
    words = searchWords(`${node.title} ${more}`)
    wordsOfNode.set(node, words)
  }
  return wanted.every((word) => words.includes(word))
}

/**
 * What a search and a filter leave: the documents, with the folders on the way to them. Of a document that has what is looked for in
 * some of its parts, those parts show; one that is found by its name keeps all of them, closed. What is in a folder whose name was
 * found shows too: the person looked for that part of the specification.
 */
export function filterNodes(nodes: readonly TreeNode[], filter: TreeFilter, hits: TreeHits | null = null): TreeNode[] {
  if (!isTreeFiltered(filter)) return [...nodes]
  const wanted = searchWords(filter.text).split(' ').filter(Boolean)
  const { only } = filter
  const counts = ({ flags }: Pick<TreeNode, 'flags'>) => (only === 'flags' ? flags.open > 0 : only === 'mine' ? flags.mine > 0 : true)

  const keep = (node: TreeNode | null): TreeNode[] => (node ? [node] : [])
  const ofDocument = <N extends ItemNode | FeatureNode>(node: N, isInFound: boolean): N | null => {
    const isNamed = wanted.length === 0 || isInFound || hasWords(node, wanted)
    const parts = node.children.filter((child): child is PartNode => child.kind === 'part')
    const found = hits?.get(node.documentId)
    const matching = wanted.length === 0 ? parts : parts.filter((part) => hasWords(part, wanted) || found?.has(part.part.id) === true)
    // everything of a document that is asked for by its state; else what is open in it, or has the words
    const isPicked = wanted.length > 0 || only === 'flags' || only === 'mine'
    const picked = isPicked ? matching.filter(counts) : []
    const isRight = counts(node) && (only !== 'notAgreed' || (node.kind === 'item' && node.agreed === false))
    const shows = isRight && (isNamed || picked.length > 0)
    const isAsked = isNamed && wanted.length > 0
    const below = node.children.flatMap((child): TreeNode[] => {
      if (child.kind === 'feature' || child.kind === 'item') return keep(ofDocument(child, isAsked))
      if (child.kind === 'place') return walk([child], isAsked)
      if (child.kind !== 'changes') return []
      const children = child.children.flatMap((change) => ofDocument(change, isAsked) ?? [])
      return children.length === 0 ? [] : [{ ...child, children, onTheWay: true, startsOpen: true }]
    })
    if (!shows && below.length === 0) return null
    const own = !shows ? [] : picked.length > 0 ? picked : node.children.filter((child) => child.kind === 'part' || child.kind === 'more')
    return { ...node, children: [...own, ...below], onTheWay: !shows, startsOpen: picked.length > 0 || below.length > 0 }
  }
  const walk = (among: readonly TreeNode[], isInFound: boolean): TreeNode[] =>
    among.flatMap((node): TreeNode[] => {
      // (changes stand below a feature, which looks for them itself)
      if (node.kind === 'part' || node.kind === 'more' || node.kind === 'changes') return []
      if (node.kind === 'item' || node.kind === 'feature') return keep(ofDocument(node, isInFound))
      const isNamed = wanted.length > 0 && hasWords(node, wanted)
      const children = walk(node.children, isInFound || isNamed)
      // a folder has no state of its own
      const shows = (isNamed || (isInFound && wanted.length > 0)) && only === 'all'
      return shows || children.length > 0 ? [{ ...node, children, onTheWay: !shows, startsOpen: true }] : []
    })
  return walk(nodes, false)
}

/** How many documents a filter found. */
export function foundIn(nodes: readonly TreeNode[]): number {
  let count = 0
  for (const { node } of eachNode(nodes)) if ((node.kind === 'item' || node.kind === 'feature') && !node.onTheWay) count++
  return count
}

/** DGN-5: how many places of designs that nobody wrote yet a filter found; they are no documents. */
export function placesIn(nodes: readonly TreeNode[]): number {
  let count = 0
  for (const { node } of eachNode(nodes)) if (node.kind === 'place' && node.href !== null && !node.onTheWay) count++
  return count
}

// ---- the rows ----

export interface TreeRow {
  key: string
  node: TreeNode
  level: number
  parentKey: string | null
  /** Its place among the rows beside it, and how many those are. */
  posinset: number
  setsize: number
  hasChildren: boolean
  expanded: boolean
  /** Of a folder and what is in one: the folder it is in, and `''` for what is in none (as `PartRow` in `model.ts`). */
  parentId: string | null
  number: string
  folder?: SpecFolder
  item?: TreeItem
}

/** What `TreeRows.tsx` and the keyboard need of a row; the tree of the knowledge files has rows of its own (KNW-1). */
export interface TreeLine extends Pick<TreeRow, 'key' | 'level' | 'parentKey' | 'posinset' | 'setsize' | 'hasChildren' | 'expanded'> {
  /** `isButton`: a row without a page that does something when it is pressed, such as reading the next files. */
  node: Pick<NodeBase, 'title' | 'inShort' | 'href' | 'onTheWay'> & { kind: string; isButton?: boolean; isFixed?: boolean }
  /** How far it stands in, where that is not its level: what a heading holds stands below it, not to its right. */
  indent?: number
}

/** The rows that show, from the top. */
export function treeRows(nodes: readonly TreeNode[], isOpen: (node: TreeNode) => boolean): TreeRow[] {
  const rows: TreeRow[] = []
  const add = (among: readonly TreeNode[], level: number, parent: TreeNode | null) => {
    among.forEach((node, i) => {
      const hasChildren = node.children.length > 0
      const expanded = hasChildren && isOpen(node)
      const parentId = parent?.kind === 'folder' ? parent.folder.id : null
      rows.push({
        key: node.key,
        node,
        level,
        parentKey: parent?.key ?? null,
        posinset: i + 1,
        setsize: among.length,
        hasChildren,
        expanded,
        parentId,
        number: node.kind === 'folder' || parentId !== null ? `${i + 1}` : '',
        ...(node.kind === 'folder' ? { folder: node.folder } : {}),
        ...(node.kind === 'item' ? { item: node.item } : {}),
      })
      if (expanded) add(node.children, level + 1, node)
    })
  }
  add(nodes, 1, null)
  return rows
}

/** Which rows are open, as the person left the tree in this browser. */
export interface TreeOpen {
  /** Closed folders, by id: the same as on the Contents view. */
  closed: ReadonlySet<string>
  /** Everything else that the person opened or closed, by its row. */
  toggled: ReadonlyMap<string, boolean>
  /** What the person closed above the open document, or that document itself, while it was open. */
  closedHere: ReadonlySet<string>
}

/** Without a filter: the open document and what is above it are open until the person closes them; other documents are closed. `areFeaturesOpen`: so are the features that hold others together, in a short tree. */
export function isOpenIn({ closed, toggled, closedHere }: TreeOpen, open: OpenPlace | null, areFeaturesOpen: boolean): (node: TreeNode) => boolean {
  const here = new Set(open ? [open.key, ...open.above] : [])
  return (node) => {
    if (here.has(node.key)) return !closedHere.has(node.key)
    if (node.kind === 'folder') return !closed.has(node.folder.id)
    return toggled.get(node.key) ?? (areFeaturesOpen && (node.kind === 'features' || node.kind === 'place' || ((node.kind === 'feature' || node.kind === 'item') && node.isGroup === true)))
  }
}

// ---- the keyboard ----

export type TreeArrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
export type TreeKeyDoes<R extends TreeLine = TreeRow> = { type: 'focus'; key: string } | { type: 'toggle'; row: R; open: boolean } | { type: 'open'; row: R } | { type: 'move'; row: R; arrow: TreeArrow }

const ARROWS: readonly TreeArrow[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
/** Whether a row can stand somewhere else: a folder, a spec, a document or a feature. */
export const isMovable = ({ node }: Pick<TreeLine, 'node'>): boolean => !node.isFixed && (node.kind === 'folder' || node.kind === 'item' || node.kind === 'feature')

/**
 * What a key does on a row (ARIA's tree): up and down, Home and End; right opens a row and then goes to the first one in it, left
 * closes it and then goes to the one above; Enter opens the document, or a folder; Alt with an arrow moves it; a letter goes to the
 * next row that begins with it.
 */
export function treeKey<R extends TreeLine>(rows: readonly R[], focusKey: string, input: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): TreeKeyDoes<R> | null {
  const at = rows.findIndex((r) => r.key === focusKey)
  const row = rows[at]
  if (!row || input.ctrlKey || input.metaKey) return null
  const arrow = ARROWS.find((a) => a === input.key)
  if (input.altKey) return arrow && !input.shiftKey && isMovable(row) ? { type: 'move', row, arrow } : null
  const go = (to: R | undefined): TreeKeyDoes<R> | null => (to && to !== row ? { type: 'focus', key: to.key } : null)
  if (input.key.length === 1 && input.key.trim() !== '') {
    const letter = searchWords(input.key)
    return letter === '' ? null : go([...rows.slice(at + 1), ...rows.slice(0, at)].find((r) => searchWords(r.node.title).startsWith(letter)))
  }
  if (input.shiftKey) return null
  if (input.key === 'Home') return go(rows[0])
  if (input.key === 'End') return go(rows.at(-1))
  if (input.key === 'Enter' || input.key === ' ') return row.node.href !== null || row.node.isButton ? { type: 'open', row } : row.hasChildren ? { type: 'toggle', row, open: !row.expanded } : null
  switch (arrow) {
    case 'ArrowDown':
      return go(rows[at + 1])
    case 'ArrowUp':
      return go(rows[at - 1])
    case 'ArrowRight':
      return !row.hasChildren ? null : row.expanded ? go(rows[at + 1]) : { type: 'toggle', row, open: true }
    case 'ArrowLeft':
      return row.expanded ? { type: 'toggle', row, open: false } : go(rows.find((r) => r.key === row.parentKey))
    default:
      return null
  }
}
