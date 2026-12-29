/** QAL-1: what was begun on the page where a spec begins waits for the person who comes back from the settings. */
import { afterEach, describe, expect, test } from 'bun:test'
import { type BegunStart, forgetStart, keepStart, readStart } from '../begun-start'

const kept = () => {
  const values = new Map<string, string>()
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) }
}
const NOTHING: BegunStart = { text: '', already: [], repository: undefined, chosen: null, name: null, places: [], asked: [], files: [] }
const REPOSITORY = { id: 'repo-1', fullName: 'acme/shop', provider: 'github' as const }
const file = (name: string) => new File(['words'], name)

afterEach(() => forgetStart('u1', 'o1', null))

describe('what was begun', () => {
  test('all of it is there again, with the files themselves as long as the page was not loaded again', () => {
    const store = kept()
    const [rules, notes] = [file('Rules.md'), file('Notes.txt')]
    const begun: BegunStart = {
      text: 'Customers keep their basket.', already: ['code', 'documents'], repository: REPOSITORY, chosen: '', name: 'Shop',
      places: [{ id: 'p1', name: 'Handbook', projectId: 'pr1' }], asked: ['c1'], files: [rules, notes],
    }
    keepStart('u1', 'o1', begun, [], store)
    expect(readStart('u1', 'o1', store)).toEqual({ ...begun, lost: [] })
    expect(readStart('u1', 'o1', store)?.files[0]).toBe(rules)
  })

  test('after a reload the names of the files are known, and stay known until the files are here again', () => {
    const store = kept()
    keepStart('u1', 'o1', { ...NOTHING, already: ['documents'], files: [file('Rules.md'), file('Notes.txt')] }, [], store)
    // a page that is loaded again has nothing in its memory
    forgetStart('u1', 'o1', null)
    expect(readStart('u1', 'o1', store)).toMatchObject({ files: [], lost: ['Rules.md', 'Notes.txt'] })
    // one of them is added, and the person goes to the settings once more
    keepStart('u1', 'o1', { ...NOTHING, already: ['documents'], files: [file('Notes.txt')] }, ['Rules.md'], store)
    const again = readStart('u1', 'o1', store)
    expect(again?.files.map(one => one.name)).toEqual(['Notes.txt'])
    expect(again?.lost).toEqual(['Rules.md'])
  })

  test('"without code for now" is an answer, and no answer stays none', () => {
    const store = kept()
    keepStart('u1', 'o1', { ...NOTHING, already: ['code'], repository: null }, [], store)
    expect(readStart('u1', 'o1', store)?.repository).toBeNull()
    keepStart('u1', 'o1', { ...NOTHING, already: ['code'] }, [], store)
    expect(readStart('u1', 'o1', store)?.repository).toBeUndefined()
  })

  test('another person and another organisation find nothing, not even the files', () => {
    const store = kept()
    keepStart('u1', 'o1', { ...NOTHING, text: 'Ours', files: [file('Rules.md')] }, [], store)
    expect(readStart('u2', 'o1', store)).toBeNull()
    expect(readStart('u1', 'o2', store)).toBeNull()
    keepStart('u1', 'o2', { ...NOTHING, text: 'Theirs' }, [], store)
    expect(readStart('u1', 'o2', store)).toMatchObject({ text: 'Theirs', files: [], lost: [] })
  })

  test('an empty page keeps nothing, and what was sent is gone', () => {
    const store = kept()
    keepStart('u1', 'o1', { ...NOTHING, text: '  \n', chosen: 'pr1' }, [], store)
    expect(store.values.size).toBe(0)
    keepStart('u1', 'o1', { ...NOTHING, name: 'Shop' }, [], store)
    expect(readStart('u1', 'o1', store)?.name).toBe('Shop')
    keepStart('u1', 'o1', { ...NOTHING, files: [file('Rules.md')] }, [], store)
    forgetStart('u1', 'o1', store)
    expect(store.values.size).toBe(0)
    expect(readStart('u1', 'o1', store)).toBeNull()
    // the words that were deleted again are not kept either
    keepStart('u1', 'o1', { ...NOTHING, text: 'A' }, [], store)
    keepStart('u1', 'o1', NOTHING, [], store)
    expect(store.values.size).toBe(0)
  })

  test('without a person, without a storage, without room and with broken words the page begins empty', () => {
    const store = kept()
    keepStart('', 'o1', { ...NOTHING, text: 'A' }, [], store)
    expect(store.values.size).toBe(0)
    keepStart('u1', 'o1', { ...NOTHING, text: 'A' }, [], null)
    expect(readStart('u1', 'o1', null)).toBeNull()
    const full = { ...store, setItem: () => { throw new Error('QuotaExceededError') } }
    expect(() => keepStart('u1', 'o1', { ...NOTHING, text: 'A' }, [], full)).not.toThrow()
    keepStart('u1', 'o1', { ...NOTHING, text: 'A' }, [], store)
    const key = [...store.values.keys()][0]!
    for (const words of ['{', '7', 'null', '{"text":7}']) {
      store.setItem(key, words)
      expect(readStart('u1', 'o1', store)).toBeNull()
    }
    store.setItem(key, '{"text":"A","already":["code","all",3],"repository":{"id":3},"chosen":4,"name":5,"places":[{"id":"p"}],"asked":"c1","fileNames":[1,"a.md"]}')
    expect(readStart('u1', 'o1', store)).toEqual({ ...NOTHING, text: 'A', already: ['code'], lost: ['a.md'] })
  })
})
