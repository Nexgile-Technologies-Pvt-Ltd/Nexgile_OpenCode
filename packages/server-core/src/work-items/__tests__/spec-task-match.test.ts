/**
 * HND-03 step 9: **Start as a spec task** is offered for an item only when a spec of the matched project has a
 * `tasks.md` task whose detail lines say `_Item: <KEY>_`; the task's statuses map to the item's.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseTasksMd } from '@nexgile/shared/specs'
import { findSpecTaskForItem, itemStatusForTask, specTaskStatus, taskItemKey } from '../spec-task-match'

let folder: string

function writeTasks(spec: string, markdown: string): string {
  const dir = join(folder, '.nexgile', 'specs', spec)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'tasks.md')
  writeFileSync(path, markdown)
  return path
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'hnd03-spec-task-'))
})

afterEach(() => rmSync(folder, { recursive: true, force: true }))

describe('_Item: lines', () => {
  it('reads the key from the forms SPC-10 and people write, without case', () => {
    const tasks = parseTasksMd([
      '- [ ] 1. Add the greeting',
      '  - _Item: NEX-4_',
      '- [ ] 2. Lower case',
      '  _Item: nex-12_',
      '- [ ] 3. No underscores',
      '  - Item: WEB-3',
      '- [ ] 4. Not an item line',
      '  - The item NEX-4 is related',
      '  - _Requirements: 1.1_',
      '- [ ] 5. Not a key',
      '  - _Item: NEX-0_',
    ].join('\n')).tasks
    expect(tasks.map(taskItemKey)).toEqual(['NEX-4', 'NEX-12', 'WEB-3', null, null])
  })
})

describe('findSpecTaskForItem', () => {
  it('finds the task that links the item in any spec of the folder, and nothing for another item', () => {
    writeTasks('alpha', '- [x] 1. Set up\n- [ ] 2. Other work\n  - _Item: NEX-9_\n')
    const path = writeTasks('demo', '- [ ] 1. Add the greeting\n  - _Item: NEX-4_\n')
    expect(findSpecTaskForItem(folder, 'NEX-4')).toEqual({ specName: 'demo', taskId: '1', title: 'Add the greeting', status: 'not_started', workingDirectory: folder, tasksMdPath: path })
    expect(findSpecTaskForItem(folder, 'nex-4')?.specName).toBe('demo')
    expect(findSpecTaskForItem(folder, 'NEX-2')).toBeNull()
    expect(findSpecTaskForItem(join(folder, 'missing'), 'NEX-4')).toBeNull()
  })

  it("reads the task's status now and maps it to the item's", () => {
    const path = writeTasks('demo', '- [-] 1. Add the greeting\n  - _Item: NEX-4_\n')
    expect(specTaskStatus(path, '1')).toBe('in_progress')
    writeFileSync(path, '- [x] 1. Add the greeting\n  - _Item: NEX-4_\n')
    expect(specTaskStatus(path, '1')).toBe('done')
    expect(specTaskStatus(path, '7')).toBeNull()
    expect(specTaskStatus(join(folder, 'gone.md'), '1')).toBeNull()
    expect(itemStatusForTask('in_progress')).toBe('in_progress')
    expect(itemStatusForTask('done')).toBe('in_review')
    expect(itemStatusForTask('queued')).toBeNull()
    expect(itemStatusForTask('not_started')).toBeNull()
  })
})
