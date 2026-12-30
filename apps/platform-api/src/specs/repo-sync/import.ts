/**
 * Import of specs from a connected repository, on GitHub or on GitLab (SPC-13 steps 4 and 5; GitLab with RPO-2.2).
 *
 * Preview (`previewImport`, the route `specs.imports.create`): 10 an hour per project. The tree of the ref (a branch,
 * or a full commit sha) is listed once; under the specs folder each `<slug>/` folder's `requirements.md`, `bugfix.md`,
 * `design.md`, `tasks.md`, `workflow.json` and `sources.json`, under the steering folder each `<name>.md`. A steering file goes to the
 * document whose sync state with this repository is at its path, else to the system design document exported there
 * (SPC-09), else to the product or steering document of its name (or the system design document `<x>` of an older
 * `design-<x>.md`); a new one whose front matter says `kind: system-design` becomes a system design document (its
 * `scope`, its path as the export path, titled by its first heading), any other a product or steering document. A system
 * design document may have any path (SPC-09): one of the project is read wherever it is exported to; another `.md` file is
 * looked at for that front matter in the folders below the steering folder and in what the person names (200 of them at
 * most), and left out in silence when it has none. A file over 256 KB is `too_large`; a new one whose name or path a
 * document deleted here in the last 30 days still holds is `name_reserved`, one that another document stands in the way
 * of `name_taken`: applying them would fail there and stop the import. Each `.nexgile/skills/<name>/SKILL.md`
 * (SSK-1) goes to the skill whose sync state is at its path, else to the skill of that name, else becomes a new skill
 * named after its folder (titled by its first heading); the folder's other files are left alone, a folder name the
 * document name rule refuses is `invalid_name`, a file over 256 KB `too_large`, and a new skill whose name a skill
 * deleted in the last 30 days still holds `name_reserved` (applying it would fail on the name and stop the import
 * there). The `glossary.md` an export made from the project's terms (DSI-4, its marker) is left alone. Each `.nexgile/features/<name>.md` (DOC-1.3) goes the same way to a feature document: the feature whose sync
 * state is at its path, else the feature of that name, else a new feature named after the file and titled by its first
 * heading (`invalid_name`, `too_large` over 256 KB and `name_reserved` as for a skill; a file in a folder under it is left
 * alone until DOC-2's tree). The sync state keeps the kind of a file whose front matter the desktop rewrote without `kind` (the plan
 * notes `kind_from_export`). GitLab lists the folders an import reads only (its whole tree takes a call for each 100 files), and
 * tells no file's size: there a file is read up to its limit, and refused with the same reason past it. Before any blob is
 * read, the listing is checked: a file over 512 KB is `refused: too_large` and never read, a folder or file name the layout does not allow `invalid_name`,
 * a symlink or submodule `not_a_file`, any other file of a spec folder `unknown_file`; more than 5,000 files, 200
 * specs or 50 MB of text answers 422 `import_too_large`. Each spec's type is its `workflow.json` flow, or, without one,
 * whether it has `bugfix.md` (the grammar's rule); a spec of the project whose type differs is `type_changed`. Each file
 * is then planned against the document here and the sync base (plan.ts), and the plan is stored (`spec_imports`):
 * nothing else changes.
 *
 * Apply (`applyImport`): every `conflict` needs a resolution (422 `unresolved_conflicts`). Under an advisory lock per
 * project and repository (a second apply, or an export running, answers 409 `export_running`), each file is applied
 * in path order, a spec's `workflow.json` after its documents: an `import` version of the document (which
 * materializes it), the plan made again against that text (an edit made since the preview is merged in; a file that
 * became a conflict answers 422 `unresolved_conflicts`), `applyServerChange` with source `import` through SPC-15's
 * `applyMarkdown` (only changed blocks) while the document is still at that revision (else up to three tries, then 409
 * `stale_revision`), a second `import` version, and the sync state (the repository's text, blob and commit become the
 * base of the next merge). A new spec is made with SPC-01's `createSpec` holding the repository's text; a new steering
 * file with SPC-08's `createProjectDoc`. The phases `workflow.json` approved that are not approved here become
 * approvals of the importing person with source `import` (`recordImportedApproval`), which lock their documents.
 * SPC-10's sync runs on each new `tasks.md` revision (a task ticked in the repository becomes Done). The first file
 * that fails stops the apply: the files before it stay applied and recorded (`applied`), the import is `failed` with
 * the error, and applying again continues with the next file.
 *
 * A spec folder's `sources.json` (TRC-1, sources-file.ts) holds where its requirements come from. It is read after the
 * spec's documents and before its `workflow.json` (an approved document takes no source): sources this project does not
 * have are added, nothing is changed or taken away. One that is not such a file is `invalid_sources`; one that would add
 * to an approved document `document_locked`; one without a document beside it, for a spec the project does not have,
 * `unknown_file`. A spec folder's `signatures.md` (SGN-11), which an export writes, is passed over. While `specs.requirement_sources` is off the file is left alone. `.nexgile/features/sources.json` (RUL-1)
 * holds those of the features in the same way, and is read after them.
 *
 * The `contents.json` beside the spec folders (DOC-7, contents-file.ts) holds the folders of the specification. It is read last: folders that
 * are not here are made, and what is in no folder here goes into its own; nothing that has a place is moved. One that is not such a file is
 * `invalid_contents`. While `specs.folders` is off it is left alone. `contents.md` beside it is made for each export and passed over.
 *
 * Activity and audit: `specs.repo.import_previewed`, `specs.repo.imported`, `specs.repo.import_failed` (counts and
 * codes, never text).
 *
 * Images (SPC-17, assets.ts): a spec folder's `assets/` files are listed but never refused, and read only when an
 * imported document links to them. A link `assets/<id>-…` to an image of a document of the project reads back as the
 * attachment's address (an exported commit imports byte-identical). Any other linked file of the folder is planned as
 * `kind: 'asset'`: `new` once it passes an upload's checks (PNG, JPEG, GIF or WebP by name and bytes, 10 MB, at most
 * 20,000 pixels a side and 100 million pixels, 200 images a document), or `refused` with `asset_too_large`,
 * `asset_type_not_allowed`, `image_too_large`, `asset_limit_reached` (also past 200 files or 100 MB of images in one
 * import) or `not_a_file`. Apply stores each one the applied text links to with PLT-17's `putFromServer` (it counts
 * toward the storage quota: `quota_exceeded` leaves that image out and the rest goes on), adds its attachment to the
 * first document that shows it (`specs.attachment.added`), and points the link at it; a link to a file left out stays
 * as written.
 *
 * API contracts (DSI-1): a spec folder's `api/<file name>` goes to the contract whose sync state is at its path, else to
 * the spec's contract of that name, else it becomes a new contract of the spec. It is text like a document's (planned,
 * merged and applied the same way), kept byte for byte (a byte order mark and carriage returns too; no link in it is
 * rewritten), and read up to 2 MB. Refused are a name the rule for contracts does not allow (`invalid_name`), one that
 * another contract of the spec has but for the case of its letters (`name_taken`), more than ten in a spec
 * (`contract_limit_reached`), a new one while the Design phase is approved here (`document_locked`), and a new or changed
 * one while the kill switch `specs.contracts` is off (`feature_off`).
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  ATTACHMENT_LIMITS,
  REPO_SYNC_LIMITS,
  SPEC_DOCUMENT_MAX_BYTES,
  PROJECT_DOC_NAME_PATTERN,
  CreateDesignCategoryBody,
  type CreateSpecImportBody,
  type SpecImport,
  type SpecImportFile,
  type SpecImportRefusal,
  type SpecImportResolution,
  type SpecPhase,
} from '@nexgile/platform-client'
import { documentMaxBytes } from '@nexgile/spec-editor'
import { isContractName, MAX_CONTRACT_BYTES, MAX_CONTRACTS_PER_SPEC } from '@nexgile/spec-model/contracts/files'
import { flowPhases, isPhaseApproved, parseWorkflowState, type SpecWorkflowState } from '@nexgile/spec-model/flows'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { FEATURES_ROOT, featureTitleOf } from '@nexgile/spec-model/features'
import { KNOWLEDGE_EXPORT_ROOT } from '@nexgile/spec-model/knowledge-tree'
import { designFrontMatterOf, MAX_DESIGN_DOCS_PER_PROJECT, MAX_PROJECT_DOC_BYTES, starterProjectDoc } from '@nexgile/spec-model/project-docs'
import { rulesWithValues } from '@nexgile/spec-model/rule-values'
import { MAX_SKILL_BYTES, SKILL_FILE, SKILLS_ROOT, skillTitleOf } from '@nexgile/spec-model/skills'
import { GLOSSARY_DOC_NAME, isExportedGlossary } from '@nexgile/spec-model/terms'
import { ApiError } from '../../http/errors.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { recordSpecsEvent } from '../activity.ts'
import { importApprovals, recordImportedApproval, type ApprovalsEnv } from '../approvals.ts'
import { addImportedImage } from '../attachments.ts'
import { applyServerChange, ServerChangeStoredError } from '../collab/index.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from '../collab/materialize.ts'
import { writeDocumentVersion } from '../collab/versions.ts'
import { textOfBytes } from '../contracts/repository.ts'
import { createContract } from '../contracts/store.ts'
import { categoryIdByName, createCategory } from '../design-docs/categories.ts'
import { designExportPathProblem } from '../design-docs/export-path.ts'
import { createProjectDoc, featureWithoutDesign, type CreateProjectDocInput } from '../project-docs.ts'
import { countImportable, importConfirmations } from '../rule-confirmations.ts'
import { createSpec, getProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { placeImported } from '../folders/service.ts'
import { readFolders, readItems } from '../folders/store.ts'
import { CONTENTS_FILE_MAX_BYTES, foldersToPlace, parseContentsFile, placesOf, type ContentsInput } from './contents-file.ts'
import { ofDefaultBranch, refusalOf, repoRefOf } from './export.ts'
import { ASSET_LIMITS, assetAttachmentName, assetIdsIn, assetImageType, assetNamesIn, checkAssetFile, documentImages, fromAssetLinks, imageCounts, imagesOfSpecs, sha256OfFile, toAddedAssets } from './assets.ts'
import type { GitHostClient, GitTreeEntry, RepoRef } from './git-host.ts'
import { CONTRACTS_FOLDER, FEATURE_SOURCES_PATH, projectDocumentText, SPEC_FILE_KINDS, WORKFLOW_FILE, type SpecDocumentKind, type SpecType } from './layout.ts'
import { conflictCount, planFile, resolveConflict, unresolved } from './plan.ts'
import { CONTENTS_FILE, folderOf, SIGNATURES_FILE, SOURCES_FILE } from './paths.ts'
import { entriesOfKind, importSources, parseFeatureSources, parseSourcesFile, planSources, SOURCES_FILE_MAX_BYTES, type FeatureSources, type SourcesDocument, type SourcesFileEnv } from './sources-file.ts'
import {
  connectedRepository,
  getImport,
  importJson,
  importRunning,
  importsInLastHour,
  designPathsOf,
  importTargets,
  lastReopens,
  insertImport,
  putSyncState,
  removedFrom,
  runningExport,
  stripPlanText,
  syncStates,
  syncsWith,
  trySyncLock,
  updateImport,
  type ConnectedRepository,
  type ImportRow,
  type ImportTargetDocument,
  type ImportTargetSpec,
  type ReservedDocuments,
  type SyncState,
} from './store.ts'

export interface ImportEnv {
  db: Db
  /** SPC-01's context (audit, limits, clock) for the specs and project documents an import makes. */
  specs: SpecsContext
  /** SPC-07's environment, for the approvals read from `workflow.json`. */
  approvals: ApprovalsEnv
  /** The Git host of a connected repository (GitHub with PLT-05's `repository_read` tokens, GitLab with the connection's; memory in the tests). */
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  /** Throws when the repository's host cannot be read here now: no GitHub App (also for a repository that is not connected: null), or GitLab's files switched off. */
  assertHost?: (orgId: string, repo: ConnectedRepository | null) => void
  maxDocumentBytes: number
  now: () => number
  logger: Logger
  /** `specs_repo_imports_total{result}`: previewed, applied, failed. */
  imports?: Pick<Counter, 'inc'>
  /** `specs_repo_import_files_total{result}`: the files of applied imports by their plan status. */
  importFiles?: Pick<Counter, 'inc'>
  /** `specs_repo_conflicts_total`: the conflicting regions previews found. */
  conflicts?: Pick<Counter, 'inc'>
  onVersionWritten?: (kind: 'import') => void
  /** PLT-17's objects, for the images added in the repository (SPC-17); without it, their links stay as written. */
  objects?: Pick<ObjectsService, 'putFromServer'>
  /** DSI-1: whether API contracts can be added and changed (the kill switch `specs.contracts`); when left out they can. */
  contractsOpen?: boolean
  /** DOC-7: whether folders can be made (the kill switch `specs.folders`); when left out they can. */
  foldersOpen?: boolean
  /** TRC-1: whether `sources.json` is read; without it the file is left alone. */
  sources?: SourcesFileEnv
}

const SHA = /^[0-9a-f]{40,64}$/
/** The files a spec folder may hold. */
const SPEC_FILES = new Set(['requirements.md', 'bugfix.md', 'design.md', 'tasks.md', WORKFLOW_FILE, SOURCES_FILE])
/** The start of an API contract's name in a spec folder (DSI-1): `api/`. */
const CONTRACT_PREFIX = `${CONTRACTS_FOLDER}/`
const isContractFile = (file: string) => file.startsWith(CONTRACT_PREFIX)
/** One of a spec folder's Markdown documents (not `workflow.json`, `sources.json` or an API contract, whose text is left as it is). */
const isDocumentFile = (name: string) => name.endsWith('.md')
/** The largest file that is read, by its name in its spec's folder: a `sources.json` holds the sources of every document of its spec. */
const maxBytesOf = (name: string) => (name === CONTENTS_FILE ? CONTENTS_FILE_MAX_BYTES : name === SOURCES_FILE ? SOURCES_FILE_MAX_BYTES : isContractFile(name) ? MAX_CONTRACT_BYTES : SPEC_DOCUMENT_MAX_BYTES)
type BlobHost = Pick<GitHostClient, 'readBlob' | 'readBlobUpTo'>
/** Blobs read at once. */
const READ_CONCURRENCY = 8
/** A stored plan stays under the column's 8 MB check. */
const PLAN_MAX_BYTES = 7 * 1024 * 1024
/** Tries of one file whose document changed between its version and the change. */
const APPLY_TRIES = 3

const tooLarge = (limit: string, max: number, message: string) => new ApiError('import_too_large', message, { details: { limit, max } })

// ── the listing ─────────────────────────────────────────────────────────────

export interface ListedFile {
  path: string
  entry: GitTreeEntry
}

export interface ListedDesign extends ListedFile {
  /** A document of the project is exported here; without one, the file is a design only when its front matter says so. */
  known: boolean
}

export interface Listing {
  /** Spec folders by slug: file name (`api/<name>` for an API contract, DSI-1) → entry. */
  specs: Map<string, Map<string, ListedFile>>
  /** Steering files by name (`<name>.md` without `.md`). */
  steering: Map<string, ListedFile>
  /** Skills by name (SSK-1): each `.nexgile/skills/<name>/SKILL.md`. */
  skills: Map<string, ListedFile>
  /** Features by name (DOC-1.3): each `.nexgile/features/<name>.md`. */
  features: Map<string, ListedFile>
  /** System design documents with a path of their own (SPC-09), by that path: what no other place of the layout has. */
  designs: Map<string, ListedDesign>
  /** RUL-1: the features' `sources.json`. */
  featureSources: ListedFile | null
  /** DOC-7: the folders of the specification, `<specs root>/contents.json`. */
  contents: ListedFile | null
  /** The files of each spec folder's `assets/` (SPC-17), by slug and file name: read only when a document links to one. */
  assets: Map<string, Map<string, ListedFile>>
  /** Files refused before anything was read. */
  refused: SpecImportFile[]
}

export const refusedFile = (path: string, reason: SpecImportRefusal, extra: Partial<SpecImportFile> = {}): SpecImportFile => ({
  path: path.slice(0, REPO_SYNC_LIMITS.pathChars),
  status: 'refused',
  reason,
  spec: null,
  kind: null,
  documentId: null,
  revision: null,
  blobSha: null,
  chunks: [],
  approvals: [],
  ...extra,
})

const notAFile = (e: GitTreeEntry) => e.type !== 'blob' || e.mode === '120000'
const blobShaOf = (e: GitTreeEntry) => (e.type === 'blob' && SHA.test(e.sha) ? e.sha : null)

/** Files of no known place that are read to see whether they are system design documents: as many as a project holds. */
const DESIGN_CANDIDATES_MAX = MAX_DESIGN_DOCS_PER_PROJECT

/**
 * The tree's spec and steering files (see the file comment), refused ones apart; `paths` keeps only those files and the
 * files under those folders. `own`: the paths that system design documents of the project are exported to. Pure.
 * 422 `import_too_large` past 5,000 files, 200 specs or 50 MB.
 */
export function listRepository(entries: readonly GitTreeEntry[], roots: { specsRoot: string; steeringRoot: string }, paths?: readonly string[], own: ReadonlySet<string> = new Set()): Listing {
  const wanted = (path: string) => !paths || paths.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`))
  const out: Listing = { specs: new Map(), steering: new Map(), skills: new Map(), features: new Map(), designs: new Map(), featureSources: null, contents: null, assets: new Map(), refused: [] }
  const candidates: ListedFile[] = []
  const badFolders = new Set<string>()
  let files = 0
  let bytes = 0
  const take = (f: ListedFile, maxBytes: number = SPEC_DOCUMENT_MAX_BYTES): boolean => {
    if (notAFile(f.entry)) {
      out.refused.push(refusedFile(f.path, 'not_a_file'))
      return false
    }
    if ((f.entry.size ?? 0) > maxBytes) {
      out.refused.push(refusedFile(f.path, 'too_large', { blobSha: blobShaOf(f.entry) }))
      return false
    }
    files += 1
    bytes += f.entry.size ?? 0
    return true
  }
  for (const entry of [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (entry.type === 'tree') continue
    // a system design document of the project with a path of its own (SPC-09), wherever that is
    if (own.has(entry.path) && folderOf(entry.path) !== roots.steeringRoot) {
      const f = { path: entry.path, entry, known: true }
      if (wanted(entry.path) && take(f)) out.designs.set(entry.path, f)
      continue
    }
    // a skill (SSK-1): <skills root>/<name>/SKILL.md; the folder's other files (scripts, references) are left alone
    if (entry.path.startsWith(`${SKILLS_ROOT}/`) && !entry.path.startsWith(`${roots.specsRoot}/`)) {
      const rest = entry.path.slice(SKILLS_ROOT.length + 1).split('/')
      if (rest.length !== 2 || rest[1] !== SKILL_FILE || !wanted(entry.path)) continue
      if (!PROJECT_DOC_NAME_PATTERN.test(rest[0]!)) {
        out.refused.push(refusedFile(entry.path, 'invalid_name', { kind: 'skill' }))
        continue
      }
      const f = { path: entry.path, entry }
      if (take(f)) out.skills.set(rest[0]!, f)
      continue
    }
    // a feature (DOC-1.3): <features root>/<name>.md; a folder under it (DOC-2's tree) or another file is left alone
    if (entry.path.startsWith(`${FEATURES_ROOT}/`) && !entry.path.startsWith(`${roots.specsRoot}/`)) {
      const rest = entry.path.slice(FEATURES_ROOT.length + 1)
      if (rest === SOURCES_FILE && wanted(entry.path)) {
        const f = { path: entry.path, entry }
        if (take(f)) out.featureSources = f
        continue
      }
      if (rest.includes('/') || !rest.endsWith('.md') || !wanted(entry.path)) continue
      const name = rest.slice(0, -3)
      if (!PROJECT_DOC_NAME_PATTERN.test(name)) {
        out.refused.push(refusedFile(entry.path, 'invalid_name', { kind: 'feature' }))
        continue
      }
      const f = { path: entry.path, entry }
      if (take(f)) out.features.set(name, f)
      continue
    }
    if (entry.path.startsWith(`${roots.specsRoot}/`)) {
      const rest = entry.path.slice(roots.specsRoot.length + 1).split('/')
      // a spec folder's images (SPC-17): any file may be there; one a document links to is checked when it is planned
      if (rest.length >= 3 && rest[1] === 'assets') {
        if (rest.length === 3 && SPEC_NAME_REGEX.test(rest[0]!)) {
          const folder = out.assets.get(rest[0]!) ?? new Map<string, ListedFile>()
          folder.set(rest[2]!, { path: entry.path, entry })
          out.assets.set(rest[0]!, folder)
        }
        continue
      }
      if (!wanted(entry.path)) continue
      if (rest.length < 2) {
        if (rest[0] === CONTENTS_FILE) {
          const f = { path: entry.path, entry }
          if (take(f, CONTENTS_FILE_MAX_BYTES)) out.contents = f
          continue
        }
        // a submodule where a spec folder would be; a file beside the folders (a README) is left alone
        if (entry.type === 'commit') out.refused.push(refusedFile(entry.path, 'not_a_file'))
        continue
      }
      const [slug, file] = rest as [string, string]
      if (!SPEC_NAME_REGEX.test(slug)) {
        if (!badFolders.has(slug)) out.refused.push(refusedFile(`${roots.specsRoot}/${slug}`, 'invalid_name'))
        badFolders.add(slug)
        continue
      }
      // what people signed here is not taken from a file (SGN-11)
      if (rest.length === 2 && file === SIGNATURES_FILE) continue
      // an API contract (DSI-1): <specs root>/<slug>/api/<file name>, nothing deeper
      const contract = rest.length === 3 && file === CONTRACTS_FOLDER ? rest[2]! : null
      if (contract === null ? rest.length > 2 || !SPEC_FILES.has(file) : !isContractName(contract)) {
        out.refused.push(refusedFile(entry.path, contract === null ? 'unknown_file' : 'invalid_name', { spec: slug, ...(contract === null ? {} : { kind: 'contract' as const }) }))
        continue
      }
      const f = { path: entry.path, entry }
      const name = contract === null ? file : `${CONTRACT_PREFIX}${contract}`
      if (!take(f, maxBytesOf(name))) {
        out.refused[out.refused.length - 1]!.spec = slug
        if (contract !== null) out.refused[out.refused.length - 1]!.kind = 'contract'
        continue
      }
      const folder = out.specs.get(slug) ?? new Map<string, ListedFile>()
      folder.set(name, f)
      out.specs.set(slug, folder)
      continue
    }
    if (entry.path.startsWith(`${roots.steeringRoot}/`)) {
      if (!wanted(entry.path)) continue
      const rest = entry.path.slice(roots.steeringRoot.length + 1)
      if (!rest.endsWith('.md')) continue // the steering folder holds other things too
      if (rest.includes('/')) {
        candidates.push({ path: entry.path, entry })
        continue
      }
      const name = rest.slice(0, -3)
      if (!PROJECT_DOC_NAME_PATTERN.test(name)) {
        out.refused.push(refusedFile(entry.path, 'invalid_name'))
        continue
      }
      const f = { path: entry.path, entry }
      if (take(f)) out.steering.set(name, f)
      continue
    }
    // anywhere else a person has to name the file, or a folder it is in
    if (paths && wanted(entry.path)) candidates.push({ path: entry.path, entry })
  }
  // what may be a design is no reason to refuse the import: it is read as far as there is room, and left out in silence
  let looked = 0
  for (const f of candidates) {
    const size = f.entry.size ?? 0
    if (looked >= DESIGN_CANDIDATES_MAX || files >= REPO_SYNC_LIMITS.filesPerTransfer) break
    if (notAFile(f.entry) || size > MAX_PROJECT_DOC_BYTES || bytes + size > REPO_SYNC_LIMITS.importTextBytes) continue
    if (designExportPathProblem(f.path, roots) !== null || f.path.startsWith(`${KNOWLEDGE_EXPORT_ROOT}/`)) continue
    looked += 1
    files += 1
    bytes += size
    out.designs.set(f.path, { ...f, known: false })
  }
  if (files > REPO_SYNC_LIMITS.filesPerTransfer) throw tooLarge('files_per_import', REPO_SYNC_LIMITS.filesPerTransfer, `An import reads at most ${REPO_SYNC_LIMITS.filesPerTransfer} files: choose folders.`)
  if (out.specs.size > REPO_SYNC_LIMITS.specsPerTransfer) throw tooLarge('specs_per_import', REPO_SYNC_LIMITS.specsPerTransfer, `An import reads at most ${REPO_SYNC_LIMITS.specsPerTransfer} specs: choose folders.`)
  if (bytes > REPO_SYNC_LIMITS.importTextBytes) throw tooLarge('import_text_bytes', REPO_SYNC_LIMITS.importTextBytes, 'An import reads at most 50 MB of text: choose folders.')
  return out
}

/** UTF-8 text of a Markdown document or `workflow.json` (a byte order mark is left out); throws for anything else. */
const markdownDecoder = new TextDecoder('utf-8', { fatal: true })
/** A blob's text: an API contract's byte for byte (DSI-1), another file's without a byte order mark; null when it is not UTF-8. */
function textOf(blob: Uint8Array, contract: boolean): string | null {
  if (contract) return textOfBytes(blob)
  try {
    return markdownDecoder.decode(blob)
  } catch {
    return null
  }
}

/** A listed file's bytes; null when they are more than `maxBytes` and the listing did not tell (GitLab's trees have no sizes). */
const readListed = (host: BlobHost, ref: RepoRef, entry: Pick<GitTreeEntry, 'sha' | 'size'>, maxBytes: number): Promise<Uint8Array | null> =>
  entry.size === undefined && host.readBlobUpTo ? host.readBlobUpTo(ref, entry.sha, maxBytes) : host.readBlob(ref, entry.sha)

/** Refuses a listed file that turned out to be too large when it was read, as `listRepository` does for one whose size it knows. */
function refuseTooLarge(listing: Listing, path: string, blobSha: string | null): void {
  const refuse = (extra: Partial<SpecImportFile>) => listing.refused.push(refusedFile(path, 'too_large', { blobSha, ...extra }))
  for (const [slug, files] of listing.specs) {
    for (const [name, f] of files) {
      if (f.path !== path) continue
      files.delete(name)
      if (files.size === 0) listing.specs.delete(slug)
      return void refuse({ spec: slug, ...(isContractFile(name) ? { kind: 'contract' as const } : {}) })
    }
  }
  for (const files of [listing.steering, listing.skills, listing.features]) for (const [name, f] of files) if (f.path === path) files.delete(name)
  const design = listing.designs.get(path)
  listing.designs.delete(path)
  if (design?.known !== false) refuse({})
}

/** Each listed file's text, by path; null for one that is not UTF-8. One that is too large moves to `listing.refused`. */
async function readTexts(host: GitHostClient, ref: ReturnType<typeof repoRefOf>, listing: Listing): Promise<Map<string, string | null>> {
  const all = [
    ...[...listing.specs.values()].flatMap((m) => [...m].map(([name, f]) => ({ ...f, name }))),
    ...[...listing.steering.values(), ...listing.skills.values(), ...listing.features.values(), ...(listing.featureSources ? [listing.featureSources] : [])].map((f) => ({ ...f, name: '' })),
    ...(listing.contents ? [{ ...listing.contents, name: CONTENTS_FILE }] : []),
    ...[...listing.designs.values()].filter((f) => f.known).map((f) => ({ ...f, name: '' })),
  ]
  const out = new Map<string, string | null>()
  let bytes = 0
  /** Reads `files`; false once more was read than an import may, with the files that were not read any more. */
  const read = async (files: ReadonlyArray<ListedFile & { name: string }>): Promise<boolean> => {
    for (let i = 0; i < files.length; i += READ_CONCURRENCY) {
      const batch = files.slice(i, i + READ_CONCURRENCY)
      const blobs = await Promise.all(batch.map((f) => readListed(host, ref, f.entry, maxBytesOf(f.name))))
      batch.forEach((f, j) => {
        const b = blobs[j] ?? null
        if (b === null) return refuseTooLarge(listing, f.path, blobShaOf(f.entry))
        bytes += b.byteLength
        out.set(f.path, b.byteLength > maxBytesOf(f.name) ? null : textOf(b, isContractFile(f.name)))
      })
      // a tree without sizes (GitHub gives them, GitLab does not) is checked as the bytes come
      if (bytes > REPO_SYNC_LIMITS.importTextBytes) return false
    }
    return true
  }
  if (!(await read(all))) throw tooLarge('import_text_bytes', REPO_SYNC_LIMITS.importTextBytes, 'An import reads at most 50 MB of text: choose folders.')
  // last the files that may be no documents at all: one without a text is left out in silence (`buildPlan`)
  await read([...listing.designs.values()].filter((f) => !f.known).map((f) => ({ ...f, name: '' })))
  return out
}

// ── images (SPC-17) ─────────────────────────────────────────────────────────

/** The paths of the listed Markdown documents of specs (not `workflow.json`, `sources.json` or an API contract). */
const specDocumentPaths = (listing: Listing) => [...listing.specs.values()].flatMap((m) => [...m.entries()].filter(([name]) => isDocumentFile(name)).map(([, f]) => f.path))

/** The attachment ids of the `assets/<id>-…` links of the listed spec documents. */
export function linkedImageIds(listing: Listing, texts: ReadonlyMap<string, string | null>): string[] {
  return [...new Set(specDocumentPaths(listing).flatMap((path) => assetIdsIn(texts.get(path) ?? '')))]
}

/** `texts` with each spec document's links to the project's images (`known`) read back as their addresses. Pure. */
export function withKnownImages(listing: Listing, texts: ReadonlyMap<string, string | null>, orgId: string, known: ReadonlySet<string>): Map<string, string | null> {
  const out = new Map(texts)
  if (known.size === 0) return out
  for (const path of specDocumentPaths(listing)) {
    const text = texts.get(path)
    if (text) out.set(path, fromAssetLinks(text, orgId, known))
  }
  return out
}

/** What `planAssets` found: the files, and by spec the names of those that an image of the spec holds already. */
export interface AssetPlan {
  files: SpecImportFile[]
  kept: Map<string, Map<string, string>>
}

/**
 * The plan of the `assets/` files the changed spec documents link to (see the file comment), each checked as an upload
 * is; `counts` are the images each document holds now, `images` those of each spec by their bytes: such a file is
 * `unchanged` and adds nothing. A file is counted for the first document (in path order) that links to it, as apply adds it.
 */
export async function planAssets(
  host: BlobHost,
  ref: RepoRef,
  listing: Listing,
  texts: ReadonlyMap<string, string | null>,
  plan: readonly SpecImportFile[],
  counts: ReadonlyMap<string, number>,
  images: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map(),
): Promise<AssetPlan> {
  const out: SpecImportFile[] = []
  const kept: AssetPlan['kept'] = new Map()
  const toRead: Array<{ file: SpecImportFile; slug: string; target: string; name: string; size: number | undefined }> = []
  const planned = new Map<string, number>()
  let files = 0
  let bytes = 0
  const byPath = new Map(plan.map((f) => [f.path, f]))
  for (const [slug, folder] of listing.assets) {
    const docs = listing.specs.get(slug)
    if (!docs) continue
    const seen = new Set<string>()
    for (const name of [...docs.keys()].filter(isDocumentFile).sort()) {
      const listed = docs.get(name)!
      const entry = byPath.get(listed.path)
      if (!entry || entry.status === 'refused' || entry.status === 'unchanged') continue
      const target = entry.documentId ?? listed.path
      for (const assetName of assetNamesIn(texts.get(listed.path) ?? '')) {
        const f = folder.get(assetName)
        if (!f || seen.has(assetName)) continue
        seen.add(assetName)
        const blobSha = blobShaOf(f.entry)
        const file: SpecImportFile = { ...refusedFile(f.path, 'asset_type_not_allowed'), status: 'new', reason: null, spec: slug, kind: 'asset', documentId: entry.documentId, blobSha }
        const refuse = (reason: SpecImportRefusal) => out.push({ ...file, status: 'refused', reason })
        const size = f.entry.size ?? 0
        if (notAFile(f.entry) || !blobSha) refuse('not_a_file')
        else if (size > ATTACHMENT_LIMITS.maxBytes) refuse('asset_too_large')
        else if (!assetImageType(assetName)) refuse('asset_type_not_allowed')
        else if (files >= ASSET_LIMITS.importFiles || bytes + size > ASSET_LIMITS.importBytes) refuse('asset_limit_reached')
        else {
          files += 1
          bytes += size
          toRead.push({ file, slug, target, name: assetName, size: f.entry.size })
        }
      }
    }
  }
  for (let i = 0; i < toRead.length; i += READ_CONCURRENCY) {
    const batch = toRead.slice(i, i + READ_CONCURRENCY)
    // GitLab told no sizes: past the limit of one import nothing more is read
    const full = bytes > ASSET_LIMITS.importBytes
    const blobs = full ? [] : await Promise.all(batch.map((a) => readListed(host, ref, { sha: a.file.blobSha!, size: a.size }, ATTACHMENT_LIMITS.maxBytes)))
    batch.forEach((a, j) => {
      const blob = blobs[j] ?? null
      const refuse = (reason: SpecImportRefusal) => out.push({ ...a.file, status: 'refused', reason })
      if (full) return refuse('asset_limit_reached')
      if (blob === null) return refuse('asset_too_large')
      if (a.size === undefined) bytes += blob.byteLength
      if (bytes > ASSET_LIMITS.importBytes) return refuse('asset_limit_reached')
      const check = checkAssetFile(a.name, blob)
      if (!check.ok) return refuse(check.reason)
      const same = images.get(a.slug)?.get(sha256OfFile(blob))
      if (same) {
        kept.set(a.slug, (kept.get(a.slug) ?? new Map<string, string>()).set(a.name, same))
        return out.push({ ...a.file, status: 'unchanged' })
      }
      const held = (counts.get(a.target) ?? 0) + (planned.get(a.target) ?? 0)
      if (held >= ATTACHMENT_LIMITS.imagesPerDocument) return refuse('asset_limit_reached')
      planned.set(a.target, (planned.get(a.target) ?? 0) + 1)
      return out.push(a.file)
    })
  }
  return { files: out, kept }
}

/** `texts` with the links to the files that images of the specs hold already (`kept`) pointing at those images. Pure. */
export function withKeptImages(listing: Listing, texts: ReadonlyMap<string, string | null>, orgId: string, kept: AssetPlan['kept']): Map<string, string | null> {
  const out = new Map(texts)
  for (const [slug, names] of kept) {
    for (const [name, f] of listing.specs.get(slug) ?? []) {
      const text = texts.get(f.path)
      if (isDocumentFile(name) && text) out.set(f.path, toAddedAssets(text, orgId, names))
    }
  }
  return out
}

// ── the plan ────────────────────────────────────────────────────────────────

export interface PlanTargets {
  specs: Map<string, ImportTargetSpec>
  projectDocs: ImportTargetDocument[]
  states: Map<string, SyncState>
  /** The repository imported from (`spec_project_repositories.id`): its system design documents and those of none. */
  repositoryId?: string
  /** Names and files that deleted product, steering and system design documents hold until they are purged. */
  reservedDocuments?: ReservedDocuments
  /** SSK-1: names the project's deleted skills hold until they are purged; a new skill of such a name is refused. */
  reservedSkillNames?: ReadonlySet<string>
  /** DOC-1.3: the same for features. */
  reservedFeatureNames?: ReadonlySet<string>
  /** DSI-1: false while API contracts are switched off: a new or changed one is refused. */
  contractsOpen?: boolean
  /** Whether the import approves a phase of a spec here, or with null of one it makes (`importApprovals`); absent: every one. */
  approves?: (specId: string | null, phase: SpecPhase) => boolean
  /** TRC-1: what the `sources.json` of each spec here would do, by the spec's slug. */
  sources?: ReadonlyMap<string, SourcesTarget>
  /** RUL-1: how many sources of the features' `sources.json` the features here do not have. */
  featureSources?: FeatureSourcesTarget
  /** DOC-7: the folders here, with what is in them, and the ids of the live specs by their folder's name in a repository. */
  contents?: PlacesHere | null
}

interface PlacesHere extends ContentsInput {
  specIds: ReadonlyMap<string, string>
}

/** How many sources of a file are not here yet (or find their file now), and whether one of them is of an approved document. */
export interface SourcesTarget {
  changes: number
  locked: boolean
}

/** The parsed `workflow.json` of a spec folder: undefined without one, null when it does not parse. */
export function workflowOf(text: string | null | undefined): SpecWorkflowState | null | undefined {
  if (text === undefined) return undefined
  if (text === null) return null
  try {
    return parseWorkflowState(JSON.parse(text))
  } catch {
    return null
  }
}

/** The type of a spec folder: its workflow's flow, or the grammar's rule (a `bugfix.md` makes a bugfix spec). */
export const typeOfFolder = (state: SpecWorkflowState | null | undefined, files: ReadonlyMap<string, unknown>): SpecType =>
  state ? (state.flow === 'bugfix' ? 'bugfix' : 'feature') : files.has('bugfix.md') ? 'bugfix' : 'feature'

/**
 * The phases `theirs` approved that `ours` has not, in the flow's order. The file of a merged export still holds the
 * approval that was withdrawn here since (`reopened`): one from before that does not come back, nor does a later phase.
 */
export function approvalsToImport(theirs: SpecWorkflowState, ours: SpecWorkflowState | null, reopened: Readonly<Record<string, Date>> = {}): SpecPhase[] {
  const phases: SpecPhase[] = []
  for (const phase of flowPhases(ours?.flow ?? theirs.flow) as SpecPhase[]) {
    if (ours && isPhaseApproved(ours, phase)) continue
    const at = theirs.approvals[phase]?.approvedAt
    const since = reopened[phase]
    if (!at || (since && !(Date.parse(at) > since.getTime()))) break
    phases.push(phase)
  }
  return phases
}

const ofRepository = (d: Pick<ImportTargetDocument, 'repositoryId'>, repositoryId: string | undefined) => d.repositoryId === null || repositoryId === undefined || d.repositoryId === repositoryId

/** The document whose file is at `path`: the one last synced with it, else the system design document exported there. */
function documentOfPath(path: string, targets: Pick<PlanTargets, 'projectDocs' | 'states' | 'repositoryId'>): ImportTargetDocument | null {
  const docs = targets.projectDocs
  return docs.find((d) => targets.states.get(d.id)?.path === path) ?? docs.find((d) => d.kind === 'system_design' && d.exportPath === path && ofRepository(d, targets.repositoryId)) ?? null
}

/** Where a steering file goes (see the file comment). */
export function steeringTarget(path: string, name: string, targets: Pick<PlanTargets, 'projectDocs' | 'states' | 'repositoryId'>): ImportTargetDocument | null {
  const docs = targets.projectDocs
  const there = documentOfPath(path, targets)
  if (there) return there
  const design = name.startsWith('design-') ? docs.find((d) => d.kind === 'system_design' && d.exportPath === null && d.name === name.slice('design-'.length)) : undefined
  return design ?? docs.find((d) => (d.kind === 'product' || d.kind === 'steering') && d.name === name) ?? null
}

/** Where a skill's `SKILL.md` goes (SSK-1): the skill whose sync state is at its path, else the skill of its folder's name. */
export function skillTarget(path: string, name: string, targets: Pick<PlanTargets, 'projectDocs' | 'states'>): ImportTargetDocument | null {
  const docs = targets.projectDocs.filter((d) => d.kind === 'skill')
  return docs.find((d) => targets.states.get(d.id)?.path === path) ?? docs.find((d) => d.name === name) ?? null
}

/** Where a feature's file goes (DOC-1.3): the feature whose sync state is at its path, else the feature of its name. */
export function featureTarget(path: string, name: string, targets: Pick<PlanTargets, 'projectDocs' | 'states'>): ImportTargetDocument | null {
  const docs = targets.projectDocs.filter((d) => d.kind === 'feature')
  return docs.find((d) => targets.states.get(d.id)?.path === path) ?? docs.find((d) => d.name === name) ?? null
}

/** The name of a system design document made from a new steering file: `design-<x>.md` is `<x>`, any other its file name. */
export function designNameOf(fileName: string): string {
  const stripped = fileName.startsWith('design-') ? fileName.slice('design-'.length) : ''
  return PROJECT_DOC_NAME_PATTERN.test(stripped) ? stripped : fileName
}

/** The kind of a new steering file: a starter document's kind by name, else steering. */
export const newSteeringKind = (name: string): 'product' | 'steering' => starterProjectDoc(name)?.kind ?? 'steering'

/** A document's name from its file: `docs/architecture/ledger.md` is `ledger`. */
const fileNameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')

/**
 * Why a product, steering or system design file cannot be imported, before anything is done: over the size of a project's
 * document, or a new one whose name or place another document has, or a deleted one still holds. Applying it would fail
 * there and stop the import with all that comes after it.
 */
function refusalOfDocument(path: string, kind: SpecDocumentKind, doc: ImportTargetDocument | null, text: string, inSteeringFolder: boolean, targets: PlanTargets): SpecImportRefusal | null {
  if (new TextEncoder().encode(text).byteLength > MAX_PROJECT_DOC_BYTES) return 'too_large'
  if (doc) return null
  const name = fileNameOf(path)
  const reserved = targets.reservedDocuments
  const isHere = (of: string) => of.toLowerCase() === path.toLowerCase()
  // a product or steering document is written to every repository, so a design of any of them stands in its way
  const isInTheWay = (d: { repositoryId: string | null }) => kind !== 'system_design' || ofRepository(d, targets.repositoryId)
  if (inSteeringFolder && reserved?.names.has(name)) return 'name_reserved'
  if (reserved?.designs.some((d) => isHere(d.path) && isInTheWay(d))) return 'name_reserved'
  if (kind === 'system_design' && !PROJECT_DOC_NAME_PATTERN.test(designNameOf(name))) return 'invalid_name'
  // `docs/API.md` beside `docs/api.md`: one file on Windows and macOS, so only one of them can be a document's
  if (targets.projectDocs.some((d) => d.kind === 'system_design' && d.exportPath !== null && isHere(d.exportPath) && isInTheWay(d))) return 'name_taken'
  return null
}

/**
 * The text here as the repository would hold it: a skill's front matter names the skill (SSK-1), whatever its stored
 * text still says after a rename, so a stale name line is not a change of ours that the merge keeps.
 */
const mineOf = (doc: Pick<ImportTargetDocument, 'kind' | 'name' | 'markdown'>): string => (doc.kind === 'skill' ? projectDocumentText({ kind: 'skill', name: doc.name, markdown: doc.markdown }) : doc.markdown)

/** The plan of the API contracts of one spec folder (DSI-1, see the file comment), in the order of their names. */
function planContracts(slug: string, files: ReadonlyMap<string, ListedFile>, existing: ImportTargetSpec | null, texts: ReadonlyMap<string, string | null>, targets: PlanTargets): SpecImportFile[] {
  const here = existing?.documents.filter((d) => d.kind === 'contract') ?? []
  const workflow = existing ? parseWorkflowState(existing.workflow) : null
  const designApproved = workflow !== null && isPhaseApproved(workflow, 'design')
  // the names of the spec's contracts, and of the new ones planned so far: one of each, whatever the case of its letters
  const names = new Set(here.map((d) => d.name!.toLowerCase()))
  return [...files].filter(([file]) => isContractFile(file)).map(([file, f]) => {
    const name = file.slice(CONTRACT_PREFIX.length)
    const blobSha = blobShaOf(f.entry)
    const refused = (reason: SpecImportRefusal, doc?: ImportTargetDocument) => refusedFile(f.path, reason, { spec: slug, kind: 'contract', blobSha, documentId: doc?.id ?? null, revision: doc?.revision ?? null })
    const text = texts.get(f.path)
    if (text === null || text === undefined) return refused('invalid_text')
    const doc = here.find((d) => targets.states.get(d.id)?.path === f.path) ?? here.find((d) => d.name === name)
    if (doc) {
      const planned = planDocument(f.path, slug, 'contract', doc, text, blobSha, targets.states)
      return targets.contractsOpen === false && planned.status !== 'unchanged' && planned.status !== 'refused' ? refused('feature_off', doc) : planned
    }
    if (targets.contractsOpen === false) return refused('feature_off')
    if (names.has(name.toLowerCase())) return refused('name_taken')
    if (designApproved) return refused('document_locked')
    if (names.size >= MAX_CONTRACTS_PER_SPEC) return refused('contract_limit_reached')
    names.add(name.toLowerCase())
    return { ...refused('invalid_text'), status: 'new' as const, reason: null }
  })
}

function planDocument(path: string, spec: string | null, kind: SpecDocumentKind, doc: ImportTargetDocument, text: string, blobSha: string | null, states: Map<string, SyncState>): SpecImportFile {
  const base = states.get(doc.id)?.baseMarkdown ?? null
  const p = planFile({ base, mine: mineOf(doc), theirs: text, kind })
  const file: SpecImportFile = { path, status: p.status, reason: null, spec, kind, documentId: doc.id, revision: doc.revision, blobSha, chunks: p.status === 'conflict' ? p.chunks : [], approvals: [] }
  if (p.status !== 'unchanged' && doc.lock === 'approved') return { ...file, status: 'refused', reason: 'document_locked', chunks: [] }
  return file
}

/** The plan of every listed file (see the file comment), sorted by path. Pure. */
export function buildPlan(listing: Listing, texts: ReadonlyMap<string, string | null>, targets: PlanTargets): SpecImportFile[] {
  const out: SpecImportFile[] = [...listing.refused]
  for (const [slug, files] of listing.specs) {
    const wf = files.get(WORKFLOW_FILE)
    const theirs = workflowOf(wf ? texts.get(wf.path) : undefined)
    const existing = targets.specs.get(slug) ?? null
    const repoType = typeOfFolder(theirs, files)
    const type = existing?.type ?? repoType
    const typeChanged = existing !== null && existing.type !== repoType
    if (!typeChanged) out.push(...planContracts(slug, files, existing, texts, targets))
    for (const [name, f] of files) {
      const blobSha = blobShaOf(f.entry)
      const text = texts.get(f.path)
      if (typeChanged) {
        out.push(refusedFile(f.path, 'type_changed', { spec: slug, blobSha }))
        continue
      }
      if (isContractFile(name)) continue // planned above
      if (name === WORKFLOW_FILE) {
        if (!theirs) {
          out.push(refusedFile(f.path, 'invalid_workflow', { spec: slug, kind: 'workflow', blobSha }))
          continue
        }
        const ours = existing ? parseWorkflowState(existing.workflow) : null
        const approved = approvalsToImport(theirs, ours, existing?.reopened)
        // a phase is approved after the one before it: the first that waits for its people here holds the later ones
        const held = approved.findIndex((phase) => targets.approves?.(existing?.id ?? null, phase) === false)
        const approvals = held === -1 ? approved : approved.slice(0, held)
        out.push({
          ...refusedFile(f.path, 'invalid_workflow'),
          status: existing ? (approvals.length > 0 ? 'fast_forward' : 'unchanged') : 'new',
          reason: null,
          spec: slug,
          kind: 'workflow',
          blobSha,
          approvals,
          ...(held === -1 ? {} : { approvalsHeld: approved.slice(held) }),
        })
        continue
      }
      if (name === SOURCES_FILE) {
        const file = parseSourcesFile(text)
        const target = targets.sources?.get(slug)
        const refuse = (reason: SpecImportRefusal) => out.push(refusedFile(f.path, reason, { spec: slug, kind: 'sources', blobSha }))
        if (!file) refuse('invalid_sources')
        else if (!existing && ![...files.keys()].some(isDocumentFile)) refuse('unknown_file')
        else if (target?.locked) refuse('document_locked')
        else {
          const sources = existing ? (target?.changes ?? 0) : Object.values(file.documents).reduce((sum, entries) => sum + entries.length, 0)
          out.push({ ...refusedFile(f.path, 'invalid_sources'), status: !existing ? 'new' : sources > 0 ? 'fast_forward' : 'unchanged', reason: null, spec: slug, kind: 'sources', blobSha, sources })
        }
        continue
      }
      const kind = name.slice(0, -3) as SpecDocumentKind
      if (!SPEC_FILE_KINDS[type].includes(kind)) {
        out.push(refusedFile(f.path, 'unknown_file', { spec: slug, blobSha }))
        continue
      }
      if (text === null || text === undefined) {
        out.push(refusedFile(f.path, 'invalid_text', { spec: slug, kind, blobSha }))
        continue
      }
      if (!existing) {
        out.push({ ...refusedFile(f.path, 'invalid_text'), status: 'new', reason: null, spec: slug, kind, blobSha })
        continue
      }
      const doc = existing.documents.find((d) => d.kind === kind)
      if (!doc) {
        out.push(refusedFile(f.path, 'unknown_file', { spec: slug, kind, blobSha }))
        continue
      }
      out.push(planDocument(f.path, slug, kind, doc, text, blobSha, targets.states))
    }
  }
  for (const [name, f] of listing.steering) {
    const blobSha = blobShaOf(f.entry)
    const text = texts.get(f.path)
    const doc = steeringTarget(f.path, name, targets)
    // DSI-4: the glossary an export made from the project's terms is no document (the terms are changed here)
    if (!doc && name === GLOSSARY_DOC_NAME && typeof text === 'string' && isExportedGlossary(text)) continue
    const systemDesign = typeof text === 'string' && designFrontMatterOf(text).systemDesign
    const kind = (doc?.kind ?? (systemDesign ? 'system_design' : newSteeringKind(name))) as SpecDocumentKind
    if (text === null || text === undefined) {
      out.push(refusedFile(f.path, 'invalid_text', { kind, blobSha }))
      continue
    }
    const refused = refusalOfDocument(f.path, kind, doc, text, true, targets)
    if (refused) {
      out.push(refusedFile(f.path, refused, { kind, blobSha }))
      continue
    }
    if (!doc) {
      out.push({ ...refusedFile(f.path, 'invalid_text'), status: 'new', reason: null, kind, blobSha })
      continue
    }
    const planned = planDocument(f.path, null, kind, doc, text, blobSha, targets.states)
    out.push(kind === 'system_design' && !systemDesign ? { ...planned, note: 'kind_from_export' } : planned)
  }
  // a system design document with a path of its own; a file of no document that does not say it is one is left out
  for (const [path, f] of listing.designs) {
    const blobSha = blobShaOf(f.entry)
    const text = texts.get(path)
    const doc = documentOfPath(path, targets)
    const systemDesign = typeof text === 'string' && designFrontMatterOf(text).systemDesign
    if (!doc && !systemDesign) continue
    const kind = (doc?.kind ?? 'system_design') as SpecDocumentKind
    if (text === null || text === undefined) {
      out.push(refusedFile(path, 'invalid_text', { kind, blobSha }))
      continue
    }
    const refused = refusalOfDocument(path, kind, doc, text, false, targets)
    if (refused) out.push(refusedFile(path, refused, { kind, blobSha }))
    else if (!doc) out.push({ ...refusedFile(path, 'invalid_text'), status: 'new', reason: null, kind, blobSha })
    else {
      const planned = planDocument(path, null, kind, doc, text, blobSha, targets.states)
      out.push(kind === 'system_design' && !systemDesign ? { ...planned, note: 'kind_from_export' } : planned)
    }
  }
  for (const [name, f] of listing.skills) {
    const blobSha = blobShaOf(f.entry)
    const text = texts.get(f.path)
    if (text === null || text === undefined) {
      out.push(refusedFile(f.path, 'invalid_text', { kind: 'skill', blobSha }))
      continue
    }
    // a skill holds at most 256 KB (the listing refused only what is over 512 KB)
    if (new TextEncoder().encode(text).byteLength > MAX_SKILL_BYTES) {
      out.push(refusedFile(f.path, 'too_large', { kind: 'skill', blobSha }))
      continue
    }
    const doc = skillTarget(f.path, name, targets)
    if (!doc && targets.reservedSkillNames?.has(name)) {
      out.push(refusedFile(f.path, 'name_reserved', { kind: 'skill', blobSha }))
      continue
    }
    if (!doc) {
      out.push({ ...refusedFile(f.path, 'invalid_text'), status: 'new', reason: null, kind: 'skill', blobSha })
      continue
    }
    out.push(planDocument(f.path, null, 'skill', doc, text, blobSha, targets.states))
  }
  for (const [name, f] of listing.features) {
    const blobSha = blobShaOf(f.entry)
    const text = texts.get(f.path)
    if (text === null || text === undefined) {
      out.push(refusedFile(f.path, 'invalid_text', { kind: 'feature', blobSha }))
      continue
    }
    // a feature holds at most 256 KB, as every project document (the listing refused only what is over 512 KB)
    if (new TextEncoder().encode(text).byteLength > MAX_PROJECT_DOC_BYTES) {
      out.push(refusedFile(f.path, 'too_large', { kind: 'feature', blobSha }))
      continue
    }
    const doc = featureTarget(f.path, name, targets)
    if (!doc && targets.reservedFeatureNames?.has(name)) {
      out.push(refusedFile(f.path, 'name_reserved', { kind: 'feature', blobSha }))
      continue
    }
    if (!doc) {
      out.push({ ...refusedFile(f.path, 'invalid_text'), status: 'new', reason: null, kind: 'feature', blobSha })
      continue
    }
    out.push(planDocument(f.path, null, 'feature', doc, text, blobSha, targets.states))
  }
  if (listing.featureSources) {
    const f = listing.featureSources
    const blobSha = blobShaOf(f.entry)
    const file = parseFeatureSources(texts.get(f.path))
    if (!file) out.push(refusedFile(f.path, 'invalid_sources', { kind: 'sources', blobSha }))
    else {
      const made = [...listing.features].filter(([name, l]) => !featureTarget(l.path, name, targets) && out.some((o) => o.path === l.path && o.status === 'new'))
      const sources = (targets.featureSources?.sources ?? 0) + made.reduce((sum, [name]) => sum + (featureEntries(file, name)?.length ?? 0), 0)
      const confirmations = targets.featureSources?.confirmations ?? 0
      out.push({ ...refusedFile(f.path, 'invalid_sources'), status: sources + confirmations > 0 ? 'fast_forward' : 'unchanged', reason: null, kind: 'sources', blobSha, sources, ...(confirmations > 0 ? { confirmations } : {}) })
    }
  }
  if (listing.contents) {
    const f = listing.contents
    const blobSha = blobShaOf(f.entry)
    const file = parseContentsFile(texts.get(f.path))
    if (!file) out.push(refusedFile(f.path, 'invalid_contents', { kind: 'contents', blobSha }))
    else {
      const added = new Set(out.filter((o) => o.status === 'new').map((o) => (o.spec === null ? `document:${o.path}` : `spec:${o.spec}`)))
      const found = placesOf(file, targets.contents ?? { folders: [], items: [] }, (entry) =>
        'spec' in entry
          ? (targets.contents?.specIds.get(entry.spec) ?? (added.has(`spec:${entry.spec}`) ? 'new' : null))
          : added.has(`document:${entry.document}`)
            ? 'new'
            : documentAt(entry.document, targets),
      )
      const places = found.folders + found.entries
      out.push({ ...refusedFile(f.path, 'invalid_contents'), status: places > 0 ? 'fast_forward' : 'unchanged', reason: null, kind: 'contents', blobSha, places })
    }
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** DOC-7: the project document that a path of `contents.json` is here; its folder has a place for some kinds only. */
function documentAt(path: string, targets: Pick<PlanTargets, 'projectDocs' | 'states' | 'repositoryId'>): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')
  return steeringTarget(path, name, targets)?.id ?? null
}

async function placesHere(tx: OrgTx, projectId: string): Promise<PlacesHere> {
  const specs = await tx.named('specs.repo_sync.import.spec_slugs')<{ id: string; slug: string }>`
    select id, slug from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null`
  return { folders: await readFolders(tx, projectId), items: await readItems(tx, projectId), specIds: new Map(specs.map((s) => [s.slug, s.id])) }
}

// ── the preview ─────────────────────────────────────────────────────────────

export interface PreviewImport {
  orgId: string
  projectId: string
  actor: SpecsChangeActor
  body: CreateSpecImportBody
}

/** The ref's commit and tree: a full sha is a commit first, anything else a branch; 404 `ref_not_found`. */
async function resolveRef(host: GitHostClient, ref: ReturnType<typeof repoRefOf>, name: string, repo: ConnectedRepository) {
  const head = (SHA.test(name) ? await host.getCommit(ref, name) : null) ?? (await host.getBranchHead(ref, name))
  if (!head) await host.assertReadable?.(ref)
  if (!head) throw new ApiError('not_found', `${name} is not a branch or commit of ${repo.fullName}.`, { details: { reason: 'ref_not_found', ref: name, ...ofDefaultBranch(repo, name) } })
  return head
}

/** The folders an import reads. */
const importRoots = (repo: Pick<ConnectedRepository, 'specsRoot' | 'steeringRoot'>) => [repo.specsRoot, repo.steeringRoot, SKILLS_ROOT, FEATURES_ROOT]

/** The files and folders that a person named, without the slashes around them; undefined for all, as when the root itself is named. */
export function namedPaths(paths: readonly string[] | undefined): string[] | undefined {
  const named = paths?.map((p) => p.trim().replace(/^(?:\.?\/)+|\/+$/g, ''))
  return named?.some((p) => p === '' || p === '.') ? undefined : named
}

/** The listing without the `sources.json` files: nothing is said about them while `specs.requirement_sources` is off. */
function leaveSourcesOut(listing: Listing): void {
  for (const [slug, files] of listing.specs) if (files.delete(SOURCES_FILE) && files.size === 0) listing.specs.delete(slug)
  listing.featureSources = null
  listing.refused = listing.refused.filter((f) => !(f.path === FEATURE_SOURCES_PATH || (f.spec !== null && f.kind !== 'contract' && f.path.endsWith(`/${SOURCES_FILE}`))))
}

/** RUL-1: the entries of the feature `name` in the features' `sources.json`. */
const featureEntries = (file: FeatureSources, name: string) => (Object.hasOwn(file.features, name) ? file.features[name] : undefined)
/** RUL-2: the rules of the feature `name` that a person confirmed, as the file has them. */
const confirmedEntries = (file: FeatureSources, name: string) => (file.confirmed && Object.hasOwn(file.confirmed, name) ? file.confirmed[name]! : [])

/** What the features' `sources.json` would add: sources, and rules a person confirmed (RUL-2). */
interface FeatureSourcesTarget {
  sources: number
  confirmations: number
}

/** RUL-1: the project's features that the file names, each with the entries that are its. */
async function featureDocuments(tx: OrgTx, projectId: string, file: FeatureSources): Promise<Array<{ document: SourcesDocument; name: string }>> {
  const rows = await tx.named('specs.repo_sync.sources.features')<{ id: string; name: string; markdown: string }>`
    select id, name, markdown from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null and name is not null order by id`
  return rows.filter((r) => featureEntries(file, r.name) || confirmedEntries(file, r.name).length > 0).map((r) => ({ name: r.name, document: { id: r.id, kind: 'feature', markdown: r.markdown, locked: false } }))
}

/** What the features' `sources.json` would add, read against the repository's text of the features. */
async function featureSourcesTarget(tx: OrgTx, input: PreviewImport, listing: Listing, texts: ReadonlyMap<string, string | null>, env: SourcesFileEnv | undefined): Promise<FeatureSourcesTarget> {
  const file = listing.featureSources ? parseFeatureSources(texts.get(listing.featureSources.path)) : null
  if (!file || !input.actor.userId) return { sources: 0, confirmations: 0 }
  const documents = (await featureDocuments(tx, input.projectId, file)).map(({ document, name }) => {
    const theirs = listing.features.get(name)
    return { name, document: { ...document, markdown: (theirs && texts.get(theirs.path)) ?? document.markdown } }
  })
  const names = new Map(documents.map((d) => [d.document.id, d.name]))
  const plan = await planSources(tx, { userId: input.actor.userId }, input.projectId, documents.map((d) => d.document), (d) => featureEntries(file, names.get(d.id)!) ?? [])
  let confirmations = 0
  if (file.confirmed && env?.confirmations?.taken({ orgId: input.orgId, userId: input.actor.userId })) {
    const ids = new Map(documents.map((d) => [d.name, d.document.id]))
    for (const [name, entries] of Object.entries(file.confirmed)) {
      const theirs = listing.features.get(name)
      const markdown = (theirs && texts.get(theirs.path)) ?? documents.find((d) => d.name === name)?.document.markdown
      if (markdown) confirmations += await countImportable(tx, env.confirmations.keys, { id: ids.get(name) ?? null, name }, rulesWithValues(markdown), entries)
    }
  }
  return { sources: plan.add.length + plan.found.length, confirmations }
}

const sourcesDocument = (d: ImportTargetDocument): SourcesDocument => ({ id: d.id, kind: d.kind, markdown: d.markdown, locked: d.lock === 'approved' })

/** What the `sources.json` of each spec here would add, read against the repository's text of its documents (TRC-1). */
async function sourcesTargets(tx: OrgTx, input: PreviewImport, listing: Listing, texts: ReadonlyMap<string, string | null>, specs: ReadonlyMap<string, ImportTargetSpec>): Promise<Map<string, SourcesTarget>> {
  const out = new Map<string, SourcesTarget>()
  for (const [slug, spec] of specs) {
    const files = listing.specs.get(slug)
    const listed = files?.get(SOURCES_FILE)
    const file = listed ? parseSourcesFile(texts.get(listed.path)) : null
    if (!file || !input.actor.userId) continue
    const documents = spec.documents.map((d) => {
      const theirs = files?.get(`${d.kind}.md`)
      return { ...sourcesDocument(d), markdown: (theirs && texts.get(theirs.path)) ?? d.markdown }
    })
    const plan = await planSources(tx, { userId: input.actor.userId }, input.projectId, documents, entriesOfKind(file))
    const changes = [...plan.add, ...plan.found]
    out.set(slug, { changes: changes.length, locked: changes.some((p) => p.document.locked) })
  }
  return out
}

export async function previewImport(env: ImportEnv, input: PreviewImport): Promise<SpecImport> {
  const now = new Date(env.now())
  const { repo, own } = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      if (!(await getProject(tx, input.projectId))) throw new ApiError('not_found')
      const repo = await connectedRepository(tx, input.projectId, input.body.repositoryId).catch((e: unknown) => {
        if (e instanceof ApiError && e.code === 'not_found') env.assertHost?.(input.orgId, null)
        throw e
      })
      env.assertHost?.(input.orgId, repo)
      if (repo.removed) throw new ApiError('conflict', `The repository was removed from the ${removedFrom(repo.provider)}.`, { details: { reason: 'repository_removed', ...(repo.provider === 'github' ? {} : { provider: repo.provider }) } })
      if (!syncsWith(repo.provider)) throw new ApiError('conflict', 'Import reads repositories on GitHub, GitLab, Azure DevOps and Bitbucket only.', { details: { reason: 'provider_not_supported', provider: repo.provider } })
      const hour = await importsInLastHour(tx, input.projectId, now)
      if (hour.count >= REPO_SYNC_LIMITS.importsPerHour) {
        const retryAfter = Math.max(1, Math.ceil(((hour.oldest?.getTime() ?? now.getTime()) + 3_600_000 - now.getTime()) / 1000))
        throw new ApiError('rate_limited', `A project can be imported ${REPO_SYNC_LIMITS.importsPerHour} times an hour.`, { details: { limit: 'imports_per_hour', retryAfterSeconds: retryAfter }, headers: { 'Retry-After': String(retryAfter) } })
      }
      return { repo, own: await designPathsOf(tx, input.projectId, repo.id) }
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.import.start' },
  )
  const refName = input.body.ref ?? repo.defaultBranch ?? 'main'
  let plan: SpecImportFile[]
  let commitSha: string
  let asked: GitHostClient | undefined
  try {
    const host = (asked = env.host(input.orgId, repo))
    const ref = repoRefOf(input.orgId, repo)
    const head = await resolveRef(host, ref, refName, repo)
    commitSha = head.commitSha
    const paths = namedPaths(input.body.paths)
    // a design may be anywhere: where one of the project's is, and what the person names
    const tree = await host.readTree(ref, head.treeSha, [...importRoots(repo), ...(paths ?? [])], [...own, ...(paths ?? [])])
    const listing = listRepository(tree, repo, paths, own)
    const sources = env.sources?.flagEnabled({ orgId: input.orgId, ...(input.actor.userId ? { userId: input.actor.userId } : {}) }) === true
    if (!sources) leaveSourcesOut(listing)
    if (env.foldersOpen === false) listing.contents = null
    const read = await readTexts(host, ref, listing)
    const targets = await env.db.withOrg(
      input.orgId,
      async (tx) => {
        const found = await importTargets(tx, input.projectId, [...listing.specs.keys()])
        const documentIds = [...found.specs.values()].flatMap((s) => s.documents.map((d) => d.id))
        return { ...found, states: await syncStates(tx, repo.id), repositoryId: repo.id, images: await documentImages(tx, input.projectId, linkedImageIds(listing, read)), counts: await imageCounts(tx, documentIds), held: await imagesOfSpecs(tx, input.projectId, [...found.specs.keys()]), approves: await importApprovals(tx, input.actor, input.projectId, [...found.specs.values()].map((s) => s.id)), sources: await sourcesTargets(tx, input, listing, read, found.specs), featureSources: await featureSourcesTarget(tx, input, listing, read, env.sources), contents: listing.contents ? await placesHere(tx, input.projectId) : null }
      },
      { userId: input.actor.userId, name: 'specs.repo_sync.import.targets' },
    )
    // the links to the project's images read back (SPC-17), so an exported commit plans as unchanged
    const texts = withKnownImages(listing, read, input.orgId, new Set(targets.images.keys()))
    const planOf = (t: ReadonlyMap<string, string | null>) => buildPlan(listing, t, { ...targets, ...(env.contractsOpen === undefined ? {} : { contractsOpen: env.contractsOpen }) })
    plan = planOf(texts)
    const assets = await planAssets(host, ref, listing, texts, plan, targets.counts, targets.held)
    // a link to a file that an image here holds already (an earlier import added it) is no change of the document
    if (assets.kept.size > 0) plan = planOf(withKeptImages(listing, texts, input.orgId, assets.kept))
    plan = [...plan, ...assets.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    if (Buffer.byteLength(JSON.stringify(plan), 'utf8') > PLAN_MAX_BYTES) throw tooLarge('plan_bytes', PLAN_MAX_BYTES, 'The import has too many conflicts to show at once: choose folders.')
  } catch (err) {
    throw refusalOf(err, 'import', asked)
  }
  const importId = Bun.randomUUIDv7()
  const row = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      await insertImport(tx, { id: importId, projectId: input.projectId, repositoryId: repo.id, ref: refName, commitSha, plan, createdBy: input.actor.userId, at: now })
      const count = (s: SpecImportFile['status']) => plan.filter((f) => f.status === s).length
      await recordSpecsEvent(tx, env.specs, {
        projectId: input.projectId,
        verb: 'specs.repo.import_previewed',
        objectType: 'spec_import',
        objectId: importId,
        source: input.actor.source,
        actorUserId: input.actor.userId,
        ...(input.actor.meta ? { meta: input.actor.meta } : {}),
        data: { repository_id: repo.id, files: plan.length, conflicts: count('conflict'), refused: count('refused') },
      })
      return getImport(tx, importId)
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.import.insert' },
  )
  env.imports?.inc({ result: 'previewed' })
  const regions = plan.reduce((sum, f) => sum + conflictCount(f.chunks), 0)
  if (regions > 0) env.conflicts?.inc({}, regions)
  return importJson(row as ImportRow, repo.fullName)
}

// ── apply ───────────────────────────────────────────────────────────────────

export interface ApplyImport {
  orgId: string
  importId: string
  actor: SpecsChangeActor
  resolutions?: Record<string, SpecImportResolution>
}

class Stale extends Error {
  constructor() {
    super('stale')
  }
}

interface DocumentNow {
  id: string
  projectId: string
  kind: SpecDocumentKind
  /** A project document's name (a skill's front matter names it); null for a spec's. */
  name: string | null
  revision: number
  lock: string
  markdown: string
}

async function documentNow(tx: OrgTx, documentId: string, lock: boolean): Promise<DocumentNow | null> {
  const rows = await tx.named(lock ? 'specs.repo_sync.import.document_lock' : 'specs.repo_sync.import.document')<DocumentNow>`
    select d.id, d.project_id as "projectId", d.kind, d.name, d.revision::int as revision, d.lock, d.markdown
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
    ${lock ? tx.fragment`for no key update of d` : tx.fragment``}`
  return rows[0] ?? null
}

const versionCtx = (env: ImportEnv) => ({ ...env.specs, maxDocumentBytes: env.maxDocumentBytes, ...(env.onVersionWritten ? { onVersionWritten: () => env.onVersionWritten!('import') } : {}) })

/** Applies `text` to the live document while it is still at `revision` and not approved. */
async function applyText(orgId: string, importId: string, documentId: string, text: string, actor: SpecsChangeActor, revision: number | null): Promise<void> {
  try {
    await applyServerChange(
      orgId,
      documentId,
      { kind: 'import', actorUserId: actor.userId, ref: importId },
      ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'import'),
      revision === null
        ? {}
        : {
            precondition: async (tx) => {
              const now = await documentNow(tx, documentId, false)
              if (!now) throw new ApiError('not_found')
              if (now.lock === 'approved') throw new ApiError('document_locked', 'The document was approved meanwhile: reopen it, then import again.')
              if (now.revision !== revision) throw new Stale()
            },
          },
    )
  } catch (err) {
    // stored and broadcast; its Markdown copy follows from the instance that is ahead (the version below reads the stored state)
    if (!(err instanceof ServerChangeStoredError)) throw err
  }
}

/** A planned `assets/` file in this apply (SPC-17): stored as a new attachment, left out with a reason, and its row. */
interface AssetState {
  file: SpecImportFile
  stored?: { id: string; objectId: string; name: string; contentType: string; sizeBytes: number; sha256: string; width: number; height: number }
  /** The image of the spec that holds the same bytes already; nothing is stored then. */
  kept?: string
  refused?: SpecImportRefusal
  /** The document its attachment was added to. */
  addedTo?: string
}

interface ApplyContext {
  env: ImportEnv
  row: ImportRow & { orgId: string }
  repo: ConnectedRepository
  actor: SpecsChangeActor
  host: GitHostClient
  ref: RepoRef
  /** The planned `assets/` files still to apply, by path (SPC-17). */
  assets: Map<string, AssetState>
  /** The images of the specs of those files, by their bytes (`imagesOfSpecs`). */
  images: Map<string, Map<string, string>>
  texts: Map<string, string>
  resolutions: Record<string, SpecImportResolution>
  applied: string[]
  after: DocumentMaterialized[]
  createdSpecs: number
  approvals: number
}

const assetPathOf = (c: ApplyContext, slug: string, name: string) => `${c.repo.specsRoot}/${slug}/assets/${name}`

/**
 * Stores the planned `assets/` files of `slug` that `text` links to and that are not stored yet: read by blob, checked
 * again, put with PLT-17's `putFromServer` (quota counted: `quota_exceeded` leaves the file out).
 */
async function storeAssets(c: ApplyContext, slug: string, text: string): Promise<void> {
  const objects = c.env.objects
  if (!objects) return
  for (const name of assetNamesIn(text)) {
    const a = c.assets.get(assetPathOf(c, slug, name))
    if (!a || a.stored || a.kept || a.refused || !a.file.blobSha) continue
    const bytes = await c.host.readBlob(c.ref, a.file.blobSha)
    const check = checkAssetFile(name, bytes)
    if (!check.ok) {
      a.refused = check.reason
      continue
    }
    const same = c.images.get(slug)?.get(sha256OfFile(bytes))
    if (same) {
      a.kept = same
      continue
    }
    const id = Bun.randomUUIDv7()
    const fileName = assetAttachmentName(name)
    try {
      const object = await objects.putFromServer({ orgId: c.row.orgId, class: 'spec_attachment', fileName, contentType: check.contentType, body: bytes, createdBy: c.actor.userId, ownerRef: `spec_attachment:${id}` })
      a.stored = { id, objectId: object.id, name: fileName, contentType: check.contentType, sizeBytes: object.sizeBytes, sha256: object.sha256!, width: check.width, height: check.height }
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'quota_exceeded')) throw err
      a.refused = 'quota_exceeded'
    }
  }
}

/** `text` with its links to the stored `assets/` files of `slug` pointing at their new attachments. */
function withStoredAssets(c: ApplyContext, slug: string, text: string): string {
  const added = new Map<string, string>()
  const prefix = assetPathOf(c, slug, '')
  for (const [path, a] of c.assets) {
    const id = a.stored?.id ?? a.kept
    if (id && path.startsWith(prefix)) added.set(path.slice(prefix.length), id)
  }
  return toAddedAssets(text, c.row.orgId, added)
}

/** The attachments of the stored files of `slug` that `text` (a document's new text) shows, added to `documentId` once. */
async function addAssetAttachments(c: ApplyContext, tx: OrgTx, slug: string, documentId: string, text: string): Promise<void> {
  const prefix = assetPathOf(c, slug, '')
  for (const [path, a] of c.assets) {
    const id = a.stored?.id ?? a.kept
    if (!id || a.addedTo || !path.startsWith(prefix) || !text.includes(`/attachments/${id}`)) continue
    if (a.stored) await addImportedImage(tx, c.env.specs.audit, { ...a.stored, projectId: c.row.projectId, documentId }, c.actor)
    a.addedTo = documentId
    c.applied.push(path)
  }
}

/** The steps of one existing document (see the file comment). */
async function applyDocument(c: ApplyContext, f: SpecImportFile): Promise<void> {
  const { env, row, actor } = c
  // the images a spec's Markdown shows; an API contract's text is left as it is (DSI-1)
  const imagesOf = f.kind === 'contract' ? null : f.spec
  if (imagesOf !== null) await storeAssets(c, imagesOf, c.texts.get(f.path)!)
  const theirs = imagesOf !== null ? withStoredAssets(c, imagesOf, c.texts.get(f.path)!) : c.texts.get(f.path)!
  for (let attempt = 1; ; attempt++) {
    const prepared = await env.db.withOrg(
      row.orgId,
      async (tx) => {
        const doc = await documentNow(tx, f.documentId!, true)
        if (!doc) throw new ApiError('not_found', `The document of ${f.path} was deleted meanwhile.`, { details: { path: f.path } })
        const state = (await syncStates(tx, c.repo.id)).get(doc.id) ?? null
        const p = planFile({ base: state?.baseMarkdown ?? null, mine: mineOf(doc), theirs, kind: doc.kind })
        const maxBytes = documentMaxBytes(doc.kind, env.maxDocumentBytes)
        let text: string | null
        // a resolution is for a file the preview showed as a conflict
        const resolution = f.status === 'conflict' ? c.resolutions[f.path] : undefined
        if (resolution && 'text' in resolution) {
          if (doc.revision !== f.revision) throw new ApiError('stale_revision', `${f.path} changed here since the preview: preview the import again.`, { details: { paths: [f.path], revision: doc.revision } })
          text = resolveConflict(f.path, [], resolution, maxBytes)
        } else if (p.status === 'conflict') {
          if (!resolution) throw unresolved([f.path], `${f.path} changed here since the preview and now conflicts: preview the import again.`, 'changed')
          text = resolveConflict(f.path, p.chunks, resolution, maxBytes)
        } else text = p.status === 'unchanged' ? null : p.text
        // a resolution typed or picked from the preview links the stored images too
        if (text !== null && imagesOf !== null) text = withStoredAssets(c, imagesOf, text)
        if (text !== null && text === doc.markdown) text = null
        if (text !== null && doc.lock === 'approved') throw new ApiError('document_locked', `${f.path} is approved here: reopen its phase, then import again.`, { details: { paths: [f.path] } })
        if (text !== null && Buffer.byteLength(text, 'utf8') > maxBytes) throw new ApiError('limit_reached', `${f.path} would be larger than a document can be.`, { details: { limit: 'document_bytes', max: maxBytes, path: f.path } })
        if (text === null) return { text, revision: doc.revision, state }
        const before = await writeDocumentVersion(tx, doc.id, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
        if (before.materialized) c.after.push(before.materialized)
        return { text, revision: before.revision, state }
      },
      { userId: actor.userId, name: 'specs.repo_sync.import.prepare' },
    )
    if (prepared.text !== null) {
      try {
        await applyText(row.orgId, row.id, f.documentId!, prepared.text, actor, prepared.revision)
      } catch (err) {
        if (!(err instanceof Stale)) throw err
        if (attempt >= APPLY_TRIES) throw new ApiError('stale_revision', `${f.path} kept changing while the import was applied: apply again.`, { details: { paths: [f.path] } })
        continue
      }
    }
    await env.db.withOrg(
      row.orgId,
      async (tx) => {
        if (prepared.text !== null) {
          const after = await writeDocumentVersion(tx, f.documentId!, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
          if (after.materialized) c.after.push(after.materialized)
        }
        await putSyncState(tx, c.repo.id, { documentId: f.documentId!, path: f.path, baseMarkdown: theirs, baseBlobSha: f.blobSha!, baseCommitSha: row.commitSha! })
        if (prepared.text !== null && imagesOf !== null) await addAssetAttachments(c, tx, imagesOf, f.documentId!, prepared.text)
        c.applied.push(f.path)
        await updateImport(tx, row.id, { applied: c.applied })
      },
      { userId: actor.userId, name: 'specs.repo_sync.import.applied' },
    )
    return
  }
}

/** A new API contract of `specId` (DSI-1) with the repository's text, as an `import` version, and its sync state. */
async function addContract(c: ApplyContext, tx: OrgTx, specId: string, f: SpecImportFile): Promise<void> {
  const text = c.texts.get(f.path)!
  const contract = await createContract(tx, c.env.specs, c.actor, specId, { name: f.path.slice(f.path.lastIndexOf('/') + 1), text, from: 'import' })
  const v = await writeDocumentVersion(tx, contract.id, { kind: 'import', createdBy: c.actor.userId }, versionCtx(c.env))
  if (v.materialized) c.after.push(v.materialized)
  await putSyncState(tx, c.repo.id, { documentId: contract.id, path: f.path, baseMarkdown: text, baseBlobSha: f.blobSha!, baseCommitSha: c.row.commitSha! })
}

/** An API contract that a spec of the project does not have yet (DSI-1). */
async function applyNewContract(c: ApplyContext, f: SpecImportFile): Promise<void> {
  await c.env.db.withOrg(
    c.row.orgId,
    async (tx) => {
      const [spec] = await tx.named('specs.repo_sync.import.spec')<{ id: string }>`
        select id from specs where org_id = ${tx.orgId} and project_id = ${c.row.projectId} and slug = ${f.spec} and deleted_at is null`
      if (!spec) throw new ApiError('not_found', `The spec ${f.spec} was deleted meanwhile.`, { details: { path: f.path } })
      await addContract(c, tx, spec.id, f)
      c.applied.push(f.path)
      await updateImport(tx, c.row.id, { applied: c.applied })
    },
    { userId: c.actor.userId, name: 'specs.repo_sync.import.new_contract' },
  )
}

/**
 * The name of a new spec: what its requirements or bug report say after the colon of their title ("# Requirements
 * Document: Late fees"), in any language. The folder is its name when the title says nothing, or something the folder
 * was not named after.
 */
export function nameOfFolder(slug: string, texts: readonly (string | undefined)[], maxChars: number): string {
  for (const text of texts) {
    const title = /^#[ \t]+[^:\n]*:[ \t]*(\S[^\n]*)$/m.exec(text ?? '')?.[1]?.trim()
    if (title && [...title].length <= maxChars && slugifySpecName(title) === slug) return title
  }
  return slug
}

/** A spec the project does not have: made with the repository's text, then its approvals (one transaction). */
async function applyNewSpec(c: ApplyContext, slug: string, files: SpecImportFile[]): Promise<void> {
  const { env, row, actor } = c
  const wf = files.find((f) => f.kind === 'workflow')
  const docs = files.filter((f) => f.kind !== 'workflow' && f.kind !== 'sources' && f.kind !== 'contract')
  const sources = files.find((f) => f.kind === 'sources')
  const contracts = files.filter((f) => f.kind === 'contract')
  const theirs = workflowOf(wf ? c.texts.get(wf.path) : undefined) ?? null
  const type = typeOfFolder(theirs, new Map(docs.map((f) => [`${f.kind}.md`, f])))
  for (const f of docs) await storeAssets(c, slug, c.texts.get(f.path)!)
  const textOf = (f: SpecImportFile) => withStoredAssets(c, slug, c.texts.get(f.path)!)
  await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const markdown = Object.fromEntries(docs.map((f) => [f.kind!, textOf(f)]))
      const created = await createSpec(tx, env.specs, actor, row.projectId, {
        name: nameOfFolder(slug, [markdown.requirements, markdown.bugfix], env.specs.limits.maxTitleChars),
        type,
        ...(theirs ? { flow: theirs.flow, ...(theirs.designLevel ? { designLevel: theirs.designLevel } : {}) } : {}),
        markdown,
      })
      // before the documents' first import version, which lists the sources that count (TRC-1)
      if (sources) {
        const own = docs.flatMap((f): SourcesDocument[] => {
          const doc = created.documents.find((d) => d.kind === f.kind)
          return doc ? [{ id: doc.id, kind: doc.kind, markdown: textOf(f), locked: false }] : []
        })
        await writeSources(c, tx, created.spec.id, own, sources)
      }
      for (const f of docs) {
        const doc = created.documents.find((d) => d.kind === f.kind)
        if (!doc) continue
        const v = await writeDocumentVersion(tx, doc.id, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
        if (v.materialized) c.after.push(v.materialized)
        await putSyncState(tx, c.repo.id, { documentId: doc.id, path: f.path, baseMarkdown: textOf(f), baseBlobSha: f.blobSha!, baseCommitSha: row.commitSha! })
        await addAssetAttachments(c, tx, slug, doc.id, textOf(f))
      }
      // before the approvals: one of the Design phase takes the spec's contracts with it (DSI-1)
      for (const f of contracts) await addContract(c, tx, created.spec.id, f)
      if (theirs) await importApprovedPhases(c, tx, created.spec.id, approvalsToImport(theirs, null))
      c.applied.push(...files.map((f) => f.path))
      await updateImport(tx, row.id, { applied: c.applied })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.new_spec' },
  )
  c.createdSpecs += 1
}

/** The sources of `f` (a spec's `sources.json`) that this spec does not have, into its documents (TRC-1). */
async function writeSources(c: ApplyContext, tx: OrgTx, specId: string, documents: readonly SourcesDocument[], f: SpecImportFile): Promise<void> {
  const file = parseSourcesFile(c.texts.get(f.path))
  if (!file || !c.actor.userId) return
  await importSources(tx, c.env.specs, c.actor, { userId: c.actor.userId }, { specId, projectId: c.row.projectId }, documents, entriesOfKind(file), new Date(c.env.now()))
}

/** The `sources.json` of a spec that is here (TRC-1), after its documents; the features' (RUL-1), after the features. */
async function applySources(c: ApplyContext, f: SpecImportFile): Promise<void> {
  await c.env.db.withOrg(
    c.row.orgId,
    async (tx) => {
      if (f.spec === null) {
        const file = parseFeatureSources(c.texts.get(f.path))
        if (!file || !c.actor.userId) return
        const confirmations = c.env.sources?.confirmations
        const taken = confirmations?.taken({ orgId: c.row.orgId, userId: c.actor.userId }) === true
        for (const { document, name } of await featureDocuments(tx, c.row.projectId, file)) {
          const now = new Date(c.env.now())
          await importSources(tx, c.env.specs, c.actor, { userId: c.actor.userId }, { specId: null, projectId: c.row.projectId }, [document], () => featureEntries(file, name) ?? [], now)
          if (taken) await importConfirmations(tx, c.env.specs, confirmations!.keys, c.actor, { id: document.id, name }, confirmedEntries(file, name), now)
        }
        c.applied.push(f.path)
        await updateImport(tx, c.row.id, { applied: c.applied })
        return
      }
      const spec = (await importTargets(tx, c.row.projectId, [f.spec!])).specs.get(f.spec!)
      if (!spec) throw new ApiError('not_found', `The spec ${f.spec} was deleted meanwhile.`, { details: { path: f.path } })
      await writeSources(c, tx, spec.id, spec.documents.map(sourcesDocument), f)
      c.applied.push(f.path)
      await updateImport(tx, c.row.id, { applied: c.applied })
    },
    { userId: c.actor.userId, name: 'specs.repo_sync.import.sources' },
  )
}

/** DOC-7: `contents.json`, once everything it names is here. */
async function applyContents(c: ApplyContext, f: SpecImportFile): Promise<void> {
  // switched off since the preview: the rest of the import goes on, and applying another one takes the folders
  if (c.env.foldersOpen === false) return
  await c.env.db.withOrg(
    c.row.orgId,
    async (tx) => {
      const file = parseContentsFile(c.texts.get(f.path))
      if (!file) return
      const { specIds } = await placesHere(tx, c.row.projectId)
      const targets = { ...(await importTargets(tx, c.row.projectId, [])), states: await syncStates(tx, c.repo.id), repositoryId: c.repo.id }
      await placeImported(tx, c.env.specs, c.actor, c.row.projectId, foldersToPlace(file, (entry) => ('spec' in entry ? (specIds.get(entry.spec) ?? null) : documentAt(entry.document, targets))))
      c.applied.push(f.path)
      await updateImport(tx, c.row.id, { applied: c.applied })
    },
    { userId: c.actor.userId, name: 'specs.repo_sync.import.contents' },
  )
}

/** The phases the repository approved, in the flow's order, up to the first that this import may not approve here. */
async function importApprovedPhases(c: ApplyContext, tx: OrgTx, specId: string, phases: readonly SpecPhase[]): Promise<void> {
  for (const phase of phases) {
    const approved = await recordImportedApproval(c.env.approvals, tx, specId, phase, c.actor)
    if (!approved) return
    c.after.push(...approved.materialized)
    c.approvals += 1
  }
}

/** A spec's `workflow.json`: the phases the repository approved, as imported approvals. */
async function applyWorkflow(c: ApplyContext, f: SpecImportFile): Promise<void> {
  const { env, row, actor } = c
  const theirs = workflowOf(c.texts.get(f.path))
  await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const [spec] = await tx.named('specs.repo_sync.import.spec')<{ id: string; workflow: unknown }>`
        select id, workflow from specs where org_id = ${tx.orgId} and project_id = ${row.projectId} and slug = ${f.spec} and deleted_at is null`
      if (!spec) throw new ApiError('not_found', `The spec ${f.spec} was deleted meanwhile.`, { details: { path: f.path } })
      const reopened = (await lastReopens(tx, [spec.id])).get(spec.id)
      if (theirs) await importApprovedPhases(c, tx, spec.id, approvalsToImport(theirs, parseWorkflowState(spec.workflow), reopened))
      c.applied.push(f.path)
      await updateImport(tx, row.id, { applied: c.applied })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.workflow' },
  )
}

/** The project's design category of this name, made when it has none; null when the project has no room for one more. */
async function categoryCalled(c: ApplyContext, tx: OrgTx, name: string): Promise<string | null> {
  const there = await categoryIdByName(tx, c.row.projectId, name)
  if (there) return there
  const body = CreateDesignCategoryBody.safeParse({ name })
  if (!body.success) return null
  const made = await createCategory(tx, c.env.specs, c.actor, c.row.projectId, body.data).catch((err: unknown) => {
    if (err instanceof ApiError && err.code === 'limit_reached') return null
    throw err
  })
  return made?.id ?? null
}

/** A name for a design that no design document of the project has or had: `ledger`, `ledger-2` for another file of that name. */
async function freeDesignName(tx: OrgTx, projectId: string, wanted: string): Promise<string> {
  const names = await tx.named('specs.repo_sync.import.design_names')<{ name: string }>`
    select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'system_design' and name is not null`
  const taken = new Set(names.map((r) => r.name))
  for (let n = 1; ; n++) {
    const name = n === 1 ? wanted : `${wanted.slice(0, 63 - String(n).length)}-${n}`
    if (!taken.has(name)) return name
  }
}

/**
 * A steering file the project does not have: SPC-08's document (a system design document of this repository, exported
 * to the file's path, when the plan says so: SPC-09), then the repository's text.
 */
async function applyNewSteering(c: ApplyContext, f: SpecImportFile): Promise<void> {
  const { env, row, actor } = c
  const name = fileNameOf(f.path)
  const text = c.texts.get(f.path)!
  const doc = await env.db.withOrg(
    row.orgId,
    async (tx) => {
      let input: CreateProjectDocInput
      if (f.kind === 'system_design') {
        const front = designFrontMatterOf(text)
        // DOC-3: a category document joins the project's category of the same name (in any case), made when there is none, or it is an overview
        const categoryId = front.scope === 'category' && front.category ? await categoryCalled(c, tx, front.category) : null
        // MAP-4: the design of a feature joins the feature of the name it says, when that one has none; else it is an overview too
        const featureId = front.feature === undefined ? null : await featureWithoutDesign(tx, row.projectId, front.feature)
        const scope = front.scope === 'category' ? (categoryId ? 'category' : 'overview') : front.scope === 'feature' ? (featureId ? 'feature' : 'overview') : (front.scope ?? 'overview')
        const free = await freeDesignName(tx, row.projectId, designNameOf(name))
        input = { kind: 'system_design', name: free, title: featureTitleOf(text, designNameOf(name)), scope, ...(categoryId ? { categoryId } : {}), ...(featureId ? { featureId } : {}), exportPath: f.path, repositoryId: c.repo.id }
      } else {
        input = { kind: newSteeringKind(name), name, title: featureTitleOf(text, starterProjectDoc(name)?.title ?? name) }
      }
      return createProjectDoc(tx, env.specs, actor, row.projectId, input)
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.new_steering' },
  )
  await applyText(row.orgId, row.id, doc.id, c.texts.get(f.path)!, actor, null)
  await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const v = await writeDocumentVersion(tx, doc.id, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
      if (v.materialized) c.after.push(v.materialized)
      await putSyncState(tx, c.repo.id, { documentId: doc.id, path: f.path, baseMarkdown: c.texts.get(f.path)!, baseBlobSha: f.blobSha!, baseCommitSha: row.commitSha! })
      c.applied.push(f.path)
      await updateImport(tx, row.id, { applied: c.applied })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.new_steering_applied' },
  )
}

/** A skill the project does not have (SSK-1): SPC-08's document named after its folder and titled by its heading, then the repository's text. */
async function applyNewSkill(c: ApplyContext, f: SpecImportFile): Promise<void> {
  const { env, row, actor } = c
  const name = f.path.slice(SKILLS_ROOT.length + 1, -(SKILL_FILE.length + 1))
  const text = c.texts.get(f.path)!
  const input: CreateProjectDocInput = { kind: 'skill', name, title: skillTitleOf(text, `${name}.md`) }
  const doc = await env.db.withOrg(row.orgId, (tx) => createProjectDoc(tx, env.specs, actor, row.projectId, input), { userId: actor.userId, name: 'specs.repo_sync.import.new_skill' })
  await applyText(row.orgId, row.id, doc.id, text, actor, null)
  await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const v = await writeDocumentVersion(tx, doc.id, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
      if (v.materialized) c.after.push(v.materialized)
      await putSyncState(tx, c.repo.id, { documentId: doc.id, path: f.path, baseMarkdown: text, baseBlobSha: f.blobSha!, baseCommitSha: row.commitSha! })
      c.applied.push(f.path)
      await updateImport(tx, row.id, { applied: c.applied })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.new_skill_applied' },
  )
}

/** A feature the project does not have (DOC-1.3): SPC-08's feature document named after its file and titled by its heading, then the repository's text. */
async function applyNewFeature(c: ApplyContext, f: SpecImportFile): Promise<void> {
  const { env, row, actor } = c
  const name = f.path.slice(FEATURES_ROOT.length + 1, -'.md'.length)
  const text = c.texts.get(f.path)!
  const input: CreateProjectDocInput = { kind: 'feature', name, title: featureTitleOf(text, name) }
  const doc = await env.db.withOrg(row.orgId, (tx) => createProjectDoc(tx, env.specs, actor, row.projectId, input), { userId: actor.userId, name: 'specs.repo_sync.import.new_feature' })
  await applyText(row.orgId, row.id, doc.id, text, actor, null)
  await env.db.withOrg(
    row.orgId,
    async (tx) => {
      const v = await writeDocumentVersion(tx, doc.id, { kind: 'import', createdBy: actor.userId }, versionCtx(env))
      if (v.materialized) c.after.push(v.materialized)
      await putSyncState(tx, c.repo.id, { documentId: doc.id, path: f.path, baseMarkdown: text, baseBlobSha: f.blobSha!, baseCommitSha: row.commitSha! })
      c.applied.push(f.path)
      await updateImport(tx, row.id, { applied: c.applied })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.new_feature_applied' },
  )
}

/** Marks the import `failed` with the refusal and records `specs.repo.import_failed`. */
async function failImport(c: ApplyContext, err: ApiError): Promise<void> {
  const details: Record<string, unknown> = err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? { ...(err.details as Record<string, unknown>) } : {}
  await c.env.db.withOrg(
    c.row.orgId,
    async (tx) => {
      await updateImport(tx, c.row.id, { status: 'failed', applied: c.applied, error: err.code.slice(0, 100), errorDetails: details })
      await recordSpecsEvent(tx, c.env.specs, {
        projectId: c.row.projectId,
        verb: 'specs.repo.import_failed',
        objectType: 'spec_import',
        objectId: c.row.id,
        source: c.actor.source,
        actorUserId: c.actor.userId,
        ...(c.actor.meta ? { meta: c.actor.meta } : {}),
        data: { repository_id: c.repo.id, error: err.code.slice(0, 100), applied: c.applied.length },
      })
    },
    { userId: c.actor.userId, name: 'specs.repo_sync.import.fail' },
  )
  c.env.imports?.inc({ result: 'failed' })
  c.env.logger.warn('specs.repo.import_failed', { event: 'specs.repo.import_failed', import_id: c.row.id, error: err.code, applied: c.applied.length })
}

/** The files still to apply, in order: each spec's documents, then its `sources.json`, then its `workflow.json`; then the steering files, skills and features, the features' `sources.json`, and last the folders (`contents.json`). */
function applyOrder(plan: readonly SpecImportFile[], applied: ReadonlySet<string>): SpecImportFile[] {
  const todo = plan.filter((f) => f.status !== 'refused' && !applied.has(f.path))
  const rank = (f: SpecImportFile) => (f.spec === null ? (f.kind === 'contents' ? 5 : f.kind === 'sources' ? 4 : 3) : f.kind === 'workflow' ? 2 : f.kind === 'sources' ? 1 : 0)
  return todo.sort((a, b) => (a.spec ?? '￿').localeCompare(b.spec ?? '￿') || rank(a) - rank(b) || (a.path < b.path ? -1 : 1))
}

/** The slugs of `todo` whose new files are API contracts of a spec that the project has, or had when the import was previewed (DSI-1). */
async function specsMade(c: ApplyContext, todo: readonly SpecImportFile[]): Promise<Set<string>> {
  const fresh = todo.filter((f) => f.status === 'new' && f.spec !== null)
  const other = new Set(fresh.filter((f) => f.kind !== 'contract').map((f) => f.spec!))
  const slugs = [...new Set(fresh.map((f) => f.spec!))].filter((slug) => !other.has(slug))
  if (slugs.length === 0) return new Set()
  const previewed = c.row.plan.filter((f) => f.documentId !== null && f.spec !== null && slugs.includes(f.spec)).map((f) => f.spec!)
  return c.env.db.withOrg(
    c.row.orgId,
    async (tx) => {
      const rows = await tx.named('specs.repo_sync.import.specs_made')<{ slug: string }>`
        select slug from specs where org_id = ${tx.orgId} and project_id = ${c.row.projectId} and deleted_at is null
          and slug in (select jsonb_array_elements_text((${{ v: slugs }}::jsonb) -> 'v'))`
      return new Set([...previewed, ...rows.map((r) => r.slug)])
    },
    { userId: c.actor.userId, name: 'specs.repo_sync.import.specs_made' },
  )
}

/**
 * The transaction with the lock of the import hears nothing while up to 5,000 files are read from the host and written in transactions of
 * their own. For so long an instance that is gone keeps nobody from anything but another import or export of this repository.
 */
const APPLY_SILENCE_MS = 30 * 60_000

export async function applyImport(env: ApplyImportEnv, input: ApplyImport): Promise<SpecImport> {
  const loaded = await env.db.withOrg(
    input.orgId,
    async (tx) => {
      const row = await getImport(tx, input.importId)
      if (!row) throw new ApiError('not_found')
      const repo = await connectedRepository(tx, row.projectId, row.repositoryId)
      return { row: { ...row, orgId: input.orgId }, repo }
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.import.read' },
  )
  const { row, repo } = loaded
  env.assertHost?.(input.orgId, repo)
  if (row.status === 'applied') throw new ApiError('conflict', 'This import was applied already.', { details: { reason: 'import_applied' } })
  if (row.status === 'discarded') throw new ApiError('conflict', 'This import was discarded: preview it again.', { details: { reason: 'import_discarded' } })
  const resolutions = input.resolutions ?? {}
  const done = new Set(row.applied)
  const missing = row.plan.filter((f) => f.status === 'conflict' && !done.has(f.path) && !resolutions[f.path]).map((f) => f.path)
  if (missing.length > 0) throw unresolved(missing)
  // API contracts were switched off since the preview (DSI-1)
  if (env.contractsOpen === false && row.plan.some((f) => f.kind === 'contract' && f.status !== 'unchanged' && f.status !== 'refused' && !done.has(f.path))) {
    throw new ApiError('feature_disabled', 'API contracts are switched off for now: preview the import again to leave them out.', { details: { flag: 'specs.contracts' } })
  }
  // a resolution that cannot resolve its conflict as previewed is refused before anything changes
  for (const f of row.plan) if (f.status === 'conflict' && !done.has(f.path)) resolveConflict(f.path, f.chunks, resolutions[f.path]!, f.kind === 'contract' ? MAX_CONTRACT_BYTES : undefined)

  return env.db.withOrg(
    input.orgId,
    async (lockTx) => {
      if (!(await trySyncLock(lockTx, row.projectId, repo.id, 'exclusive'))) throw importRunning()
      const running = await runningExport(lockTx, row.projectId, repo.id)
      if (running) {
        throw new ApiError('export_running', running.name ? `${running.name} is exporting this project to this repository. Wait for it to finish.` : 'An export of this project to this repository is running. Wait for it to finish.', {
          details: { exportId: running.id, startedBy: { userId: running.userId, name: running.name }, startedAt: running.startedAt.toISOString() },
        })
      }
      const host = env.host(input.orgId, repo)
      const ref = repoRefOf(input.orgId, repo)
      const c: ApplyContext = { env, row, repo, actor: input.actor, host, ref, assets: new Map(), images: new Map(), texts: new Map(), resolutions, applied: [...row.applied], after: [], createdSpecs: 0, approvals: 0 }
      try {
        const all = applyOrder(row.plan, done)
        // the images added in the repository go with the documents that link to them (SPC-17)
        for (const f of all) if (f.kind === 'asset') c.assets.set(f.path, { file: f })
        const withFiles = [...new Set([...c.assets.values()].flatMap((a) => (a.file.spec === null ? [] : [a.file.spec])))]
        c.images = await env.db.withOrg(input.orgId, (tx) => imagesOfSpecs(tx, row.projectId, withFiles), { userId: input.actor.userId, name: 'specs.repo_sync.import.images_of_specs' })
        const todo = all.filter((f) => f.kind !== 'asset')
        // the repository's text again, by blob (a blob never changes): the plan keeps no file text
        const needed = todo.filter((f) => f.blobSha)
        for (let i = 0; i < needed.length; i += READ_CONCURRENCY) {
          const batch = needed.slice(i, i + READ_CONCURRENCY)
          const blobs = await Promise.all(batch.map((f) => host.readBlob(ref, f.blobSha!)))
          batch.forEach((f, j) => {
            const text = textOf(blobs[j]!, f.kind === 'contract')
            if (text === null) throw new ApiError('conflict', `${f.path} is not UTF-8 text.`, { details: { reason: 'invalid_text', path: f.path } })
            c.texts.set(f.path, text)
          })
        }
        // the links to the project's images read back, as the preview did
        const specDocs = todo.filter((f) => f.spec !== null && f.kind !== 'workflow' && f.kind !== 'sources' && f.kind !== 'contract' && c.texts.has(f.path))
        const ids = [...new Set(specDocs.flatMap((f) => assetIdsIn(c.texts.get(f.path)!)))]
        if (ids.length > 0) {
          const known = new Set((await env.db.withOrg(input.orgId, (tx) => documentImages(tx, row.projectId, ids), { userId: input.actor.userId, name: 'specs.repo_sync.import.images' })).keys())
          for (const f of specDocs) c.texts.set(f.path, fromAssetLinks(c.texts.get(f.path)!, input.orgId, known))
        }
        // a spec folder is new here when a file of it other than a contract is, or when the project has no such spec
        const made = await specsMade(c, todo)
        const newSpecs = new Map<string, SpecImportFile[]>()
        for (const f of todo) if (f.status === 'new' && f.spec !== null && !made.has(f.spec)) newSpecs.set(f.spec, [...(newSpecs.get(f.spec) ?? []), f])
        // MAP-4: the design of a feature names it, so it comes after the features
        const isDesignOfFeature = (f: SpecImportFile) => f.status === 'new' && f.kind === 'system_design' && designFrontMatterOf(c.texts.get(f.path) ?? '').feature !== undefined
        for (const f of [...todo.filter((f) => !isDesignOfFeature(f)), ...todo.filter(isDesignOfFeature)]) {
          if (f.spec !== null && newSpecs.has(f.spec)) {
            const files = newSpecs.get(f.spec)!
            newSpecs.delete(f.spec)
            await applyNewSpec(c, f.spec, files)
          } else if (f.spec !== null && f.status === 'new') {
            if (made.has(f.spec)) await applyNewContract(c, f)
            continue // otherwise it was applied with its spec
          }
          else if (f.kind === 'workflow') await applyWorkflow(c, f)
          else if (f.kind === 'sources') await applySources(c, f)
          else if (f.kind === 'contents') await applyContents(c, f)
          else if (f.status === 'new') await (f.kind === 'skill' ? applyNewSkill(c, f) : f.kind === 'feature' ? applyNewFeature(c, f) : applyNewSteering(c, f))
          else await applyDocument(c, f)
          for (const m of c.after.splice(0)) await runMaterializedHandlers(m, env.logger)
        }
      } catch (err) {
        for (const m of c.after.splice(0)) await runMaterializedHandlers(m, env.logger)
        const refusal = refusalOf(err, 'import', host)
        await failImport(c, refusal)
        throw refusal
      }
      // an image left out while applying is shown with its reason
      const plan = row.plan.map((f): SpecImportFile => {
        const refused = c.assets.get(f.path)?.refused
        return refused ? { ...f, status: 'refused', reason: refused } : f
      })
      const finished = await env.db.withOrg(
        input.orgId,
        async (tx) => {
          await updateImport(tx, row.id, { status: 'applied', plan: stripPlanText(plan), applied: c.applied, error: null, errorDetails: null })
          await recordSpecsEvent(tx, env.specs, {
            projectId: row.projectId,
            verb: 'specs.repo.imported',
            objectType: 'spec_import',
            objectId: row.id,
            source: input.actor.source,
            actorUserId: input.actor.userId,
            ...(input.actor.meta ? { meta: input.actor.meta } : {}),
            data: { repository_id: repo.id, files: c.applied.length, specs_created: c.createdSpecs, approvals: c.approvals },
          })
          return getImport(tx, row.id)
        },
        { userId: input.actor.userId, name: 'specs.repo_sync.import.finish' },
      )
      env.imports?.inc({ result: 'applied' })
      const byStatus: Record<string, number> = {}
      const appliedPaths = new Set(c.applied)
      for (const f of plan) {
        const status = appliedPaths.has(f.path) ? f.status : f.status === 'refused' ? 'refused' : null
        if (status) byStatus[status] = (byStatus[status] ?? 0) + 1
      }
      for (const [result, count] of Object.entries(byStatus)) env.importFiles?.inc({ result }, count)
      env.logger.info('An import was applied', { event: 'specs.repo.import_applied', import_id: row.id, files: byStatus, specs_created: c.createdSpecs, approvals: c.approvals })
      return importJson(finished as ImportRow, repo.fullName)
    },
    { userId: input.actor.userId, name: 'specs.repo_sync.import.apply', silentMs: APPLY_SILENCE_MS },
  )
}

export type ApplyImportEnv = ImportEnv

/** Drops a preview and its conflict text: 204; an applied import is 409 `conflict` (`import_applied`). */
export async function discardImport(env: ImportEnv, orgId: string, importId: string, actor: SpecsChangeActor): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await getImport(tx, importId, { lock: true })
      if (!row) throw new ApiError('not_found')
      if (row.status === 'applied') throw new ApiError('conflict', 'This import was applied already.', { details: { reason: 'import_applied' } })
      if (row.status === 'discarded') return
      await updateImport(tx, importId, { status: 'discarded', plan: stripPlanText(row.plan) })
    },
    { userId: actor.userId, name: 'specs.repo_sync.import.discard' },
  )
}
