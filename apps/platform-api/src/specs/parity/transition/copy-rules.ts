/**
 * RPL-3: the requirements of a spec made from a transition step: one for each kind of record that is copied while the
 * step holds, in the direction, with the delay and with the rule for conflicts that people wrote. Built from the
 * editor's own nodes, so a name with Markdown's signs stays a name. What nobody wrote yet is said, and never made up.
 */
import type { JSONContent } from '@tiptap/core'
import { N, serializeSpecDoc } from '@nexgile/spec-editor'
import type { TransitionRecordRule } from '@nexgile/spec-model/transition'

export interface CopiedRecord {
  name: string
  rule: TransitionRecordRule
}

const text = (value: string, bold = false): JSONContent => ({ type: N.text, text: value, ...(bold ? { marks: [{ type: N.bold }] } : {}) })
const heading = (level: number, words: string): JSONContent => ({ type: N.heading, attrs: { level }, content: [text(words)] })
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: N.paragraph, content })
const oneLine = (s: string) => s.replace(/\s+/gu, ' ').trim()
const SIDES = { old: 'the old system', new: 'the new system' } as const

/** The records that are copied between the systems, in one direction or both. */
export const isCopied = (rule: TransitionRecordRule): boolean => rule.share === 'copies' || rule.share === 'copies_back' || rule.share === 'both_ways'

/** The criteria of one kind of record. */
export function copyCriteria({ name, rule }: CopiedRecord): string[] {
  const kind = `a record of the kind “${oneLine(name)}”`
  const late = rule.delay ? `How late a copy may be: ${oneLine(rule.delay)}.` : 'How late a copy may be is not decided yet.'
  const [owner, other] = rule.owner === 'new' ? (['new', 'old'] as const) : (['old', 'new'] as const)
  const copy = (from: 'old' | 'new', to: 'old' | 'new') => `WHEN ${kind} is created, changed or deleted in ${SIDES[from]} THEN THE system SHALL make the same change in ${SIDES[to]}. ${late}`
  const out: string[] = []
  if (rule.share !== 'copies_back') out.push(copy(owner, other))
  if (rule.share !== 'copies') {
    out.push(copy(other, owner))
    const conflict = rule.conflict ? `apply this rule: ${oneLine(rule.conflict)}` : 'apply the rule for conflicts, which is not decided yet.'
    out.push(`IF both systems changed the same ${kind.replace(/^a /, '')} since the last copy THEN THE system SHALL ${conflict}${/[.!?。]$/u.test(conflict) ? '' : '.'}`)
  }
  return out
}

/** The requirements document of the spec. `title` is the spec's name. */
export function copyRulesMarkdown(title: string, step: { name: string; plannedOn: string | null; number: number }, plan: string, records: readonly CopiedRecord[]): string {
  const planned = step.plannedOn ? `, planned for ${step.plannedOn}` : ''
  const doc: JSONContent = {
    type: 'doc',
    content: [
      heading(1, `Requirements Document: ${oneLine(title)}`),
      heading(2, 'Introduction'),
      paragraph(text(`How the records stay the same in both systems while step ${step.number} of the parity plan “${oneLine(plan)}” holds: “${oneLine(step.name)}”${planned}. Made from what the step says about each kind of record.`)),
      heading(2, 'Requirements'),
      ...records.flatMap((record, n): JSONContent[] => [
        heading(3, `Requirement ${n + 1}: ${oneLine(record.name)}`),
        paragraph(text('User Story:', true), text(` As a person who works with both systems, I want each “${oneLine(record.name)}” to be the same in both, so that it does not matter which system I open`)),
        heading(4, 'Acceptance Criteria'),
        { type: N.orderedList, attrs: { start: 1 }, content: copyCriteria(record).map((c) => ({ type: N.listItem, content: [paragraph(text(c))] })) },
      ]),
    ],
  }
  return serializeSpecDoc(doc, { eol: '\n', finalNewline: true })
}
