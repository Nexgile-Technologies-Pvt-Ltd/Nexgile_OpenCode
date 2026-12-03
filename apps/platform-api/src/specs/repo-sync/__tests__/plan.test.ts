/**
 * What an import does with one file (SPC-13 step 4.3, `plan.ts`): which side changed since the last sync, the
 * three-way merge, its conflicting regions and their resolutions.
 */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../../http/errors.ts'
import { conflictCount, planFile, resolveConflict, unresolved } from '../plan.ts'

const BASE = `# Requirements Document

## Introduction

Members sign in.

## Requirements

### Requirement 1: Sign in

1. WHEN a member signs in THEN the system SHALL open the projects page

### Requirement 2: Sign out

1. WHEN a member signs out THEN the system SHALL open the sign-in page
`

const mineR1 = BASE.replace('open the projects page', 'open the last project they used')
const theirsR1 = BASE.replace('open the projects page', 'open the dashboard')
const theirsR2 = BASE.replace('open the sign-in page', 'open the goodbye page')
const mineIntro = BASE.replace('Members sign in.', 'Members of an organisation sign in.')

const plan = (base: string | null, mine: string, theirs: string, kind = 'requirements') => planFile({ base, mine, theirs, kind })

describe('planFile', () => {
  test('the same text on both sides, or only a change here: unchanged', () => {
    expect(plan(BASE, mineR1, mineR1)).toEqual({ status: 'unchanged' })
    expect(plan(BASE, mineR1, BASE)).toEqual({ status: 'unchanged' })
    expect(plan(null, BASE, BASE)).toEqual({ status: 'unchanged' })
  })

  test('only the repository changed since the last sync: fast_forward with its text', () => {
    expect(plan(BASE, BASE, theirsR1)).toEqual({ status: 'fast_forward', text: theirsR1 })
  })

  test('both changed different regions: merged, each side keeping its change', () => {
    const p = plan(BASE, mineIntro, theirsR2)
    expect(p).toEqual({ status: 'merged', text: BASE.replace('Members sign in.', 'Members of an organisation sign in.').replace('open the sign-in page', 'open the goodbye page') })
  })

  test('both changed the same requirement differently: conflict, with the regions around it merged', () => {
    const p = plan(BASE, mineR1, theirsR1)
    expect(p.status).toBe('conflict')
    if (p.status !== 'conflict') return
    expect(conflictCount(p.chunks)).toBe(1)
    const conflict = p.chunks.find((c) => c.kind === 'conflict')
    if (conflict?.kind !== 'conflict') throw new Error('no conflict chunk')
    expect([conflict.mine, conflict.theirs, conflict.base]).toEqual([
      '1. WHEN a member signs in THEN the system SHALL open the last project they used\n',
      '1. WHEN a member signs in THEN the system SHALL open the dashboard\n',
      '1. WHEN a member signs in THEN the system SHALL open the projects page\n',
    ])
    // the chunks hold the whole file: ours everywhere is our text, theirs everywhere is theirs
    expect(resolveConflict('r.md', p.chunks, { take: 'mine' })).toBe(mineR1)
    expect(resolveConflict('r.md', p.chunks, { take: 'theirs' })).toBe(theirsR1)
  })

  test('without a sync base, two different texts are one conflicting region (base null)', () => {
    const p = plan(null, mineR1, theirsR1)
    expect(p).toEqual({ status: 'conflict', chunks: [{ kind: 'conflict', mine: mineR1, theirs: theirsR1, base: null }] })
  })

  test('a document that is not tasks.md never gets the check mark rule', () => {
    const tasks = '# Implementation Plan\n\n- [ ] 1. Add the page\n'
    expect(plan(null, tasks, tasks.replace('[ ]', '[x]'), 'design').status).toBe('conflict')
    expect(plan(null, tasks, tasks.replace('[ ]', '[x]'), 'tasks')).toEqual({ status: 'tasks_status_only', text: tasks.replace('[ ]', '[x]') })
  })
})

describe('resolveConflict', () => {
  const both = BASE.replace('Members sign in.', 'Members of an organisation sign in.')
  const mine = both.replace('open the projects page', 'open the last project they used').replace('open the sign-in page', 'open the farewell page')
  const theirs = BASE.replace('open the projects page', 'open the dashboard').replace('open the sign-in page', 'open the goodbye page')
  const p = plan(BASE, mine, theirs)
  const chunks = p.status === 'conflict' ? p.chunks : []

  test('"Take theirs" gives exactly the repository text in each conflicting region and keeps the merged rest', () => {
    expect(conflictCount(chunks)).toBe(2)
    const out = resolveConflict('r.md', chunks, { take: 'theirs' })
    expect(out).toContain('open the dashboard')
    expect(out).toContain('open the goodbye page')
    // our change outside the conflicts stays
    expect(out).toContain('Members of an organisation sign in.')
  })

  test('a side per region, in order', () => {
    const out = resolveConflict('r.md', chunks, { regions: ['mine', 'theirs'] })
    expect(out).toContain('open the last project they used')
    expect(out).toContain('open the goodbye page')
    expect(out).toContain('Members of an organisation sign in.')
  })

  test('a whole text replaces the file', () => {
    expect(resolveConflict('r.md', chunks, { text: '# Requirements Document\n\nRewritten.\n' })).toBe('# Requirements Document\n\nRewritten.\n')
  })

  test('refusals: a side count that does not match, conflict markers left in the text, a text over 512 KB', () => {
    const codeOf = (f: () => unknown) => {
      try {
        f()
      } catch (e) {
        return { code: (e as ApiError).code, status: (e as ApiError).status, details: (e as ApiError).details }
      }
      return null
    }
    expect(codeOf(() => resolveConflict('r.md', chunks, { regions: ['mine'] }))).toEqual({ code: 'unresolved_conflicts', status: 422, details: { paths: ['r.md'], reason: 'regions' } })
    expect(codeOf(() => resolveConflict('r.md', chunks, { text: '<<<<<<< ours\na\n=======\nb\n>>>>>>> theirs\n' }))).toMatchObject({ code: 'unresolved_conflicts', details: { reason: 'markers' } })
    expect(codeOf(() => resolveConflict('r.md', chunks, { text: 'x'.repeat(524_289) }))).toMatchObject({ code: 'unresolved_conflicts', details: { reason: 'too_large' } })
  })

  test('unresolved names at most 100 paths', () => {
    const err = unresolved(Array.from({ length: 150 }, (_, i) => `f${i}.md`))
    expect([err.code, err.status, (err.details as { paths: string[] }).paths.length]).toEqual(['unresolved_conflicts', 422, 100])
  })
})
