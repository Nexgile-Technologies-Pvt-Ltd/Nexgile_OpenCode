/**
 * The words and rules of publishing an approved spec (SRC-17, docs/specs/publishing.md), without React: what the line on a
 * spec's page says, what may be pressed there, and the sentence of a failed call. The server decides every request.
 */
import type { PublicationState, PublishedSpecs, SpecPublication, SpecPhase } from '@nexgile/platform-client'
import { publishProblem } from '../../settings/pages/publish-model'
import { codeOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** How often the line reads again while the spec is on its way: the job comes by every 15 seconds. */
export const PUBLISHING_POLL_MS = 5_000

/** The document a page shows. */
export const DOCUMENT_KEYS: Readonly<Record<SpecPhase, string>> = {
  requirements: 'specs.docFiles.file.phase.requirements',
  design: 'specs.docFiles.file.phase.design',
  tasks: 'specs.docFiles.file.phase.tasks',
  bugfix: 'specs.docFiles.file.phase.bugfix',
}

/** The sentence of a spec's line, with the place in it. */
export const PUBLICATION_STATE_KEYS: Readonly<Record<PublicationState, string>> = {
  nothing: 'specs.publishing.state.nothing',
  waiting: 'specs.publishing.state.waiting',
  published: 'specs.publishing.state.published',
  edited: 'specs.publishing.state.edited',
  asks: 'specs.publishing.state.asks',
  failed: 'specs.publishing.state.failed',
  off: 'specs.publishing.state.off',
}

/** Which specs of a project are published. */
export const PUBLISHED_SPECS_KEYS: Readonly<Record<PublishedSpecs, { label: string; hint: string }>> = {
  all: { label: 'specs.publishing.settings.specs.all', hint: 'specs.publishing.settings.specs.allHint' },
  chosen: { label: 'specs.publishing.settings.specs.chosen', hint: 'specs.publishing.settings.specs.chosenHint' },
}

const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  page_deleted: 'specs.publishing.problem.pageDeleted',
  place_closed: 'specs.publishing.problem.placeClosed',
  refused: 'specs.publishing.problem.refused',
  too_large: 'specs.publishing.problem.tooLarge',
  no_font: 'specs.publishing.problem.noFont',
  locked: 'specs.publishing.problem.locked',
  unreachable: 'specs.publishing.problem.unreachable',
  too_many_requests: 'specs.publishing.problem.tooManyRequests',
  failed: 'specs.publishing.problem.failed',
}

export interface Words {
  key: string
  values?: Record<string, string>
}

/** What a project's settings say of a spec that somebody should look at. */
export const ATTENTION_KEYS: Readonly<Record<'asks' | 'edited' | 'failed', string>> = {
  asks: 'specs.publishing.settings.asks',
  edited: 'specs.publishing.settings.edited',
  failed: 'specs.publishing.settings.failed',
}

/** Why the last publication failed. What is wrong with the place itself is said in the words of its card. */
export const failureWords = (p: Pick<SpecPublication, 'problem' | 'targetProblem'>): Words =>
  p.problem === 'target_failing' ? publishProblem(p.targetProblem) : { key: PROBLEM_KEYS[p.problem ?? ''] ?? PROBLEM_KEYS.failed! }

/** Nothing of the project's publishing concerns this spec, or this person. */
export const isShown = (p: SpecPublication | null): p is SpecPublication & { target: NonNullable<SpecPublication['target']> } =>
  p !== null && p.target !== null && (p.state !== 'off' || p.documents.length > 0 || p.allowed.includes('publish'))

export interface PublicationActions {
  /** The words of the button that publishes, or null. */
  publish: string | null
  stop: boolean
}

/** What an Admin of the project may press. */
export function actionsOf(p: Pick<SpecPublication, 'state' | 'allowed' | 'enabled'>): PublicationActions {
  if (!p.allowed.includes('publish')) return { publish: null, stop: false }
  const words: Record<PublicationState, string | null> = {
    off: 'specs.publishing.spec.publish',
    nothing: null,
    waiting: null,
    published: 'specs.publishing.spec.publishAgain',
    edited: null,
    asks: 'specs.publishing.spec.publishLimited',
    failed: 'specs.publishing.spec.tryAgain',
  }
  // stopping works while the kill switch is off, too
  return { publish: p.enabled ? words[p.state] : null, stop: p.state !== 'off' }
}

/** The sentence of a failed call of the line, or of the project's setting. */
export function publishingProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'conflict') {
    const reason = reasonOf(error)
    if (reason === 'nothing_approved') return { key: 'specs.publishing.errors.nothingApproved' }
    if (reason === 'sources_changed') return { key: 'specs.publishing.errors.sourcesChanged' }
    if (reason === 'no_target') return { key: 'specs.publishing.errors.noTarget' }
  }
  if (code === 'feature_disabled') return { key: 'specs.publishing.off' }
  if (code === 'validation_failed') return { key: 'specs.publishing.errors.placeGone' }
  return specsProblem(error)
}
