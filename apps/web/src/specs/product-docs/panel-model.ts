/**
 * What the Front matter panel shows and writes (SPC-08 step 3), without React: the draft of its four fields, the
 * fields it writes from the draft, whether this person may change them here, and the sentence keys of each problem.
 */
import type { FrontMatterFieldIssue, FrontMatterFields, FrontMatterProblem } from '@nexgile/spec-editor'
import type { SteeringInclusion } from '@nexgile/spec-model/steering/types'
import type { SpecEditorMode } from '../editor/registries'

export interface FrontMatterDraft {
  inclusion: SteeringInclusion
  /** One glob per line. */
  patterns: string
  description: string
  name: string
}

export type FrontMatterDraftField = keyof FrontMatterDraft

export const INCLUSIONS: readonly SteeringInclusion[] = ['always', 'fileMatch', 'manual', 'auto']

export const INCLUSION_KEYS: Record<SteeringInclusion, { label: string; hint: string }> = {
  always: { label: 'specs.productDocs.frontMatter.inclusion.always', hint: 'specs.productDocs.frontMatter.inclusion.alwaysHint' },
  fileMatch: { label: 'specs.productDocs.frontMatter.inclusion.fileMatch', hint: 'specs.productDocs.frontMatter.inclusion.fileMatchHint' },
  manual: { label: 'specs.productDocs.frontMatter.inclusion.manual', hint: 'specs.productDocs.frontMatter.inclusion.manualHint' },
  auto: { label: 'specs.productDocs.frontMatter.inclusion.auto', hint: 'specs.productDocs.frontMatter.inclusion.autoHint' },
}

export const ISSUE_KEYS: Record<FrontMatterFieldIssue, string> = {
  patterns_required: 'specs.productDocs.frontMatter.errors.patternsRequired',
  description_required: 'specs.productDocs.frontMatter.errors.descriptionRequired',
  invalid_name: 'specs.productDocs.frontMatter.errors.invalidName',
}

export const PROBLEM_KEYS: Record<FrontMatterProblem, string> = {
  too_large: 'specs.productDocs.frontMatter.tooComplex',
  too_complex: 'specs.productDocs.frontMatter.tooComplex',
  invalid: 'specs.productDocs.frontMatter.invalid',
}

/** The longest text each field takes (the list summary's limits, well inside the 16 KB the panel edits). */
export const FIELD_MAX_CHARS = { patterns: 8000, description: 4000, name: 80 } as const

export function draftOf(fields: FrontMatterFields): FrontMatterDraft {
  return {
    inclusion: fields.inclusion,
    patterns: (fields.fileMatchPattern ?? []).join('\n'),
    description: fields.description ?? '',
    name: fields.name ?? '',
  }
}

/** The fields a draft writes: patterns one per line, trimmed, empty lines left out. */
export function fieldsOfDraft(draft: FrontMatterDraft): FrontMatterFields {
  const patterns = draft.patterns
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  return {
    inclusion: draft.inclusion,
    ...(patterns.length > 0 ? { fileMatchPattern: patterns } : {}),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    ...(draft.name.trim() ? { name: draft.name.trim() } : {}),
  }
}

/** The document's fields in the draft, except those the person is typing in (`busy`). */
export function mergeDraft(current: FrontMatterDraft, fields: FrontMatterFields, busy: ReadonlySet<FrontMatterDraftField>): FrontMatterDraft {
  const fresh = draftOf(fields)
  const next = { ...current }
  for (const key of Object.keys(fresh) as FrontMatterDraftField[]) if (!busy.has(key)) (next as Record<FrontMatterDraftField, string>)[key] = fresh[key]
  return next
}

/**
 * Whether this person changes the fields here: `edit` in Editing; `suggesting` (front matter cannot be suggested:
 * SPC-04 marks text, and front matter takes no marks); `switchToEditing` for someone who may edit; else `readOnly`.
 */
export type PanelAccess = 'edit' | 'suggesting' | 'switchToEditing' | 'readOnly'

export function panelAccess(mode: SpecEditorMode, allowed: readonly string[], locked: boolean): PanelAccess {
  if (locked || !allowed.includes('document.edit')) return mode === 'suggesting' ? 'suggesting' : 'readOnly'
  if (mode === 'editing') return 'edit'
  return mode === 'suggesting' ? 'suggesting' : 'switchToEditing'
}

export const ACCESS_KEYS: Record<Exclude<PanelAccess, 'edit'>, string> = {
  suggesting: 'specs.productDocs.frontMatter.readOnlySuggesting',
  switchToEditing: 'specs.productDocs.frontMatter.switchToEditing',
  readOnly: 'specs.productDocs.frontMatter.readOnly',
}
