import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { refusalAfterPick } from '../move-refusal'

describe('Move This Chat to a Thread: picking another project', () => {
  test('what one project refused leaves with the pick', () => {
    expect(refusalAfterPick({}, '"timetable" is paused. Resume it first.')).toBeNull()
  })

  test('what the folder refuses stays for every project', () => {
    expect(refusalAfterPick({ refusal: 'no_branch' }, 'The folder is on no branch.')).toBe('The folder is on no branch.')
  })

  test('the dialog asks it on every pick', () => {
    const dialog = readFileSync(join(import.meta.dir, '../MoveToThreadDialog.tsx'), 'utf8')
    expect(dialog).toMatch(/onValueChange=\{\(id\) => \{\s*setProject\(id\)\s*setRefusal\(shown => refusalAfterPick\(targets, shown\)\)/)
  })
})
