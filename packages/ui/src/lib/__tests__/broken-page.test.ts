import { expect, test } from 'bun:test'
import { mistakeOf, placeIn, toldOnce } from '../broken-page'

const FILES = 'https://agents.acme.test/assets/'
/** As the three families of browsers write it. */
const CHROME = `TypeError: Cannot read properties of undefined (reading 'Dana Osei')
    at Rows (${FILES}RunPage-BxK2.js:1:20345)
    at https://agents.acme.test/assets/Table-a_b.js:1:77
    at chrome-extension://abcdef/content.js:2:1
    at Ui (${FILES}index-9.js:12:3)
    at Uj (${FILES}index-9.js:13:4)`
const FIREFOX = `Rows@${FILES}RunPage-BxK2.js:1:20345\nUi@${FILES}index-9.js:12:3\n`

test('the place in our files, and never the words of a mistake or what an extension did', () => {
  expect(placeIn(CHROME, FILES)).toBe('RunPage-BxK2.js:1:20345 < Table-a_b.js:1:77 < index-9.js:12:3')
  expect(placeIn(FIREFOX, FILES)).toBe('RunPage-BxK2.js:1:20345 < index-9.js:12:3')
  expect(placeIn('Error\n    at chrome-extension://abcdef/content.js:2:1', FILES)).toBeNull()
  expect(placeIn('Error\n    at https://elsewhere.test/assets/index.js:2:1', FILES)).toBeNull()
  for (const nothing of [undefined, null, 7, '', `${FILES}a name with Dana.js:1:1`]) expect(placeIn(nothing, FILES)).toBeNull()
})

test('the kind of a mistake is a plain word, whatever somebody has thrown', () => {
  const made = Object.assign(new TypeError('Dana Osei'), { stack: CHROME })
  expect(mistakeOf(made, FILES)).toEqual({ error: 'TypeError', at: 'RunPage-BxK2.js:1:20345 < Table-a_b.js:1:77 < index-9.js:12:3' })
  expect(mistakeOf(Object.assign(new Error('x'), { name: 'Dana Osei' }), FILES).error).toBe('Error')
  expect(mistakeOf('Dana Osei', FILES)).toEqual({ error: 'string', at: null })
  expect(mistakeOf(null, FILES)).toEqual({ error: 'object', at: null })
})

test('the same is sent once and everybody gets its number, ten different ones at most, and an answer that does not come is none', async () => {
  const sent: number[] = []
  const tell = toldOnce(async ({ n }: { n: number }) => {
    sent.push(n)
    if (n === 1) throw new Error('away')
    return `number ${n}`
  })
  expect(await Promise.all([tell({ n: 0 }), tell({ n: 0 }), tell({ n: 1 }), tell({ n: 1 })])).toEqual(['number 0', 'number 0', null, null])
  for (let n = 2; n < 20; n++) await tell({ n })
  expect(sent).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  expect([await tell({ n: 9 }), await tell({ n: 15 })]).toEqual(['number 9', null])
})
