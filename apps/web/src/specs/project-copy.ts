/**
 * SPJ-1's **Copy project** dialog, without React: the parts a person may tick (`PROJECT_COPY_PARTS`, every one ticked
 * at first) with their words, the values the dialog starts with (the project's name with "(copy)", its key with a
 * number, its description and visibility), what is checked before sending (the New project checks, and at
 * least one part), the `POST …/spec-projects/:projectId/copy` body, and the sentence of a copy that stopped.
 */
import { COPY_INTERRUPTED, PROJECT_COPY_PARTS, SPEC_PROJECT_KEY_PATTERN, type CopySpecProjectRequest, type ProjectCopy, type ProjectCopyPart, type SpecProject } from '@nexgile/platform-client'
import { KEY_MAX, type KeyField } from './key-suggest'
import { checkProject, PROJECT_NAME_MAX, type ProjectFault, type ProjectValues, type Visibility } from './project-form'
import { codeOf } from '../shell/errors'
import { SPECS_CODE_KEYS, specsProblem, type SpecsProblem } from './specs-errors'

export { PROJECT_COPY_PARTS, type ProjectCopyPart }

/** Each part's label and hint. */
export const COPY_PART_KEYS: Readonly<Record<ProjectCopyPart, { label: string; hint: string }>> = {
  product: { label: 'specs.project.copy.parts.product', hint: 'specs.project.copy.parts.productHint' },
  steering: { label: 'specs.project.copy.parts.steering', hint: 'specs.project.copy.parts.steeringHint' },
  design: { label: 'specs.project.copy.parts.design', hint: 'specs.project.copy.parts.designHint' },
  folders: { label: 'specs.project.copy.parts.folders', hint: 'specs.project.copy.parts.foldersHint' },
  features: { label: 'specs.project.copy.parts.features', hint: 'specs.project.copy.parts.featuresHint' },
  skills: { label: 'specs.project.copy.parts.skills', hint: 'specs.project.copy.parts.skillsHint' },
  templates: { label: 'specs.project.copy.parts.templates', hint: 'specs.project.copy.parts.templatesHint' },
  terms: { label: 'specs.project.copy.parts.terms', hint: 'specs.project.copy.parts.termsHint' },
  labels: { label: 'specs.project.copy.parts.labels', hint: 'specs.project.copy.parts.labelsHint' },
  phases: { label: 'specs.project.copy.parts.phases', hint: 'specs.project.copy.parts.phasesHint' },
  settings: { label: 'specs.project.copy.parts.settings', hint: 'specs.project.copy.parts.settingsHint' },
  automations: { label: 'specs.project.copy.parts.automations', hint: 'specs.project.copy.parts.automationsHint' },
}

export interface CopyValues extends ProjectValues {
  parts: readonly ProjectCopyPart[]
}

export interface CopyFault extends Omit<ProjectFault, 'field'> {
  field: ProjectFault['field'] | 'parts'
}

/**
 * The new project's name: `named(name)` is "<name> (copy)" in the person's language. A name that would then be longer
 * than 120 characters (counted as the server counts them, in UTF-16 units) is cut so the whole fits, never inside a
 * surrogate pair (an emoji stays whole or goes).
 */
export function copyName(name: string, named: (name: string) => string): string {
  const full = named(name)
  if (full.length <= PROJECT_NAME_MAX) return full
  let cut = name.slice(0, Math.max(0, name.length - (full.length - PROJECT_NAME_MAX)))
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1)
  return named(cut.trimEnd())
}

/**
 * The key first suggested for the copy: the project's own with a number, `NEX` → `NEX2`, `NEX2` → `NEX3`, `ABCDEF` →
 * `ABCDE2` (a key has at most 6 characters). The check under the field says when that one is taken too.
 */
export function copyKey(key: string): string {
  const match = /^(.*?)(\d+)$/.exec(key)
  const stem = match ? match[1]! : key
  const next = match ? String(Number(match[2]) + 1) : '2'
  const candidate = `${stem.slice(0, Math.max(1, KEY_MAX - next.length))}${next}`
  return SPEC_PROJECT_KEY_PATTERN.test(candidate) ? candidate : ''
}

/**
 * What the dialog starts with: every part ticked, the key `copyKey` (it follows the name as on New project once the
 * person changes the name), and a personal space's copy private (it has nobody to show it to).
 */
export function copyDefaults(
  project: Pick<SpecProject, 'name' | 'key' | 'description' | 'visibility'>,
  named: (name: string) => string,
  personal: boolean,
): { values: CopyValues; keyField: KeyField } {
  const name = copyName(project.name, named)
  const keyField: KeyField = { value: copyKey(project.key), edited: false }
  const visibility: Visibility = personal ? 'private' : project.visibility
  return { values: { name, key: keyField.value, description: project.description ?? '', visibility, parts: [...PROJECT_COPY_PARTS] }, keyField }
}

/** `parts` with `part` ticked or not, always in the order of `PROJECT_COPY_PARTS`. */
export function toggledParts(parts: readonly ProjectCopyPart[], part: ProjectCopyPart, on: boolean): ProjectCopyPart[] {
  const chosen = new Set(parts)
  if (on) chosen.add(part)
  else chosen.delete(part)
  return PROJECT_COPY_PARTS.filter(p => chosen.has(p))
}

/** New project's checks, then the parts: at least one. */
export function checkCopy(values: CopyValues): CopyFault[] {
  const faults: CopyFault[] = checkProject(values)
  if (values.parts.length === 0) faults.push({ field: 'parts', key: 'specs.project.copy.partsRequired' })
  return faults
}

/** The `POST …/spec-projects/:projectId/copy` body. `features` (BIG-1): of the features only these, with everything below them. */
export function copyBody(values: CopyValues, features?: readonly string[]): CopySpecProjectRequest {
  const description = values.description.trim()
  return {
    name: values.name.trim(),
    key: values.key,
    description: description || null,
    visibility: values.visibility,
    parts: PROJECT_COPY_PARTS.filter(p => values.parts.includes(p)),
    ...(features ? { features: [...features] } : {}),
  }
}

/** How many of a part the copy has. */
export const copiedOf = (copy: Pick<ProjectCopy, 'counts'>, part: ProjectCopyPart): number => copy.counts.find(c => c.part === part)?.copied ?? 0

export interface CopyOutcome {
  /**
   * `done`: everything chosen was copied; `failed`: the copy stopped at `part` (the parts before it are there). `running` (#2408): the
   * connection broke while it was copied, and nobody knows yet whether it goes on.
   */
  status: 'done' | 'running' | 'failed'
  part: ProjectCopyPart | null
  /** The sentence of the error code that stopped it (SPC-01's codes; anything else: the generic one). */
  reasonKey: string | null
  /** Automations left out (they name something of the old project, or the person may not set them). */
  skipped: number
  /** #2408: what the new project had already under the same name, and which stays as it was there. */
  stayed: number
}

const NO_ROOM = 'specs.project.copy.noRoom'

/** The sentence of the code with which a copy stopped. */
export function stoppedBecause(code: string | null): string {
  if (code === 'quota_exceeded') return NO_ROOM
  // the server was stopped in the middle, or lost its database
  if (code === COPY_INTERRUPTED) return 'specs.project.copy.interrupted'
  return code !== null && Object.hasOwn(SPECS_CODE_KEYS, code) ? SPECS_CODE_KEYS[code]! : 'specs.project.errors.unexpected'
}

/** Why the copy was refused before anything was made (#1287: the organisation's storage has no room for the documents' files). */
export const copyProblem = (error: unknown): SpecsProblem => (codeOf(error) === 'quota_exceeded' ? { key: NO_ROOM } : specsProblem(error))

/** What the dialog says once the copy answered. */
export function copyOutcome(copy: Pick<ProjectCopy, 'status' | 'failedPart' | 'error' | 'counts'>): CopyOutcome {
  const skipped = copy.counts.find(c => c.part === 'automations')?.skipped ?? 0
  const stayed = copy.counts.reduce((sum, c) => sum + c.skipped, 0) - skipped
  if (copy.status === 'failed') return { status: 'failed', part: copy.failedPart, reasonKey: stoppedBecause(copy.error), skipped, stayed }
  return { status: copy.status, part: null, reasonKey: null, skipped, stayed }
}
