import { describe, expect, test } from 'bun:test'
import { childrenFirst, tablesOfOrg, tablesOfProject, type Reference } from '../in-parts.ts'

const names = (child: string, parent: string, goes = true, columns = ['org_id', `${parent}_id`]): Reference => ({ child, parent, goes, columns })

describe('the order in which tables are emptied', () => {
  test('what names something goes before it, also through a table that is not asked for', () => {
    expect(childrenFirst([names('b', 'a'), names('c', 'b')], new Set(['a', 'b', 'c']))).toEqual(['c', 'b', 'a'])
    expect(childrenFirst([names('between', 'a'), names('c', 'between')], new Set(['a', 'c']))).toEqual(['c', 'a'])
    // only a link that is taken away, not a row that goes along: the same order, so that no row is written shortly before it goes
    expect(childrenFirst([names('b', 'a', false)], new Set(['a', 'b']))).toEqual(['b', 'a'])
  })

  test('where two tables name each other, the one that goes with the other is first', () => {
    const versions = [names('versions', 'documents'), names('documents', 'versions', false)]
    for (const tables of [['documents', 'versions'], ['versions', 'documents']]) expect(childrenFirst(versions, new Set(tables))).toEqual(['versions', 'documents'])
    // the same with a table between them
    const far = [names('files', 'versions'), names('versions', 'documents'), names('documents', 'files', false)]
    expect(childrenFirst(far, new Set(['documents', 'files', 'versions']))).toEqual(['files', 'versions', 'documents'])
    // both go with each other, or a row names one of its own table: each table once
    expect(childrenFirst([names('a', 'b'), names('b', 'a'), names('a', 'a')], new Set(['a', 'b'])).sort()).toEqual(['a', 'b'])
  })
})

describe('the tables that are emptied', () => {
  test('of an organisation: all that go with it and say whose they are, also through another table', () => {
    const references = [
      names('items', 'organizations', true, ['org_id']),
      names('notes', 'items', true, ['org_id', 'item_id']),
      // it has no org_id, so it goes along with its item
      names('marks', 'items', true, ['item_id']),
      names('stays', 'items', false, ['org_id', 'item_id']),
      names('apart', 'users', true, ['user_id']),
    ]
    expect([...tablesOfOrg(references)].sort()).toEqual(['items', 'notes'])
  })

  test('of a project: only what names it and goes with it, not what keeps its row and loses the name', () => {
    const references = [
      names('items', 'spec_projects', true, ['org_id', 'project_id']),
      names('removals', 'spec_projects', false, ['org_id', 'project_id']),
      names('removals', 'items', true, ['org_id', 'project_id', 'item_id']),
      names('looks', 'spec_projects', true, ['org_id', 'project_a']),
    ]
    expect([...tablesOfProject(references)]).toEqual(['items'])
  })
})
