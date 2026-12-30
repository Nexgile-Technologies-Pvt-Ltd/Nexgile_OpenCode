/**
 * DOC-1 in the web app, the pure parts: a new feature's fields and their checks, the name a title suggests, the words
 * for where a spec that changes a feature stands and what its finish did to the feature (DOC-1.2's `update`), and the
 * words for the errors of the features routes. The pages and panels are `FeaturesPage.tsx`, `ChangesPanel.tsx`,
 * `FeatureDialogs.tsx` and `SpecFeaturesField.tsx`.
 */
import { AGENT_JOB_ERRORS, FEATURE_TREE_MAX_DEPTH, PROJECT_DOC_DEVICE_NAME, PROJECT_DOC_NAME_PATTERN, SPEC_FEATURE_LIMITS, type CreateProjectDocBody, type FeatureChange } from '@nexgile/platform-client'
import { featureFilePath } from '@nexgile/spec-model/features'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { formatNumber } from '../../format'
import { codeOf, detailString } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const FEATURE_TITLE_MAX = 200

export interface NewFeatureValues {
  title: string
  name: string
  /** The person typed the name: it no longer follows the title. */
  nameEdited: boolean
}

export const NEW_FEATURE_DEFAULTS: NewFeatureValues = { title: '', name: '', nameEdited: false }

/** The name a title suggests (`Saved cards` → `saved-cards`); '' when the title has no Latin letter or digit. */
export const featureNameOf = (title: string): string => slugifySpecName(title)

/** The values after the title changed: the name follows it until the person edits the name. */
export function withTitle(values: NewFeatureValues, title: string): NewFeatureValues {
  return { ...values, title, name: values.nameEdited ? values.name : featureNameOf(title) }
}

export type FeatureField = 'title' | 'name'
export interface FeatureFault {
  field: FeatureField
  key: string
  values?: Record<string, number>
}

/** What is wrong with a feature's title and name before they are sent (the server checks the same). */
export function checkFeature(values: Pick<NewFeatureValues, 'title' | 'name'>): FeatureFault[] {
  const faults: FeatureFault[] = []
  const title = values.title.trim()
  if (!title) faults.push({ field: 'title', key: 'specs.productDocs.new.titleRequired' })
  else if (title.length > FEATURE_TITLE_MAX) faults.push({ field: 'title', key: 'specs.productDocs.new.titleTooLong', values: { max: FEATURE_TITLE_MAX } })
  else if (/[\u0000-\u001f\u007f]/.test(title)) faults.push({ field: 'title', key: 'specs.productDocs.new.titleRule' })
  if (!values.name) faults.push({ field: 'name', key: 'specs.productDocs.new.nameRequired' })
  else if (!PROJECT_DOC_NAME_PATTERN.test(values.name)) faults.push({ field: 'name', key: 'specs.productDocs.new.nameRule' })
  else if (PROJECT_DOC_DEVICE_NAME.test(values.name)) faults.push({ field: 'name', key: 'specs.productDocs.new.nameDevice' })
  return faults
}

export function newFeatureBody(values: Pick<NewFeatureValues, 'title' | 'name'>): CreateProjectDocBody {
  return { kind: 'feature', name: values.name, title: values.title.trim() }
}

/** The repository file of a feature, as the pages show it (`.nexgile/features/<name>.md`, DOC-1.3). */
export const featureFile = (name: string): string => featureFilePath(name || 'name')

/** The words for an error of the features routes: a feature's own name and limits, else the Specs words. */
export function featureProblem(error: unknown): SpecsProblem {
  const problem = specsProblem(error)
  const code = codeOf(error)
  if (code === 'name_taken') return { ...problem, key: 'specs.features.errors.nameTaken' }
  if (code === 'name_locked') return { ...problem, key: 'specs.features.errors.nameLocked' }
  if (code === 'limit_reached') {
    const limit = detailString(error, 'limit')
    if (limit === 'features_per_project') return { key: 'specs.features.errors.tooManyFeatures', values: { max: formatNumber(SPEC_FEATURE_LIMITS.perProject) } }
    if (limit === 'features_per_spec') return { key: 'specs.features.errors.tooManyForSpec', values: { max: SPEC_FEATURE_LIMITS.perSpec } }
  }
  return problem
}

/**
 * Why a feature was not updated automatically (DOC-1.2's `update.reason`): the update job's own reasons, then an agent
 * job's error code in the job panel's words (`AGENT_JOB_ERRORS`), else the job failing.
 */
export const UPDATE_REASON_KEYS: Readonly<Record<string, string>> = {
  feature_disabled: 'specs.features.changes.reason.featureDisabled',
  turned_off: 'specs.features.changes.reason.turnedOff',
  no_person: 'specs.features.changes.reason.noPerson',
  spec_reopened: 'specs.features.changes.reason.specReopened',
  spec_deleted: 'specs.features.changes.reason.specDeleted',
  feature_deleted: 'specs.features.changes.reason.featureDeleted',
  cost_limit: 'specs.features.changes.reason.costLimit',
  jobs_limit: 'specs.features.changes.reason.jobsLimit',
  forbidden: 'specs.features.changes.reason.forbidden',
  document_approved: 'specs.features.changes.reason.documentApproved',
  document_too_large: 'specs.features.changes.reason.documentTooLarge',
  target_gone: 'specs.features.changes.reason.targetGone',
  job_running: 'specs.features.changes.reason.jobRunning',
  could_not_start: 'specs.features.changes.reason.couldNotStart',
}

export function updateReasonKey(reason: string | null): string {
  if (reason && Object.hasOwn(UPDATE_REASON_KEYS, reason)) return UPDATE_REASON_KEYS[reason]!
  if (reason && Object.hasOwn(AGENT_JOB_ERRORS, reason)) return AGENT_JOB_ERRORS[reason as keyof typeof AGENT_JOB_ERRORS]
  return AGENT_JOB_ERRORS.turn_failed
}

export type ChangeLine = { key: string; values?: Record<string, string | number> }

/** Where a spec that changes the feature stands: open with its items, or finished on a date. */
export function changeStateLine(change: Pick<FeatureChange, 'state' | 'finishedAt' | 'workItems'>, formatDate: (iso: string) => string): ChangeLine {
  if (change.state === 'finished') return change.finishedAt ? { key: 'specs.features.changes.finishedOn', values: { date: formatDate(change.finishedAt) } } : { key: 'specs.features.changes.finished' }
  const open = change.workItems.total - change.workItems.done - change.workItems.canceled
  if (change.workItems.total === 0) return { key: 'specs.features.changes.openNoItems' }
  return { key: 'specs.features.changes.open', values: { count: open, done: change.workItems.done, total: change.workItems.total } }
}

/** What the spec's latest finish did to the feature (DOC-1.2); null when there is nothing to say (`none`). */
export function updateLine(update: FeatureChange['update']): ChangeLine | null {
  switch (update.state) {
    case 'none':
      return null
    case 'queued':
      return { key: 'specs.features.changes.update.queued' }
    case 'running':
      return { key: 'specs.features.changes.update.running' }
    case 'updated':
      return update.suggestionCount === 0 ? { key: 'specs.features.changes.update.unchanged' } : { key: 'specs.features.changes.update.updated', values: { count: update.suggestionCount ?? 0 } }
    case 'not_updated':
      return { key: 'specs.features.changes.update.notUpdated' }
  }
}

/** Whether a change waits for its update: the panel reads the list again until it ends. */
export const updatePending = (changes: readonly Pick<FeatureChange, 'update'>[]): boolean => changes.some((c) => c.update.state === 'queued' || c.update.state === 'running')

/**
 * DOC-2.2: the words for a move the server refused: the tree's own reasons (409 `tree_invalid`: `cycle`, `too_deep`;
 * `not_sibling` when the features changed meanwhile), a role that may not move (403), a feature or parent deleted
 * meanwhile (404), else the Specs words.
 */
export function moveProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'tree_invalid') {
    const reason = detailString(error, 'reason')
    if (reason === 'cycle') return { key: 'specs.features.tree.refused.cycle' }
    if (reason === 'too_deep') return { key: 'specs.features.tree.refused.tooDeep', values: { max: FEATURE_TREE_MAX_DEPTH } }
    return { key: 'specs.features.tree.refused.changed' }
  }
  if (code === 'forbidden') return { key: 'specs.features.tree.refused.forbidden' }
  if (code === 'not_found') return { key: 'specs.features.tree.refused.gone' }
  return specsProblem(error)
}
