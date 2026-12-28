/** QAL-1: the other words of the entries of a document's menu. */
import { describe, expect, test } from 'bun:test'
import { holdsWords } from '../../../shell/find-words'
import { en } from '../../__tests__/fixtures'
import { alsoCalled } from '../also-called'
import { menuGroups, type DocumentMenuEntry } from '../document-menu'

const entry = (id: string, group: DocumentMenuEntry['group'], more: Partial<DocumentMenuEntry> = {}) => ({ id, group, label: id, onSelect: () => {}, ...more }) as DocumentMenuEntry
const words = (id: string) => {
  const key = alsoCalled(id)
  return key ? en(key) : ''
}

describe('other words for what the menu of a document does', () => {
  test.each([
    ['check', ['agent.review', 'agent.analyze', 'tests.draft']],
    ['second look', ['agent.review']],
    ['look', ['agent.review', 'agent.analyze']],
    ['manager', ['one-page']],
    ['undo', ['history']],
    ['email', ['doc-files.download', 'repo.download', 'spec-files']],
    ['prototype', ['drawings.make']],
  ])('%s', (typed, ids) => {
    for (const id of ids) expect(holdsWords(typed, words(id)), id).toBe(true)
  })

  test('what deletes, reopens or approves has none, and neither has a name of an object', () => {
    for (const id of ['delete', 'contract-delete', 'retire', 'approval-design-reopen', 'approval-design-approve', 'constructor', '__proto__']) expect(alsoCalled(id), id).toBeUndefined()
  })

  test('the groups of the menu carry them; what an entry brings itself stays', () => {
    const groups = menuGroups([entry('agent.review', 'agent'), entry('own', 'agent', { also: 'mine' }), entry('delete', 'danger')], (group) => group, (id) => alsoCalled(id) && en(alsoCalled(id)!))
    expect(groups.map(({ id, entries }) => [id, entries.map((one) => one && one.also)])).toEqual([['agent', [words('agent.review'), 'mine']], ['danger', [undefined]]])
  })
})
