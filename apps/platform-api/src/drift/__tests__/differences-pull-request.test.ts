/** DFT-2, without a database: the words of a comment, the conclusion of a check, which deliveries end a pull request, and a document that was changed together with the code. */
import { describe, expect, test } from 'bun:test'
import { driftConclusion, driftCounts } from '../conclusion.ts'
import type { ShownDifference } from '../differences/shown.ts'
import { agreesInRepository, type ReadDocument } from '../differences/check-text.ts'
import { endedPullRequestOf } from '../differences/pull-request.ts'
import type { FoundCode, FoundPassage } from '../differences/record.ts'
import { OUTPUT_MAX_CHARS } from '../github-writes.ts'
import { countsLine, DIFFERENCES_HEADING, differenceLine, verdictOutput, verdictTitle } from '../summary.ts'
import { DESIGN, REQUIREMENTS } from './differences-world.ts'

const verdict = { items: [{ key: 'NEX-1', verdict: 'matches' as const, evidence: 'ok' }], unexpected: [], specUpdates: [], differences: [], differencesLeft: 0 }
const shown = (o: Partial<ShownDifference> = {}): ShownDifference => ({ number: 12, url: 'https://app.test/o/acme/specs/NEX/differences/12', question: 'How long is a basket kept?', state: 'open', endedWhy: null, beforeMerge: true, sides: ['requirement', 'design'], code: { path: 'jobs/clear.ts', line: 14, value: '60 days' }, ...o })
const output = (o: { differences?: ShownDifference[]; left?: number; isPrivate?: boolean } = {}) =>
  verdictOutput({
    repositoryPrivate: o.isPrivate ?? true,
    counts: driftCounts(verdict, 0, null, null, null, { found: o.differences?.length ?? 0, left: o.left ?? 0 }),
    verdict: { items: verdict.items, unexpected: [], specUpdates: [] },
    detailsUrl: 'https://app.test/check',
    itemUrl: (key: string) => `https://app.test/${key}`,
    reviewUrl: null,
    differences: o.differences ?? [],
  }).summary

describe('the conclusion and the counts', () => {
  test('a difference in which the code may be wrong is no success; one that somebody settled for the code is', () => {
    expect(driftConclusion(verdict, 'neutral', null, null, { counting: 0 })).toBe('success')
    expect(driftConclusion(verdict, 'neutral', null, null, { counting: 1 })).toBe('neutral')
    expect(driftConclusion(verdict, 'failure', null, null, { counting: 1 })).toBe('failure')
    expect(driftConclusion(verdict, 'failure', null, null, null)).toBe('success')
  })

  test('a check that looked for none does not say that there are none', () => {
    expect('differences' in driftCounts(verdict, 0)).toBe(false)
    expect(driftCounts(verdict, 0, null, null, null, { found: 0, left: 0 })).toMatchObject({ differences: 0 })
    expect('differencesLeft' in driftCounts(verdict, 0, null, null, null, { found: 3, left: 0 })).toBe(false)
    expect(driftCounts(verdict, 0, null, null, null, { found: 20, left: 4 })).toMatchObject({ differences: 20, differencesLeft: 4 })
    const c = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
    expect(countsLine(c)).not.toContain('between code')
    expect(countsLine({ ...c, differences: 1 })).toContain('; 1 difference between code and documents.')
    expect(countsLine({ ...c, differences: 2, uncovered: 3 })).toContain('; 2 differences between code and documents; 3 changed files')
    expect(verdictTitle({ ...c, differences: 2 })).toBe('1 of 1 work item matches the spec, but 2 differences between code and documents')
    expect(verdictTitle({ ...c, differences: 0 })).toBe('1 of 1 work item matches the spec')
  })
})

describe('the comment', () => {
  test('one line for each: its link, its question, where the code is, and how it stands', () => {
    expect(differenceLine(shown())).toBe('- [Difference 12](https://app.test/o/acme/specs/NEX/differences/12) `How long is a basket kept?` In `jobs/clear.ts`, line 14: `60 days`; the requirements and the design say something else. Open: a person decides which side is right, at the latest after the merge.')
    expect(differenceLine(shown({ sides: ['design'], code: { path: 'a.ts', line: 1, value: null } }))).toContain('In `a.ts`, line 1; the design says something else.')
    expect(differenceLine(shown({ sides: ['requirement'], beforeMerge: false }))).toContain('; the requirements say something else. Open: it waits for a person who decides which side is right.')
    // without its code, as a repository that left the project
    expect(differenceLine(shown({ code: null }))).toBe('- [Difference 12](https://app.test/o/acme/specs/NEX/differences/12) `How long is a basket kept?` Open: a person decides which side is right, at the latest after the merge.')
    for (const [state, endedWhy, words] of [
      ['code_wrong', null, '**Decided:** the documents are right, so the code has to change.'],
      ['text_wrong', null, '**Decided:** the code is right, so the documents have to change.'],
      ['not_a_difference', null, '**Decided:** this is no difference.'],
      ['asked', null, 'Somebody was asked which side is right.'],
      ['gone', 'agree', 'Gone: both sides say the same now.'],
      ['gone', 'not_merged', 'Ended: the pull request was closed without a merge.'],
    ] as const) expect(differenceLine(shown({ state, endedWhy }))).toEndWith(` ${words}`)
  })

  test('the list, what more there is, and none of it on a public page', () => {
    expect(output()).not.toContain(DIFFERENCES_HEADING)
    const two = output({ differences: [shown(), shown({ number: 13 })] })
    expect(two).toContain(`${DIFFERENCES_HEADING}\n- [Difference 12](`)
    expect(two).not.toContain('- and ')
    expect(output({ differences: [shown()], left: 5 })).toContain('- and 5 more (the check found more than it writes down)')
    const open = output({ differences: [shown()], isPrivate: false })
    expect(open).toContain('1 difference between code and documents')
    for (const hidden of ['Difference 12', 'basket', 'jobs/clear.ts']) expect(open).not.toContain(hidden)
  })

  test('more than a check run holds is counted', () => {
    const many = Array.from({ length: 100 }, (_, i) => shown({ number: i + 1, question: 'q'.repeat(300), code: { path: `${'p'.repeat(190)}.ts`, line: 1, value: 'v'.repeat(100) } }))
    const summary = output({ differences: many })
    expect(summary.length).toBeLessThanOrEqual(OUTPUT_MAX_CHARS)
    const lines = summary.split('\n').filter((l) => l.startsWith('- [Difference ')).length
    expect(lines).toBeGreaterThan(10)
    if (lines < 100) expect(summary).toContain(`- and ${100 - lines} more`)
  })
})

describe('the deliveries that end a pull request or open it again', () => {
  const e = (provider: string, event: string, action: string | null, payload: unknown) => endedPullRequestOf({ provider, event, action, payload } as never)
  test('of every host; every other delivery is none', () => {
    expect(e('github', 'pull_request', 'closed', { number: 7 })).toBe(7)
    expect(e('github', 'pull_request', 'reopened', { pull_request: { number: 8 } })).toBe(8)
    for (const action of ['opened', 'synchronize', 'edited', null]) expect(e('github', 'pull_request', action, { number: 7 })).toBeNull()
    for (const action of ['merge', 'close', 'reopen']) expect(e('gitlab', 'Merge Request Hook', action, { object_attributes: { iid: 9 } })).toBe(9)
    for (const action of ['open', 'update', 'approved']) expect(e('gitlab', 'Merge Request Hook', action, { object_attributes: { iid: 9 } })).toBeNull()
    expect(e('azure_devops', 'git.pullrequest.updated', null, { pullRequest: { number: 10, state: 'completed', branch: 'b', headSha: null, mergeCommitSha: null } })).toBe(10)
    expect(e('bitbucket', 'pullrequest:fulfilled', null, { pullRequest: { number: 11, state: 'merged', branch: 'b', headSha: null, mergeCommitSha: null } })).toBe(11)
    for (const payload of [null, {}, { number: 0 }, { number: 1.5 }, { number: '7' }, { pull_request: null }]) expect(e('github', 'pull_request', 'closed', payload)).toBeNull()
    expect(e('github', 'push', null, { number: 7 })).toBeNull()
  })
})

describe("a document whose own file was changed together with the code", () => {
  const doc = (id: string, kind: string, markdown: string): [string, ReadDocument] => [id, { id, kind, markdown }]
  const documents = new Map([doc('r', 'requirements', REQUIREMENTS()), doc('d', 'design', DESIGN())])
  const requirement: FoundPassage = { documentId: 'r', anchor: '2.2', says: 'The shop SHALL keep a saved basket for 90 days.', value: '90 days' }
  const design: FoundPassage = { documentId: 'd', anchor: 'Clean-up of baskets', says: 'It deletes baskets that nobody opened for 90 days.', value: '90 days' }
  const code = [{ repositoryId: 'x', commit: 'c', path: 'jobs/clear.ts', lineFrom: 6, code: 'const KEEP_DAYS = 60', value: '60 days' }] as FoundCode[]
  const agrees = (texts: Record<string, string>, passages: FoundPassage[], of = code) => agreesInRepository(new Map(Object.entries(texts)), documents, { passages, code: of })

  test('says the same as the code: nothing to decide', () => {
    expect(agrees({ r: REQUIREMENTS('60 days') }, [requirement])).toBe(true)
    expect(agrees({ r: REQUIREMENTS('60 days'), d: DESIGN('60 days') }, [requirement, design])).toBe(true)
    // the sentence went, and nothing else says anything
    expect(agrees({ r: REQUIREMENTS().replace('2.2 The shop SHALL keep a saved basket for 90 days.\n', '') }, [requirement])).toBe(true)
  })

  test('still says something else, or was not changed there: a difference', () => {
    expect(agrees({}, [requirement])).toBe(false)
    expect(agrees({ r: REQUIREMENTS('60 days') }, [requirement, design])).toBe(false)
    expect(agrees({ r: REQUIREMENTS('45 days') }, [requirement])).toBe(false)
    // another sentence of it was changed
    expect(agrees({ r: REQUIREMENTS('90 days', '2.4 The shop SHALL say so.\n') }, [requirement])).toBe(false)
    expect(agrees({ r: REQUIREMENTS('60 days') }, [{ ...requirement, says: null, value: null }])).toBe(false)
    expect(agrees({ r: REQUIREMENTS('60 days') }, [{ ...requirement, anchor: 'nowhere' }])).toBe(false)
  })
})
