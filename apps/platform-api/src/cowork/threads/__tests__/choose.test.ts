/** DOR-1: which of a person's workspaces a thread from outside takes, and that both sides of the runner agree on the words. */
import { describe, expect, test } from 'bun:test'
import {
  COWORK_THREAD_DOORS,
  COWORK_THREAD_ERRORS,
  COWORK_THREAD_LIMITS,
  COWORK_THREAD_NEEDS,
  COWORK_THREAD_PERMISSION_MODES,
} from '@nexgile/platform-client'
import * as shared from '@nexgile/shared/threads/outside'
import type { RunnableWorkspace } from '../../../handoff/workspaces.ts'
import { bestOf, workspaceNameFor } from '../choose.ts'

const day = (n: number) => new Date(Date.UTC(2026, 11, n))
const ws = (id: string, over: Partial<RunnableWorkspace> = {}): RunnableWorkspace => ({ id, name: id, state: 'running', repositories: ['r'], lastRun: null, lastActive: null, ...over })

describe('of several workspaces that hold the repository', () => {
  test.each([
    ['none', [], null],
    ['the only one', [ws('a')], 'a'],
    ['the one with the last run, before one that was only opened later', [ws('a', { lastActive: day(20) }), ws('b', { lastRun: day(3) })], 'b'],
    ['the one that was opened last, when none had a run', [ws('a', { lastActive: day(2) }), ws('b', { lastActive: day(5) }), ws('c')], 'b'],
    ['one that sleeps, before one that failed and was used later', [ws('a', { state: 'failed', lastRun: day(20) }), ws('b', { state: 'stopped' })], 'b'],
    ['one that failed, when there is no other', [ws('a', { state: 'failed' }), ws('b', { state: 'failed', lastRun: day(1) })], 'b'],
  ])('takes %s', (_name, workspaces, expected) => {
    expect(bestOf(workspaces)?.id ?? null).toBe(expected)
  })
})

test.each([
  ['acme/shop', 'shop'],
  ['group/sub/group/shop', 'shop'],
  ['shop', 'shop'],
  ['acme/', 'acme/'],
  [`acme/${'x'.repeat(200)}`, 'x'.repeat(80)],
  ['acme/\u0007', 'Workspace'],
])('a new workspace for %p is called %p', (repository, name) => {
  expect(workspaceNameFor(repository)).toBe(name)
})

describe('the runner and the platform agree', () => {
  test('on the longest texts', () => {
    expect({
      task: shared.OUTSIDE_TASK_MAX,
      contextItems: shared.OUTSIDE_CONTEXT_MAX_ITEMS,
      context: shared.OUTSIDE_CONTEXT_MAX,
      message: shared.OUTSIDE_MESSAGE_MAX,
      report: shared.OUTSIDE_REPORT_MAX,
      question: shared.OUTSIDE_QUESTION_MAX,
      choices: shared.OUTSIDE_CHOICES_MAX,
      choice: shared.OUTSIDE_CHOICE_MAX,
    }).toEqual((({ task, contextItems, context, message, report, question, choices, choice }) => ({ task, contextItems, context, message, report, question, choices, choice }))(COWORK_THREAD_LIMITS))
    expect(shared.outsideThreadTitle(undefined, 'x'.repeat(500))).toHaveLength(COWORK_THREAD_LIMITS.title)
  })

  test('on what a thread waits for, its modes, its doors, and every refusal of the runner', () => {
    // what the platform adds: the thread is not at the runner yet
    expect([...shared.OUTSIDE_NEEDS, 'trust']).toEqual([...COWORK_THREAD_NEEDS])
    expect([...shared.OUTSIDE_PERMISSION_MODES]).toEqual([...COWORK_THREAD_PERMISSION_MODES])
    for (const door of COWORK_THREAD_DOORS) {
      expect(door).toMatch(shared.OUTSIDE_DOOR_PATTERN)
      expect(shared.outsideDoorWords({ door })).not.toBe('from outside the app')
    }
    expect(shared.OUTSIDE_THREAD_REFUSALS.filter((code) => !(COWORK_THREAD_ERRORS as readonly string[]).includes(code))).toEqual([])
  })
})
