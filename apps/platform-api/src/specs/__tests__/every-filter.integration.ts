/** Every filter of every list of Specs shows what it says, alone and with each other one (#2512). What is asked and what has to come stands in `every-filter.ts`. Needs TEST_DATABASE_URL. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { filtersIn, forgottenOf } from '@nexgile/agent-runtime/testing'
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { ASKED, ELSEWHERE, many, searchOf, varied, wrongOf } from './every-filter.ts'
import { fieldsOf, type FilledSpecs, fillSpecs, routeOf } from './filled-lists.ts'

setDefaultTimeout(120_000)

const NONE = { c: { members: { A: { owner: { userId: '' } } } }, at: new Map() } as unknown as FilledSpecs
const LISTS = Object.keys(ASKED(NONE))

let filled: FilledSpecs
beforeAll(async () => {
  filled = await fillSpecs('every-filter', Object.keys(ASKED(NONE)), { many, more: varied })
}, 300_000)
afterAll(() => filled?.w.close(), 60_000)

test('each filter of these lists is looked at, here or elsewhere', () => {
  expect(Object.entries(ASKED(NONE)).flatMap(([id, asked]) => forgottenOf(id, { asked, fields: fieldsOf(routeOf(id).query), search: searchOf(id) }))).toEqual([])
})

test('a new list of Specs with a filter stands in `ASKED`, or in `ELSEWHERE` with the test that asks it', () => {
  const lists = Object.entries(ROUTES as Record<string, AnyRouteDef>).flatMap(([id, { method, query }]) => {
    const fields = fieldsOf(query)
    return method === 'GET' && id.startsWith('specs.') && ['cursor', 'after', 'before', 'offset'].some((way) => way in fields) && filtersIn(fields).some((name) => name !== 'from') ? [id] : []
  })
  const known = [...Object.keys(ASKED(NONE)), ...Object.keys(ELSEWHERE)]
  expect(lists.filter((id) => !known.includes(id))).toEqual([])
  expect(Object.keys(ELSEWHERE).filter((id) => !lists.includes(id) || id in ASKED(NONE))).toEqual([])
  expect(Object.values(ELSEWHERE).flat().filter((file) => !existsSync(join(import.meta.dir, '../..', file)))).toEqual([])
})

describe('what comes is what fits', () => {
  for (const id of LISTS) {
    test(id, async () => {
      const { wrong, asked } = await wrongOf(filled, id)
      expect(wrong).toEqual([])
      expect(asked).toBeGreaterThan(1)
    })
  }
})
