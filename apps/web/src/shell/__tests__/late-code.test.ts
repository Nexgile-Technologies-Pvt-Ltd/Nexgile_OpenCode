import { expect, test } from 'bun:test'
import { lateCode } from '../late-code'

test('code that comes late is asked for once, is there from then on, and is asked for again after it did not arrive', async () => {
  let asked = 0
  let isAway = true
  const code = lateCode(async () => {
    asked += 1
    if (isAway) throw new Error('not now')
    return { word: 'here' }
  })
  expect(code.now).toBeNull()
  await expect(code.ask()).rejects.toThrow('not now')
  expect([asked, code.now]).toEqual([1, null])

  isAway = false
  expect((await Promise.all([code.ask(), code.ask()])).map(({ word }) => word)).toEqual(['here', 'here'])
  expect([asked, code.now]).toEqual([2, { word: 'here' }])
  await code.ask()
  expect(asked).toBe(2)
})
