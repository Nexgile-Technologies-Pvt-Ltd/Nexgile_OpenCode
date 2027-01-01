/** A list of Google that is empty, and an answer that is none of Google: only the first one means "there is nothing". */
import { expect, test } from 'bun:test'
import type { Json } from '../../../json.ts'
import type { Asks } from '../../asking.ts'
import { listed } from '../common.ts'

const from = (...answers: Json[]) => {
  const asked: Json[] = []
  const parts = { ask: async (...one: Json[]) => { asked.push(one); return { status: 200, headers: {}, value: answers[asked.length - 1]! } } } as unknown as Asks
  return { asked, all: (list: string, most = 10) => listed<Json>(parts, '/x', list, most) }
}

test.each([
  ['Tasks and the calendar leave out the list', 'items', { kind: 'tasks#tasks', etag: '"1"' }],
  ['Drive never leaves it out', 'files', { files: [] }],
  ['Gmail says how many there are', 'messages', { resultSizeEstimate: 0 }],
  ['the directory says nothing at all', 'people', {}],
])('nothing there: %s', async (_, list, answer) => {
  expect((await from(answer).all(list)).all).toEqual([])
})

for (const list of ['items', 'files', 'drives', 'revisions']) {
  test.each([[{}], [7], [null], [{ [list]: 'none' }], [{ [list]: {} }], [{ error: 'busy' }]])(`"${list}" out of %j is no answer, and not "nothing there"`, async (answer: Json) => {
    const thrown = await from(answer).all(list).then(() => null, (error: unknown) => error)
    expect(thrown).toBeInstanceOf(TypeError)
  })
}

test('a page in the middle that is none stops it, and nothing half is given', async () => {
  const { asked, all } = from({ files: [1, 2], nextPageToken: 'b' }, {})
  expect(await all('files').then(() => null, (error: unknown) => error)).toBeInstanceOf(TypeError)
  expect(asked).toHaveLength(2)
})
