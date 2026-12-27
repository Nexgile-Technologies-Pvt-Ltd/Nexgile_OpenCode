/**
 * SGN-6: requirements that several projects use, as data: the words of how the places stand, of a refusal, and of why a
 * requirement cannot be shared; what the open document says of its requirements; and what a person can answer at a place.
 */
import type { Editor } from '@tiptap/core'
import type { RequirementSourceShared, SharedCounts, SharedRequirement, SharedUseState, SharingProblemName } from '@nexgile/platform-client'
import { serializeSpecDoc } from '@nexgile/spec-editor'
import { requirementTextsOf, type RequirementText } from '@nexgile/spec-model/shared-requirements'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { formatNumber } from '../../format'
import { createSha256 } from '../../host/files/sha256'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import type { SpecDocumentContext } from '../editor/registries'
import { placesIn } from '../sources/useRequirementSources'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

export const STATE_KEYS: Record<SharedUseState, string> = {
  same: 'specs.shared.state.same',
  changed: 'specs.shared.state.changed',
  different: 'specs.shared.state.different',
  withdrawn: 'specs.shared.state.withdrawn',
  kept: 'specs.shared.state.kept',
}

/** `8 taken over, 3 open, 1 different on purpose`; of a withdrawn one how many keep it; or that no project uses it. */
export function countWords(counts: SharedCounts, isWithdrawn: boolean): Words {
  if (counts.places === 0) return { key: 'specs.shared.counts.none' }
  const [open, kept] = [formatNumber(counts.open), formatNumber(counts.kept)]
  return isWithdrawn ? { key: 'specs.shared.counts.withdrawn', values: { open, kept } } : { key: 'specs.shared.counts.all', values: { takenOver: formatNumber(counts.takenOver), open, different: formatNumber(counts.different) } }
}

export const PROBLEM_KEYS: Record<SharingProblemName, string> = {
  not_found: 'specs.shared.problem.notFound',
  repeated: 'specs.shared.problem.repeated',
  too_long: 'specs.shared.problem.tooLong',
  not_only_text: 'specs.shared.problem.notOnlyText',
  not_requirements: 'specs.shared.problem.notRequirements',
}

const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  changed_again: 'specs.shared.errors.changedAgain',
  said_already: 'specs.shared.errors.saidAlready',
  settled_already: 'specs.shared.errors.settledAlready',
  no_change: 'specs.shared.errors.noChange',
  withdrawn: 'specs.shared.errors.withdrawn',
  document_changed: 'specs.shared.errors.documentChanged',
  suggestion_in_the_way: 'specs.shared.errors.suggestionInTheWay',
}
const LIMIT_KEYS: Readonly<Record<string, string>> = {
  shared_requirements: 'specs.shared.errors.limit',
  shared_requirement_versions: 'specs.shared.errors.versionsLimit',
  shared_requirement_places: 'specs.shared.errors.placesLimit',
}

export type SharedProblem = SpecsProblem & {
  /** What the page shows is no longer what is there: it reads again. */
  stale?: boolean
}

export function sharedProblem(error: unknown): SharedProblem {
  const code = codeOf(error)
  if (code === 'requirement_not_shareable') {
    const problem = detailString(error, 'problem')
    return { key: problem && Object.hasOwn(PROBLEM_KEYS, problem) ? PROBLEM_KEYS[problem as SharingProblemName] : 'specs.shared.errors.notShareable' }
  }
  const reason = code === 'conflict' ? reasonOf(error) : undefined
  if (reason && Object.hasOwn(CONFLICT_KEYS, reason)) return { key: CONFLICT_KEYS[reason]!, stale: reason !== 'suggestion_in_the_way' }
  const limit = code === 'limit_reached' ? detailString(error, 'limit') : undefined
  if (limit && Object.hasOwn(LIMIT_KEYS, limit)) return { key: LIMIT_KEYS[limit]!, values: { max: formatNumber(detailNumber(error, 'max') ?? 0) } }
  if (code === 'feature_disabled') return { key: 'specs.shared.off' }
  return specsProblem(error)
}

/** Of an answer: a place that is not found has other words by now, which are a source of their own, or it went with its text. */
export function answerProblem(error: unknown): SharedProblem {
  const problem = sharedProblem(error)
  return problem.gone ? { key: 'specs.shared.errors.answered', stale: true } : problem
}

// ---- what a place can answer ----

export type SharedAction = 'show' | 'suggest' | 'confirm' | 'different' | 'remove'

/** What this person can do at a place that has something to decide, in the order of the buttons. */
export function sharedActions(shared: Pick<RequirementSourceShared, 'state' | 'suggestionId' | 'now'>, may: { suggest: boolean; confirm: boolean }): SharedAction[] {
  const { state, suggestionId, now } = shared
  if (state === 'withdrawn') return [...(may.confirm ? (['confirm'] as const) : []), ...(suggestionId ? (['show'] as const) : may.suggest ? (['remove'] as const) : [])]
  const words: SharedAction[] = suggestionId ? ['show'] : may.suggest && now ? ['suggest'] : []
  if (state === 'changed') return [...words, ...(may.confirm ? (['confirm', 'different'] as const) : [])]
  // somebody changes their mind
  return state === 'different' ? words : []
}

// ---- the open document ----

/** The requirements of the open document, and which one the caret is in. */
export function requirementsIn(editor: Pick<Editor, 'state'>): { items: RequirementText[]; at: string | null; problem(id: string): SharingProblemName | null } {
  const markdown = serializeSpecDoc(editor.state.doc)
  const texts = requirementTextsOf(markdown)
  const items = sourceAnchorsOf(markdown, 'requirements').flatMap((a) => {
    const text = a.kind === 'requirement' ? texts.text(a.id) : null
    return text ? [{ ...text, id: a.id }] : []
  })
  // the last requirement before the caret, unless a heading that is no part of it, as "Acceptance Criteria" is, comes in between
  const before = placesIn(editor, 'requirements').flatMap((p) => (p.anchor.kind !== 'criterion' && p.from <= editor.state.selection.from ? [p.anchor] : []))
  const under = before.findLast((a) => a.kind === 'requirement')
  const at = under && before.at(-1)!.line <= under.endLine ? under.id : null
  return { items, at, problem: texts.problem }
}

/** The shared requirement that a place of a document is; also a withdrawn one. */
export const sharedAt = (items: readonly SharedRequirement[], documentId: string, anchor: string): SharedRequirement | null =>
  items.find((s) => s.documentId === documentId && s.anchor === anchor && s.draft.state !== 'gone') ?? null

/**
 * Whether what the platform compared with the last version (`draft`) is older than the text on the screen: a document reaches the
 * table that lists are made of some seconds after somebody typed. `draft.digest` is the SHA-256 of the text it compared.
 */
export function isDraftBehind(there: Pick<SharedRequirement, 'draft' | 'withdrawn'>, text: Pick<RequirementText, 'markdown'>): boolean {
  if (there.withdrawn || !there.draft.digest) return false
  return there.draft.digest !== createSha256().update(new TextEncoder().encode(text.markdown)).hex()
}

type Ctx = Pick<SpecDocumentContext, 'orgId' | 'kind' | 'mode' | 'editor' | 'allowed' | 'shared' | 'part'>
const onRequirements = (ctx: Ctx, isOn: (orgId: string) => boolean) => ctx.kind === 'requirements' && !ctx.shared && !ctx.part && ctx.editor !== null && isOn(ctx.orgId)
/** Whether this person can put a shared requirement into the document: as a suggestion where they cannot edit it, or it is approved. */
export const mayInsertShared = (ctx: Ctx, isOn: (orgId: string) => boolean): boolean => onRequirements(ctx, isOn) && ctx.mode !== 'viewing' && ctx.allowed.includes('document.suggest')
/** Whether this person can share a requirement of the document: who manages the project. */
export const maySharePlace = (ctx: Ctx, isOn: (orgId: string) => boolean): boolean => onRequirements(ctx, isOn) && ctx.allowed.includes('project.manage')
