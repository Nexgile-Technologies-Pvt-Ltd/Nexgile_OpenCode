import { describe, expect, test } from 'bun:test'
import { planLibraryMerge } from '../library-merge.ts'

const doc = (description: string, ...paragraphs: string[]) => ['---', 'name: review', `description: ${description}`, 'category: requirements', '---', '', '# Review', '', ...paragraphs.flatMap((p) => [p, '']), ''].join('\n').replace(/\n+$/, '\n')

const BASE = doc('Use it to review requirements.', 'Read every requirement.', 'Check each criterion is testable.', 'Say what is missing.')

describe('SSK-4: Merge with mine, as suggestions', () => {
  test('changes only the library made become suggestions without a conflict, and the project\'s own edits stay', () => {
    const mine = doc('Use it to review requirements.', 'Read every requirement twice.', 'Check each criterion is testable.', 'Say what is missing.')
    const theirs = doc('Use it to review requirements.', 'Read every requirement.', 'Check each criterion is testable.', 'Say what is missing.', 'Name the criterion of each finding.')
    const plan = planLibraryMerge({ base: BASE, mine, theirs })
    expect(plan.conflicts).toEqual([])
    expect(plan.text).toContain('Read every requirement twice.')
    expect(plan.text).toContain('Name the criterion of each finding.')
    expect(plan.suggestions).toHaveLength(1)
    expect(plan.suggestions[0]).toMatchObject({ markdown: 'Name the criterion of each finding.\n', conflict: null })
    // an insertion after the last paragraph: nothing of the copy is replaced
    expect(plan.suggestions[0]!.hunk.baseTo).toBe(plan.suggestions[0]!.hunk.baseFrom)
  })

  test('a passage both changed is a conflict: its suggestion offers the library\'s text and points at the conflict', () => {
    const mine = doc('Use it to review requirements.', 'Read every requirement.', 'Check each criterion can be tested by hand.', 'Say what is missing.')
    const theirs = doc('Use it to review requirements and bugfixes.', 'Read every requirement.', 'Check each criterion is testable and has one result.', 'Say what is missing.')
    const plan = planLibraryMerge({ base: BASE, mine, theirs })
    expect(plan.conflicts).toEqual([{ mine: 'Check each criterion can be tested by hand.\n', theirs: 'Check each criterion is testable and has one result.\n' }])
    expect(plan.suggestions).toHaveLength(2)
    const [frontMatter, passage] = plan.suggestions
    // the library's new description, which the project did not touch: a plain suggestion on the front matter
    expect(frontMatter).toMatchObject({ conflict: null })
    expect(frontMatter!.markdown).toContain('description: Use it to review requirements and bugfixes.')
    expect(passage).toMatchObject({ markdown: 'Check each criterion is testable and has one result.\n', conflict: 0 })
    expect(passage!.hunk.baseTo - passage!.hunk.baseFrom).toBe(1)
  })

  test('the library deleted a passage the project changed: the deletion is offered as a conflict', () => {
    const mine = doc('Use it to review requirements.', 'Read every requirement.', 'Check each criterion is testable, always.', 'Say what is missing.')
    const theirs = doc('Use it to review requirements.', 'Read every requirement.', 'Say what is missing.')
    const plan = planLibraryMerge({ base: BASE, mine, theirs })
    expect(plan.conflicts).toEqual([{ mine: 'Check each criterion is testable, always.\n\n', theirs: '' }])
    expect(plan.suggestions).toHaveLength(1)
    expect(plan.suggestions[0]).toMatchObject({ markdown: '', conflict: 0 })
  })

  test('nothing to offer: the copy already has the library\'s changes, or the library changed nothing the copy lacks', () => {
    const theirs = doc('Use it to review requirements.', 'Read every requirement.', 'Check each criterion is testable.', 'Say what is missing.', 'Name the criterion.')
    expect(planLibraryMerge({ base: BASE, mine: theirs, theirs })).toMatchObject({ suggestions: [], conflicts: [] })
    expect(planLibraryMerge({ base: BASE, mine: BASE, theirs: BASE })).toMatchObject({ suggestions: [], conflicts: [] })
  })

  test('a copy not edited since the version it holds takes every change of the library without a conflict', () => {
    const theirs = doc('Use it to review requirements.', 'Read every requirement.', 'Say what is missing, by criterion.')
    const plan = planLibraryMerge({ base: BASE, mine: BASE, theirs })
    expect(plan.conflicts).toEqual([])
    expect(plan.text).toBe(theirs)
    expect(plan.suggestions.every((s) => s.conflict === null)).toBe(true)
    expect(plan.suggestions.length).toBeGreaterThan(0)
  })
})
