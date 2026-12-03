/**
 * The checkbox mapping of SPC-10 step 5: what a box ticked in tasks.md sets, which statuses keep which box, the box a
 * status writes, and the proof that the two never loop (the box a status writes is one it keeps; the status a box sets
 * keeps that box).
 */
import { describe, expect, test } from 'bun:test'
import { WORK_ITEM_STATUSES, type WorkItemStatus } from '@nexgile/platform-client'
import { TASK_STATES } from '@nexgile/spec-editor'
import { initialStatusOf, keepsMark, markForStatus, statusFromMark } from '../status-mapping.ts'

describe('statusFromMark', () => {
  test('[ ] sets Ready from In progress, In review and Done; leaves Backlog, Ready and Blocked', () => {
    expect((['in_progress', 'in_review', 'done'] as const).map((s) => statusFromMark(' ', s))).toEqual(['ready', 'ready', 'ready'])
    expect((['backlog', 'ready', 'blocked'] as const).map((s) => statusFromMark(' ', s))).toEqual([null, null, null])
  })

  test('[-] sets In progress unless the item is In progress or In review; [x] and [X] set Done; [~] changes nothing', () => {
    expect((['backlog', 'ready', 'blocked', 'done'] as const).map((s) => statusFromMark('-', s))).toEqual(['in_progress', 'in_progress', 'in_progress', 'in_progress'])
    expect(statusFromMark('-', 'in_review')).toBeNull()
    expect(statusFromMark('x', 'ready')).toBe('done')
    expect(statusFromMark('X', 'in_review')).toBe('done')
    expect(statusFromMark('x', 'done')).toBeNull()
    for (const s of WORK_ITEM_STATUSES) expect(statusFromMark('~', s)).toBeNull()
  })

  test('a canceled item is never changed by its box (it has no line)', () => {
    for (const mark of TASK_STATES) expect(statusFromMark(mark, 'canceled')).toBeNull()
  })
})

describe('keepsMark and markForStatus', () => {
  test('the table: [ ] for Backlog, Ready and Blocked; [-] for In progress and In review; [x] or [X] for Done; [~] for all', () => {
    const kept = (status: WorkItemStatus) => TASK_STATES.filter((m) => keepsMark(status, m))
    expect(kept('backlog')).toEqual([' ', '~'])
    expect(kept('ready')).toEqual([' ', '~'])
    expect(kept('blocked')).toEqual([' ', '~'])
    expect(kept('in_progress')).toEqual(['~', '-'])
    expect(kept('in_review')).toEqual(['~', '-'])
    expect(kept('done')).toEqual(['~', 'x', 'X'])
    expect((['ready', 'blocked', 'in_progress', 'in_review', 'done'] as const).map(markForStatus)).toEqual([' ', ' ', '-', '-', 'x'])
  })

  test('no loop: the box a status writes is kept by it, and the status a box sets keeps that box', () => {
    for (const status of WORK_ITEM_STATUSES) {
      expect(keepsMark(status, markForStatus(status))).toBe(true)
      for (const mark of TASK_STATES) {
        const next = statusFromMark(mark, status)
        if (next) {
          expect(keepsMark(next, mark)).toBe(true)
          // and the record then writes nothing back
          expect(statusFromMark(mark, next)).toBeNull()
        }
      }
    }
  })
})

test('a new item starts with what its box says: [ ] and [~] Ready, [-] In progress, [x] Done', () => {
  expect(TASK_STATES.map(initialStatusOf)).toEqual(['ready', 'ready', 'in_progress', 'done', 'done'])
})
