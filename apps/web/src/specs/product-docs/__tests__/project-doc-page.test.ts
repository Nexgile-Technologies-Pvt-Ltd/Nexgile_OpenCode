/**
 * The page of one product, steering or design document finds it by name. When somebody else renames the document
 * while it is open, the page follows it to its new name; "Page not found" is for a document the project has no more.
 */
import { describe, expect, test } from 'bun:test'
import { projectDocOfName } from '../ProjectDocPage'

const problem = { id: '01a2273d-97a2-7000-9e62-000000000001', name: 'problem' }
const users = { id: '01a2273d-97a2-7000-9e62-000000000002', name: 'users' }

describe('the document a page shows', () => {
  test('is the one with the name in the address', () => {
    expect(projectDocOfName([problem, users], 'users', null)).toEqual({ doc: users })
    // also when the page showed another document before: the name in the address counts first
    expect(projectDocOfName([problem, users], 'users', problem.id)).toEqual({ doc: users })
  })

  test('renamed by somebody else while it is open: the page follows it to its new name', () => {
    const renamed = { ...problem, name: 'problem-and-goals' }
    expect(projectDocOfName([renamed, users], 'problem', problem.id)).toEqual({ renamedTo: 'problem-and-goals' })
  })

  test('another document took the name meanwhile: the page stays with the one it showed', () => {
    const renamed = { ...problem, name: 'problem-and-goals', formerNames: ['problem'] }
    expect(projectDocOfName([renamed, { ...users, name: 'problem' }], 'problem', problem.id)).toEqual({ renamedTo: 'problem-and-goals' })
  })

  test('an address of before, in a mail or a bookmark, leads to the document that was called so, until another has the name', () => {
    const renamed = { ...problem, name: 'goals', formerNames: ['problem', 'problem-and-goals'] }
    expect(projectDocOfName([renamed, users], 'problem', null)).toEqual({ renamedTo: 'goals' })
    expect(projectDocOfName([renamed, users], 'problem-and-goals', null)).toEqual({ renamedTo: 'goals' })
    const newer = { ...users, name: 'problem' }
    expect(projectDocOfName([renamed, newer], 'problem', null)).toEqual({ doc: newer })
  })

  test('deleted, or never there: nothing, which the page shows as not found', () => {
    expect(projectDocOfName([users], 'problem', problem.id)).toBeNull()
    expect(projectDocOfName([], 'problem', null)).toBeNull()
  })
})
