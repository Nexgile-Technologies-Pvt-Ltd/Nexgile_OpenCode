/**
 * What a project's documents export to (SPC-13 step 1), pure. For repository roots `specsRoot` (default
 * `.nexgile/specs`) and `steeringRoot` (default `.nexgile/steering`) of the connected repository:
 *
 * | Document | File |
 * |---|---|
 * | requirements, bugfix, design, tasks of spec `<slug>` | `<specsRoot>/<slug>/<kind>.md`, only the kinds of its type |
 * | the spec's API contracts (DSI-1) | `<specsRoot>/<slug>/api/<file name>`, the text byte for byte (no link in it is rewritten) |
 * | the spec's workflow | `<specsRoot>/<slug>/workflow.json`: the stored state without `sessionId`, as the desktop writes it |
 * | the sources of the spec's requirements (TRC-1) | `<specsRoot>/<slug>/sources.json`, only when the spec has, or once had, a source (sources-file.ts) |
 * | the signatures of the spec's approvals (SGN-11) | `<specsRoot>/<slug>/signatures.md`, only when somebody signed one (signatures/print.ts) |
 * | product and steering documents (SPC-08) | `<steeringRoot>/<name>.md`, the text as stored (front matter included) |
 * | system design documents (SPC-09) | the document's `export_path` (stored when it is made: by default `<steeringRoot>/design-<name>.md`) |
 * | skills (SSK-1) | `.nexgile/skills/<name>/SKILL.md` (the folder the desktop app reads, whatever the roots), the text with its front matter's `name` set to the skill's name (`skillExportText`) |
 * | features (DOC-1.3) | `.nexgile/features/<name>.md` (whatever the roots), the text as stored |
 * | the sources of the features' rules (RUL-1) | `.nexgile/features/sources.json`, only when a feature has, or once had, a source |
 * | the folders of the specification (DOC-7) | `<specsRoot>/contents.md` and `<specsRoot>/contents.json`, only for a project with folders (contents-file.ts) |
 * | the pages of Knowledge (KNW-2), when asked for | `.nexgile/knowledge/<folder>/…`: `<name>.md`, and `index.md` for a page with others below it (knowledge/tree/export-pages.ts) |
 * | the project's agreed terms (DSI-4) | `<steeringRoot>/glossary.md`, a table made for the export (`glossaryMarkdown`), unless a document of the project goes there |
 *
 * A file's text is the document's materialized Markdown (SPC-02), which leaves out pending suggestions (SPC-04). The
 * export, the archives and the import (to match files back to documents) share this module, so a download holds the
 * same paths and bytes an export would commit. A system design document belongs to one connected repository (or to
 * none): an export to a repository takes the project's system design documents of that repository and those of none.
 */
import type { SpecDocumentKindSchema } from '@nexgile/platform-client'
import type { z } from 'zod'
import { parseWorkflowState } from '@nexgile/spec-model'
import { featureFilePath, FEATURES_ROOT } from '@nexgile/spec-model/features'
import { defaultDesignExportPath } from '@nexgile/spec-model/project-docs'
import { skillExportText, skillFilePath } from '@nexgile/spec-model/skills'
import { GLOSSARY_DOC_NAME } from '@nexgile/spec-model/terms'
import { contentsFiles, type ContentsInput, type ContentsPaths } from './contents-file.ts'
import { assertExportPath, CONTENTS_FILE, INDEX_FILE, SIGNATURES_FILE, SOURCES_FILE, type ExportRoots } from './paths.ts'

export type SpecType = 'feature' | 'bugfix'
export type SpecDocumentKind = z.infer<typeof SpecDocumentKindSchema>

/** The document kinds a spec of each type exports, in this order. */
export const SPEC_FILE_KINDS: Record<SpecType, readonly SpecDocumentKind[]> = {
  feature: ['requirements', 'design', 'tasks'],
  bugfix: ['bugfix', 'design', 'tasks'],
}

export const WORKFLOW_FILE = 'workflow.json'
/** RUL-1: the sources of the features' rules, beside the features. */
export const FEATURE_SOURCES_PATH = `${FEATURES_ROOT}/${SOURCES_FILE}`

/** The folder of a spec's API contracts (DSI-1), beside its Markdown files. */
export const CONTRACTS_FOLDER = 'api'

export interface LayoutDocument {
  id: string
  kind: SpecDocumentKind
  /** A project document's name, or an API contract's file name (null for a spec's Markdown documents). */
  name: string | null
  markdown: string
  revision: number
  /** A system design document's export path (SPC-09); null for other kinds and for rows made before it. */
  exportPath?: string | null
}

export interface LayoutSpec {
  id: string
  slug: string
  title: string
  type: SpecType
  /** The spec's workflow state as stored (the `workflow` column of `specs`). */
  workflow: unknown
  documents: LayoutDocument[]
  /** The text of its `sources.json` (TRC-1); null or absent without one. */
  sources?: string | null
  /** The text of its `signatures.md` (SGN-11); null or absent without one. */
  signatures?: string | null
}

export interface LayoutFile {
  path: string
  content: string
  /** The document it comes from; null for `workflow.json`, `sources.json`, `signatures.md`, `glossary.md` and the files of the folders. */
  documentId: string | null
  /** The spec it belongs to; null for a product, steering or system design document, and for `glossary.md`. */
  specId: string | null
  /** An API contract (DSI-1): its text is never changed on the way, not even a link in it. */
  contract?: true
  /** The document's revision; null for `workflow.json`, `sources.json`, `signatures.md` and `glossary.md`. */
  revision: number | null
  /** DSI-4: `glossary.md`, made from the project's terms: only a file that an export wrote is written over. */
  glossary?: true
  /** DOC-7: `contents.md` or `contents.json`: only a file that an export wrote is written over. */
  contents?: true
  /** KNW-2: a page of Knowledge. Nothing reads it back, so its document is not named; only a file that an export wrote is written over. */
  knowledge?: true
}

/** The folders of the specification for its two files (DOC-7). */
export interface LayoutContents extends ContentsInput {
  /** The name of the folder of every live spec, by its id. */
  slugs: ReadonlyMap<string, string>
  /** What the repository has already, as far as this export does not write it: a link can lead there. */
  inRepository: ReadonlyArray<{ id: string; specId: string | null; kind: SpecDocumentKind; path: string }>
}

/**
 * The text of `workflow.json`: `JSON.stringify(state, null, 2)` and a newline, as the desktop's `writeWorkflowState`
 * writes it, of the stored state read back by `parseWorkflowState` (the desktop's key order) without `sessionId`. A
 * stored state the parser refuses is written as stored, without `sessionId`.
 */
export function workflowJson(stored: unknown): string {
  const parsed = parseWorkflowState(stored) as (Record<string, unknown> & { sessionId?: string }) | null
  const state: Record<string, unknown> = { ...(parsed ?? (stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {})) }
  delete state.sessionId
  return `${JSON.stringify(state, null, 2)}\n`
}

/** `<specsRoot>/<slug>/<file>`. */
export const specFilePath = (roots: Pick<ExportRoots, 'specsRoot'>, slug: string, file: string) => `${roots.specsRoot}/${slug}/${file}`

/**
 * Where a project document goes: `<steeringRoot>/<name>.md`; a system design document to its export path (SPC-09), or
 * `<steeringRoot>/design-<name>.md` for a row without one; a skill to `.nexgile/skills/<name>/SKILL.md` (SSK-1); a
 * feature to `.nexgile/features/<name>.md` (DOC-1.3).
 */
export function projectDocumentPath(roots: Pick<ExportRoots, 'steeringRoot'>, doc: Pick<LayoutDocument, 'kind' | 'name' | 'exportPath'>): string | null {
  if (doc.kind === 'system_design' && doc.exportPath) return doc.exportPath
  if (!doc.name) return null
  if (doc.kind === 'product' || doc.kind === 'steering') return `${roots.steeringRoot}/${doc.name}.md`
  if (doc.kind === 'system_design') return defaultDesignExportPath(roots.steeringRoot, doc.name)
  if (doc.kind === 'skill') return skillFilePath(doc.name)
  if (doc.kind === 'feature') return featureFilePath(doc.name)
  return null
}

/** The text a project document exports: a skill's with its name in its front matter (SSK-1), the others as stored. */
export const projectDocumentText = (doc: Pick<LayoutDocument, 'kind' | 'name' | 'markdown'>): string => (doc.kind === 'skill' && doc.name ? skillExportText(doc.markdown, doc.name) : doc.markdown)

/** The spec's documents an export writes: the Markdown documents of its type's kinds, then its API contracts by file name. */
export function exportedDocuments<D extends Pick<LayoutDocument, 'kind' | 'name'>>(spec: { type: SpecType; documents: readonly D[] }): D[] {
  const markdown = SPEC_FILE_KINDS[spec.type].flatMap((kind) => spec.documents.find((d) => d.kind === kind) ?? [])
  const contracts = spec.documents.filter((d) => d.kind === 'contract' && d.name !== null).sort((a, b) => (a.name! < b.name! ? -1 : 1))
  return [...markdown, ...contracts]
}

/** The files of one spec: its Markdown documents of its type's kinds, its API contracts, then `workflow.json`, then `sources.json` and `signatures.md` if it has them. */
export function specFiles(roots: ExportRoots, spec: LayoutSpec): LayoutFile[] {
  const out: LayoutFile[] = []
  for (const doc of exportedDocuments(spec)) {
    const contract = doc.kind === 'contract'
    const path = specFilePath(roots, spec.slug, contract ? `${CONTRACTS_FOLDER}/${doc.name}` : `${doc.kind}.md`)
    out.push({ path, content: doc.markdown, documentId: doc.id, specId: spec.id, revision: doc.revision, ...(contract ? { contract: true as const } : {}) })
  }
  out.push({ path: specFilePath(roots, spec.slug, WORKFLOW_FILE), content: workflowJson(spec.workflow), documentId: null, specId: spec.id, revision: null })
  if (spec.sources) out.push({ path: specFilePath(roots, spec.slug, SOURCES_FILE), content: spec.sources, documentId: null, specId: spec.id, revision: null })
  if (spec.signatures) out.push({ path: specFilePath(roots, spec.slug, SIGNATURES_FILE), content: spec.signatures, documentId: null, specId: spec.id, revision: null })
  return out
}

/** The files of the project's product, steering and system design documents, skills and features. */
export function projectFiles(roots: ExportRoots, docs: readonly LayoutDocument[]): LayoutFile[] {
  const out: LayoutFile[] = []
  for (const doc of docs) {
    const path = projectDocumentPath(roots, doc)
    if (path) out.push({ path, content: projectDocumentText(doc), documentId: doc.id, specId: null, revision: doc.revision })
  }
  return out
}

/**
 * Every file of an export or archive, sorted by path, each path checked (422 `path_not_allowed`). Two documents that
 * would write the same path are a 409 `conflict` naming it (a steering document named `design-x` and system design
 * document `x`, which SPC-08 refuses to create, but older rows may hold). `glossary` is the text of `glossary.md` (DSI-4),
 * which gives way to a document of the project at its path: a glossary the team writes itself. `featureSources` is the
 * text of the features' `sources.json` (RUL-1). `contents` are the folders of the specification (DOC-7), `knowledge` the pages of Knowledge (KNW-2).
 */
export function layoutOf(roots: ExportRoots, specs: readonly LayoutSpec[], projectDocs: readonly LayoutDocument[], glossary: string | null = null, featureSources: string | null = null, contents: LayoutContents | null = null, knowledge: ReadonlyArray<{ path: string; markdown: string }> = []): LayoutFile[] {
  const own = projectFiles(roots, projectDocs)
  const glossaryPath = `${roots.steeringRoot}/${GLOSSARY_DOC_NAME}.md`
  const made: LayoutFile[] = glossary !== null && !own.some((f) => f.path === glossaryPath) ? [{ path: glossaryPath, content: glossary, documentId: null, specId: null, revision: null, glossary: true }] : []
  if (featureSources !== null) made.push({ path: FEATURE_SOURCES_PATH, content: featureSources, documentId: null, specId: null, revision: null })
  const ofSpecs = specs.flatMap((s) => specFiles(roots, s))
  const folders = contentsFiles(roots.specsRoot, contents, contentsPaths(contents, specs, ofSpecs, own))
  if (folders) for (const [name, content] of [[INDEX_FILE, folders.index], [CONTENTS_FILE, folders.json]] as const) made.push({ path: `${roots.specsRoot}/${name}`, content, documentId: null, specId: null, revision: null, contents: true })
  const pages = knowledge.map(({ path, markdown }): LayoutFile => ({ path, content: markdown, documentId: null, specId: null, revision: null, knowledge: true }))
  const files = [...ofSpecs, ...own, ...made, ...pages].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const designPaths = new Set(projectDocs.filter((d) => d.kind === 'system_design').map((d) => projectDocumentPath(roots, d)).filter((p): p is string => p !== null))
  for (let i = 0; i < files.length; i++) {
    assertExportPath(files[i]!.path, { ...roots, designPaths })
    if (i > 0 && files[i]!.path === files[i - 1]!.path) throw new LayoutClashError(files[i]!.path)
  }
  return files
}

/** What a spec's documents are called in the index. */
const IN_INDEX: Partial<Record<SpecDocumentKind, string>> = { requirements: 'requirements', bugfix: 'bugfix', design: 'design', tasks: 'tasks' }

/** Where the specs and documents of the contents are: what this export writes, then what the repository has already. */
function contentsPaths(contents: LayoutContents | null, specs: readonly LayoutSpec[], ofSpecs: readonly LayoutFile[], own: readonly LayoutFile[]): ContentsPaths {
  const specFiles = new Map<string, Array<{ title: string; path: string }>>()
  const add = (specId: string, kind: SpecDocumentKind | undefined, path: string) => {
    const title = kind && IN_INDEX[kind]
    if (title) specFiles.set(specId, [...(specFiles.get(specId) ?? []), { title, path }])
  }
  const kinds = new Map(specs.flatMap((s) => s.documents.map((d) => [d.id, d.kind] as const)))
  for (const f of ofSpecs) if (f.documentId !== null) add(f.specId!, kinds.get(f.documentId), f.path)
  const written = new Set(specs.map((s) => s.id))
  const documents = new Map(own.map((f) => [f.documentId!, f.path]))
  for (const d of contents?.inRepository ?? []) {
    if (d.specId === null) documents.set(d.id, documents.get(d.id) ?? d.path)
    else if (!written.has(d.specId)) add(d.specId, d.kind, d.path)
  }
  return { slugs: contents?.slugs ?? new Map(), specFiles, documents }
}

export class LayoutClashError extends Error {
  constructor(readonly path: string) {
    super(`two documents export to ${path}`)
    this.name = 'LayoutClashError'
  }
}
