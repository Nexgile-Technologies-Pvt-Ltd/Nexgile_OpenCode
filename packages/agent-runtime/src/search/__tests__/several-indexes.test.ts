import { describe, expect, test } from 'bun:test'
import { elasticsearch } from '../stores/elasticsearch.ts'
import type { HttpLine } from '../stores/store.ts'

/** KBS-7 (#2000): one name can stand for several indexes, and a question goes to all of them. */
describe('two indexes behind one name', () => {
  const keyword = { type: 'keyword' }
  const near = { type: 'dense_vector', dims: 384, index: true, similarity: 'cosine' }
  const words = { type: 'text', fields: { keyword } }
  const FIRST = { text: { type: 'text' }, groups: keyword, title: words, code: keyword, note: { type: 'text' }, vector: near, other: near, year: { type: 'integer' }, only: keyword }
  const lookAt = async (second: object) => {
    const line: HttpLine = {
      host: 'search.example.test',
      home: '',
      ask: ({ path }) => Promise.resolve({ status: 200, answer: path.endsWith('_count') ? { count: 12 } : { 'help-1': { mappings: { properties: FIRST } }, 'help-2': { mappings: { properties: { ...FIRST, only: undefined, ...second } } } } }),
    }
    const { fields } = await elasticsearch.look(line as never, 'help', new AbortController().signal)
    return Object.fromEntries(fields.map(({ name, ...field }) => [name, field]))
  }

  test('a field that only one of them has, or that is something else in the other one, cannot be chosen', async () => {
    const found = await lookAt({ year: keyword, vector: { ...near, dims: 768 } })
    expect(Object.keys(found)).toEqual(['text', 'groups', 'title', 'code', 'note', 'other'])
  })
  test('two ways to compare vectors have two scales, and no order holds for both', async () => {
    expect(Object.keys(await lookAt({ other: { ...near, similarity: 'l2_norm' } }))).not.toContain('other')
  })
  test('what one of them cannot do, the field cannot: a condition would let everything of that index through', async () => {
    const same = await lookAt({})
    expect([same.title, same.code, same.note]).toMatchObject([{ filters: true, words: true }, { filters: true }, { words: true }])
    const less = await lookAt({ title: { type: 'text' }, code: { ...keyword, index: false }, note: { type: 'text', index: false } })
    expect([less.title, less.code, less.note]).toMatchObject([{ filters: false, words: true }, { filters: false }, { words: false }])
  })
})
