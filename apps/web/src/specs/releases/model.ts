/**
 * What the pages of releases and baselines show (SCP-4), without React: the words of a failed call, a frozen release's
 * documents in groups, the form of the plan and freeze dialog with its body, and a comparison's rows.
 */
import { RELEASE_LIMITS, RELEASE_WARNINGS, type CreateReleaseBody, type Release, type ReleaseCheck, type ReleaseCompare, type ReleaseDocument, type ReleaseDocumentChange, type ReleaseKind, type ReleaseRepositoryInput, type ReleaseRequirementChange, type ReleaseScope, type ReleaseSpec, type ReleaseWarning } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import type { Loaded } from './useFrozenRelease'

// ---- words ----

export const RELEASE_KIND_KEYS: Readonly<Record<ReleaseKind, string>> = {
  release: 'specs.releases.kind.release',
  baseline: 'specs.releases.kind.baseline',
}

export const DOCUMENT_KIND_KEYS: Readonly<Record<ReleaseDocument['kind'], string>> = {
  requirements: 'specs.automations.documentKind.requirements',
  bugfix: 'specs.automations.documentKind.bugfix',
  design: 'specs.automations.documentKind.design',
  tasks: 'specs.automations.documentKind.tasks',
  product: 'specs.automations.documentKind.product',
  steering: 'specs.automations.documentKind.steering',
  system_design: 'specs.automations.documentKind.systemDesign',
  feature: 'specs.automations.documentKind.feature',
  skill: 'specs.productDocs.kind.skill',
  knowledge: 'specs.releases.kind.knowledge',
  contract: 'specs.workItems.context.documentKinds.contract',
}

export const WARNING_KEYS: Readonly<Record<ReleaseWarning, string>> = {
  pendingSuggestions: 'specs.releases.warning.pendingSuggestions',
  openPoints: 'specs.releases.warning.openPoints',
  unapprovedPhases: 'specs.releases.warning.unapprovedPhases',
}

/** The same without a count, for the settings of what stops a freeze. */
export const POLICY_KEYS: Readonly<Record<ReleaseWarning, string>> = {
  pendingSuggestions: 'specs.releases.policy.pendingSuggestions',
  openPoints: 'specs.releases.policy.openPoints',
  unapprovedPhases: 'specs.releases.policy.unapprovedPhases',
}

// ---- failed calls ----

const CODE_KEYS: Readonly<Record<string, string>> = {
  release_name_taken: 'specs.releases.errors.nameTaken',
  release_frozen: 'specs.releases.errors.frozen',
  release_not_frozen: 'specs.releases.errors.notFrozen',
  release_blocked: 'specs.releases.errors.blocked',
  release_signed: 'specs.releases.errors.signed',
  release_scope_invalid: 'specs.releases.errors.scopeInvalid',
  version_conflict: 'specs.releases.errors.versionConflict',
  feature_disabled: 'specs.releases.errors.turnedOff',
}

const LIMIT_KEYS: Readonly<Record<string, string>> = {
  frozen_releases_per_project: 'specs.releases.errors.frozenLimit',
  planned_releases_per_project: 'specs.releases.errors.plannedLimit',
  files_per_export: 'specs.releases.errors.exportFiles',
  archive_bytes: 'specs.releases.errors.exportBytes',
  export_asset_bytes: 'specs.releases.errors.exportBytes',
}

export interface ReleaseProblem extends SpecsProblem {
  /** The list has changed since it was read: another person froze, changed or deleted the release. */
  stale?: boolean
}

/** The refusal once `field` of the form is changed: one about that field was about its old value. */
export const problemAfterChange = (problem: ReleaseProblem | null, field: string): ReleaseProblem | null => (problem?.field === field ? null : problem)

export function releaseProblem(error: unknown): ReleaseProblem {
  const code = codeOf(error)
  const details = (error as { details?: unknown } | null)?.details as Record<string, unknown> | undefined
  if (code === 'release_name_taken') return { key: CODE_KEYS[code]!, field: 'name' }
  // a plan was to be deleted, and somebody has frozen it meanwhile
  if (code === 'version_conflict' && (details?.current as { state?: unknown } | undefined)?.state === 'frozen') return { key: 'specs.releases.errors.frozenMeanwhile', stale: true }
  if (code && Object.hasOwn(CODE_KEYS, code)) return { key: CODE_KEYS[code]!, ...(code === 'version_conflict' || code === 'release_frozen' ? { stale: true } : {}) }
  if (code === 'secret_in_export') return typeof details?.line === 'number' ? { key: 'specs.releases.errors.secretInExportLine', values: { path: String(details.path ?? ''), line: details.line } } : { key: 'specs.releases.errors.secretInExport', values: { path: String(details?.path ?? '') } }
  if (code === 'limit_reached') {
    const limit = String(details?.limit ?? '')
    if (Object.hasOwn(LIMIT_KEYS, limit)) return { key: LIMIT_KEYS[limit]!, values: { max: typeof details?.max === 'number' ? details.max : 0 } }
  }
  return specsProblem(error)
}

/** Retry for an error that another try can answer: none for something that is not there. */
export function retryUnlessGone(error: unknown, retry: () => void): (() => void) | undefined {
  return releaseProblem(error).gone ? undefined : retry
}

// ---- what a frozen release holds ----

export interface DocumentGroup {
  id: string
  /** A spec's title, or null: the group is named by `labelKey`. */
  title: string | null
  labelKey: string | null
  spec: ReleaseSpec | null
  documents: Array<{ document: ReleaseDocument; depth: number }>
}

/** A project has dozens of skills: they come last, so that they do not push its specs down. */
const SKILLS = 'specs.releases.groups.skills'
const PROJECT_GROUPS: ReadonlyArray<{ kinds: ReadonlySet<string>; labelKey: string }> = [
  { kinds: new Set(['feature']), labelKey: 'specs.releases.groups.features' },
  { kinds: new Set(['product', 'steering']), labelKey: 'specs.releases.groups.product' },
  { kinds: new Set(['system_design']), labelKey: 'specs.releases.groups.design' },
  { kinds: new Set(['skill']), labelKey: SKILLS },
]

/** Features under the feature above them, in their order; one whose parent the release does not hold is at the top. */
function featureTree(features: readonly ReleaseDocument[]): DocumentGroup['documents'] {
  const held = new Set(features.map((f) => f.documentId))
  const under = new Map<string | null, ReleaseDocument[]>()
  for (const f of features) {
    const parent = f.parentId !== null && held.has(f.parentId) ? f.parentId : null
    under.set(parent, [...(under.get(parent) ?? []), f])
  }
  const out: DocumentGroup['documents'] = []
  const done = new Set<string>()
  const walk = (parent: string | null, depth: number) => {
    for (const f of under.get(parent) ?? []) {
      if (done.has(f.documentId)) continue
      done.add(f.documentId)
      out.push({ document: f, depth })
      walk(f.documentId, depth + 1)
    }
  }
  walk(null, 0)
  // a cycle cannot be written, but a record that has one is still shown whole
  for (const f of features) if (!done.has(f.documentId)) out.push({ document: f, depth: 0 })
  return out
}

/** The documents as the page lists them: the features' tree, the project's own, each spec with its own, then the skills. */
export function documentGroups(documents: readonly ReleaseDocument[], specs: readonly ReleaseSpec[]): DocumentGroup[] {
  const project = PROJECT_GROUPS.flatMap(({ kinds, labelKey }): DocumentGroup[] => {
    const mine = documents.filter((d) => d.spec === null && kinds.has(d.kind))
    return mine.length > 0 ? [{ id: labelKey, title: null, labelKey, spec: null, documents: kinds.has('feature') ? featureTree(mine) : mine.map((document) => ({ document, depth: 0 })) }] : []
  })
  const byId = new Map(specs.map((s) => [s.id, s]))
  const bySpec = new Map<string, DocumentGroup>()
  for (const d of documents) {
    if (!d.spec) continue
    const group = bySpec.get(d.spec.id) ?? { id: d.spec.id, title: d.spec.title, labelKey: null, spec: byId.get(d.spec.id) ?? null, documents: [] }
    bySpec.set(d.spec.id, group)
    group.documents.push({ document: d, depth: 0 })
  }
  const skills = project.filter((g) => g.id === SKILLS)
  return [...project.filter((g) => g.id !== SKILLS), ...bySpec.values(), ...skills]
}

/** The groups that hold a document whose title, spec or name has the words, each with only those. */
export function filterGroups(groups: readonly DocumentGroup[], filter: string): DocumentGroup[] {
  const words = filter.trim().toLowerCase()
  if (words === '') return [...groups]
  const has = (text: string | null | undefined) => (text ?? '').toLowerCase().includes(words)
  return groups.flatMap((g) => {
    if (has(g.title)) return [g]
    const documents = g.documents.filter(({ document: d }) => has(d.title) || has(d.name))
    return documents.length > 0 ? [{ ...g, documents }] : []
  })
}

// ---- the plan and freeze dialog ----

export interface ReleaseValues {
  name: string
  kind: ReleaseKind
  /** `YYYY-MM-DD`, or empty. */
  date: string
  note: string
  scope: 'project' | 'features' | 'specs'
  featureIds: ReadonlySet<string>
  specIds: ReadonlySet<string>
  /** By the connected repository's id; absent: the release does not name it. */
  repositories: ReadonlyMap<string, { refType: ReleaseRepositoryInput['refType']; ref: string }>
}

export function emptyRelease(): ReleaseValues {
  return { name: '', kind: 'baseline', date: '', note: '', scope: 'project', featureIds: new Set(), specIds: new Set(), repositories: new Map() }
}

export function releaseValues(r: Release): ReleaseValues {
  return {
    name: r.name,
    kind: r.kind,
    date: r.date ?? '',
    note: r.note,
    scope: r.scope.type,
    featureIds: new Set(r.scope.type === 'features' ? r.scope.featureIds : []),
    specIds: new Set(r.scope.type === 'specs' ? r.scope.specIds : []),
    repositories: new Map(r.repositories.flatMap((g) => (g.repositoryId ? [[g.repositoryId, { refType: g.refType, ref: g.ref }] as const] : []))),
  }
}

export function scopeOf(v: Pick<ReleaseValues, 'scope' | 'featureIds' | 'specIds'>): ReleaseScope {
  if (v.scope === 'features') return { type: 'features', featureIds: [...v.featureIds] }
  if (v.scope === 'specs') return { type: 'specs', specIds: [...v.specIds] }
  return { type: 'project' }
}

export interface ReleaseFault {
  field: 'name' | 'note' | 'scope' | 'repositories'
  key: string
  values?: Record<string, string | number>
  /** The repository whose branch, tag or commit is wrong. */
  repositoryId?: string
}

const REF = /^[^\p{Cc}\s~^:?*[\\]+$/u
/** As the API reads a branch, tag or commit (`ReleaseRepositoryInput`). */
export function refFault(refType: ReleaseRepositoryInput['refType'], ref: string): string | null {
  if (ref === '') return 'specs.releases.form.refMissing'
  if (refType === 'commit') return /^[0-9a-f]{7,64}$/.test(ref) ? null : 'specs.releases.form.refCommit'
  return ref.length <= RELEASE_LIMITS.refChars && REF.test(ref) && !ref.startsWith('-') && !ref.includes('..') && !ref.endsWith('/') && !ref.endsWith('.lock') ? null : 'specs.releases.form.refInvalid'
}

/** What the API would refuse, said before anything is sent. */
export function releaseFaults(v: ReleaseValues): ReleaseFault[] {
  const faults: ReleaseFault[] = []
  const name = v.name.trim()
  if (name === '') faults.push({ field: 'name', key: 'specs.releases.form.nameMissing' })
  else if (name.length > RELEASE_LIMITS.nameChars) faults.push({ field: 'name', key: 'specs.releases.form.nameTooLong', values: { max: RELEASE_LIMITS.nameChars } })
  if (v.note.trim().length > RELEASE_LIMITS.noteChars) faults.push({ field: 'note', key: 'specs.releases.form.noteTooLong', values: { max: RELEASE_LIMITS.noteChars } })
  const chosen = v.scope === 'features' ? v.featureIds.size : v.scope === 'specs' ? v.specIds.size : 1
  if (chosen === 0) faults.push({ field: 'scope', key: v.scope === 'features' ? 'specs.releases.form.featuresMissing' : 'specs.releases.form.specsMissing' })
  else if (v.scope !== 'project' && chosen > RELEASE_LIMITS.scopeIds) faults.push({ field: 'scope', key: 'specs.releases.form.scopeTooMany', values: { max: RELEASE_LIMITS.scopeIds } })
  if (v.repositories.size > RELEASE_LIMITS.repositories) faults.push({ field: 'repositories', key: 'specs.releases.form.repositoriesTooMany', values: { max: RELEASE_LIMITS.repositories } })
  for (const [repositoryId, g] of v.repositories) {
    const key = refFault(g.refType, g.ref.trim())
    if (key) faults.push({ field: 'repositories', key, repositoryId })
  }
  return faults
}

/** The fields of the create and change routes. */
export function releaseBody(v: ReleaseValues): Omit<CreateReleaseBody, 'freeze'> {
  return {
    name: v.name.trim(),
    kind: v.kind,
    date: v.date || null,
    note: v.note.trim(),
    scope: scopeOf(v),
    repositories: [...v.repositories].map(([repositoryId, g]) => ({ repositoryId, refType: g.refType, ref: g.ref.trim() })),
  }
}

/** Whether the repository has no branch of this name, by the first branches whose names start with it: unknown while there are more. */
export const branchMissing = (page: { items: ReadonlyArray<{ name: string }>; nextCursor: string | null }, name: string): boolean => page.nextCursor === null && !page.items.some((branch) => branch.name === name)

/** The tags and commits that a check looks up on the Git hosts: those that are written as one, in these repositories. */
export const taggedCode = (v: ReleaseValues, onHosts: ReadonlyArray<{ id: string }>): ReleaseRepositoryInput[] =>
  (releaseBody(v).repositories ?? []).filter((r) => r.refType !== 'branch' && refFault(r.refType, r.ref) === null && onHosts.some((one) => one.id === r.repositoryId))

/** The warnings a freeze has, each with its count and whether it stops the freeze. */
export function warningsOf(check: ReleaseCheck): Array<{ warning: ReleaseWarning; count: number; stops: boolean }> {
  return RELEASE_WARNINGS.filter((w) => check[w] > 0).map((w) => ({ warning: w, count: check[w], stops: check.blockedBy.includes(w) }))
}

// ---- comparing ----

/** The words of what changed about a document, each a key of its own ("Renamed", "New text", "Moved"). */
export function changeKeys(d: ReleaseDocumentChange): string[] {
  if (d.change === 'added') return ['specs.releases.compare.added']
  if (d.change === 'removed') return ['specs.releases.compare.removed']
  return [...(d.renamed ? ['specs.releases.compare.renamed'] : []), ...(d.text ? ['specs.releases.compare.text'] : []), ...(d.moved ? ['specs.releases.compare.moved'] : [])]
}

export const REQUIREMENT_CHANGE_KEYS: Readonly<Record<ReleaseRequirementChange['change'], string>> = {
  added: 'specs.releases.compare.new',
  removed: 'specs.releases.compare.removed',
  changed: 'specs.releases.compare.changed',
  renumbered: 'specs.releases.compare.renumbered',
}

export interface RequirementGroup {
  documentId: string
  /** The spec's title, or the document's when it has none. */
  title: string
  changes: ReleaseRequirementChange[]
}

/** The changed requirements under their document, in the comparison's order. */
export function requirementGroups(compare: Pick<ReleaseCompare, 'documents' | 'requirements'>): RequirementGroup[] {
  const titles = new Map(compare.documents.map((d) => [d.documentId, d.title]))
  const groups = new Map<string, RequirementGroup>()
  for (const r of compare.requirements) {
    const group = groups.get(r.documentId) ?? { documentId: r.documentId, title: r.spec?.title ?? titles.get(r.documentId) ?? '', changes: [] }
    group.changes.push(r)
    groups.set(r.documentId, group)
  }
  return [...groups.values()]
}

/** Nothing differs between the two sides. */
export function sameEverywhere(c: ReleaseCompare): boolean {
  const { documents: d, approvals: a, scope = 0 } = c.counts
  return d.added + d.removed + d.changed + a.gained + a.lost + scope === 0
}

/**
 * The two sides of a comparison, the older one first, so that "before" and "after" are what they were: a release that
 * was frozen earlier than the one the page is about is the state before it. Null while the other one is not known yet.
 */
export function compareSides(release: Pick<Release, 'id' | 'frozenAt'> | null, to: string | null, other: Loaded<Pick<Release, 'id' | 'frozenAt'>[]>): { from: string; to: string | null; reversed: boolean } | null {
  if (!release) return null
  const forward = { from: release.id, to, reversed: false }
  if (to === null) return forward
  if (other.status === 'loading') return null
  const at = other.status === 'ready' ? other.value.find((r) => r.id === to)?.frozenAt : undefined
  return at && release.frozenAt && Date.parse(at) < Date.parse(release.frozenAt) ? { from: to, to: release.id, reversed: true } : forward
}
