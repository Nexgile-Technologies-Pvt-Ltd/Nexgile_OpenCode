/** SRC-15: the words for confidentiality labels and their rules, and what a person may choose, without React. */
import { KNOWLEDGE_LABEL_OTHER, KNOWLEDGE_LABEL_RULES, stricterLabelRule, type KnowledgeFileLabels, type KnowledgeLabel, type KnowledgeLabelDefaultRule, type KnowledgeLabelList, type KnowledgeLabelOrigin, type KnowledgeLabelRule } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { knowledgeProblem } from './model'

/** The kill switch: while off, no label is read or given. The rules in place still hold and can be changed. */
export const KNOWLEDGE_LABELS_FLAG = 'specs.knowledge_labels'
/** The labels on the organisation's Knowledge page. */
export const LABELS_ANCHOR = 'settings-knowledge-labels'
/** From this many labels on, the list has a field to find one. */
export const LABEL_SEARCH_FROM = 12

export const RULES: Record<KnowledgeLabelRule, { name: string; choose: string; file: string }> = {
  no_copy: { name: 'specs.knowledge.labels.rule.noCopy', choose: 'specs.knowledge.labels.choose.noCopy', file: 'specs.knowledge.labels.file.noCopy' },
  search_only: { name: 'specs.knowledge.labels.rule.searchOnly', choose: 'specs.knowledge.labels.choose.searchOnly', file: 'specs.knowledge.labels.file.searchOnly' },
  connections: { name: 'specs.knowledge.labels.rule.connections', choose: 'specs.knowledge.labels.choose.connections', file: 'specs.knowledge.labels.file.connections' },
  allow: { name: 'specs.knowledge.labels.rule.allow', choose: 'specs.knowledge.labels.choose.allow', file: 'specs.knowledge.labels.file.allow' },
}

export const ORIGINS: Record<KnowledgeLabelOrigin, string> = {
  own: 'specs.knowledge.labels.origin.own',
  microsoft: 'specs.knowledge.labels.origin.microsoft',
  confluence: 'specs.knowledge.labels.origin.confluence',
}

/** A label that stands for all that the sources sent after the most that are kept has no name of its own. */
export const labelName = (name: string, t: (key: string) => string): string => (name === KNOWLEDGE_LABEL_OTHER ? t('specs.knowledge.labels.others') : name)

/** Those nobody decided on first, then the others in the organisation's order. */
export const inOrder = (labels: readonly KnowledgeLabel[]): KnowledgeLabel[] => [...labels.filter((l) => l.rule === null), ...labels.filter((l) => l.rule !== null)]

export const undecidedOf = (labels: readonly KnowledgeLabel[]): number => labels.filter((l) => l.rule === null).length

/**
 * The place to ask for so that a label changes places with the one above (-1) or below (1) it, among those with a rule; null at
 * the end. The API counts places among all labels.
 */
export function placeAfterMove(labels: readonly KnowledgeLabel[], labelId: string, step: -1 | 1): number | null {
  const decided = labels.filter((l) => l.rule !== null)
  const other = decided[decided.findIndex((l) => l.id === labelId) + step]
  return other ? labels.indexOf(other) : null
}

/** The label a person gave the file; null without one. */
export const givenLabel = (labels: KnowledgeFileLabels | undefined): string | null => labels?.labels.find((l) => l.from === 'person')?.id ?? null

const ruleOf = (list: KnowledgeLabelList, labelId: string): KnowledgeLabelRule => list.labels.find((l) => l.id === labelId)?.rule ?? list.defaultRule

/**
 * Whether the person may give a file this label in place of the one a person gave it. A less strict one, or none, only an
 * Owner or Admin gives; two labels for some AI connections name other ones each, so neither is the stricter.
 */
export function mayGive(list: KnowledgeLabelList, given: string | null, labelId: string | null): boolean {
  if (list.mayDecide || given === null || given === labelId) return true
  if (labelId === null) return false
  const [is, was] = [ruleOf(list, labelId), ruleOf(list, given)]
  return stricterLabelRule(is, was) || (is === was && is !== 'connections')
}

/** What the form of a label sends. */
export interface LabelDraft {
  rule: KnowledgeLabelRule | null
  connections: string[]
}

export const isWhole = ({ rule, connections }: LabelDraft): boolean => rule !== 'connections' || connections.length > 0

/** Whether the form says of the files what the label says already. */
export const isSameRule = (draft: LabelDraft, was: LabelDraft): boolean =>
  draft.rule === was.rule && (draft.rule !== 'connections' || (draft.connections.length === was.connections.length && draft.connections.every((id) => was.connections.includes(id))))

export const ruleBody = <R extends KnowledgeLabelRule | null>(rule: R, connections: string[]): { rule: R; connections?: string[] } => ({ rule, ...(rule === 'connections' ? { connections } : {}) })

export const DEFAULTS: readonly KnowledgeLabelDefaultRule[] = KNOWLEDGE_LABEL_RULES.filter((rule): rule is KnowledgeLabelDefaultRule => rule !== 'connections')

/** How many files lose their text and stored bytes by the change that was refused; null for any other refusal. */
export function takesContents(error: unknown): number | null {
  return codeOf(error) === 'conflict' && detailString(error, 'reason') === 'takes_contents' ? (detailNumber(error, 'files') ?? 0) : null
}

const CONFLICTS: Readonly<Record<string, string>> = {
  label_in_use: 'specs.knowledge.labels.errors.inUse',
  label_of_source: 'specs.knowledge.labels.errors.ofSource',
}

/** The sentence of a failed call on labels. */
export function labelProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  const reason = detailString(error, 'reason')
  if (code === 'name_taken') return { key: 'specs.knowledge.labels.errors.nameTaken' }
  if (code === 'limit_reached') return { key: 'specs.knowledge.labels.errors.limitReached', values: { max: detailNumber(error, 'max') ?? 0 } }
  if (code === 'feature_disabled') return { key: 'specs.knowledge.labels.errors.disabled' }
  if (code === 'forbidden' && reason === 'label_needs_admin') return { key: 'specs.knowledge.labels.errors.needsAdmin' }
  if (code === 'conflict' && reason && Object.hasOwn(CONFLICTS, reason)) return { key: CONFLICTS[reason]! }
  // a label or a connection that went while the form was open
  if (code === 'validation_failed') return { key: 'specs.knowledge.labels.errors.changed' }
  return knowledgeProblem(error)
}
