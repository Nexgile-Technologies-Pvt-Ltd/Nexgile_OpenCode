/**
 * The stores themselves, each as a container on this machine (docs/agents/company-index.md, "Try it against the programs"). `NEXGILE_INDEX_PROGRAMS`
 * says where they are; what it does not name is left out. None of them is a service of a company: every key here is made up. With
 * `NEXGILE_INDEX_PARTS=100000` they get so many parts in place of the list of tests, which takes some minutes for each.
 */
import { describe, expect, test } from 'bun:test'
import { type AboutTests, everyStore } from './every-store.ts'
import { manyParts } from './many.ts'
import { mongodb as itsOwnIds, otherWay, WAYS } from './other-ways.ts'
import { HEADERS, PLACES, PROGRAMS } from './programs.ts'

const PARTS = Number(process.env.NEXGILE_INDEX_PARTS ?? 0)

describe('the programs of this machine', () => {
  test('the variable names only stores that have a program', () => {
    expect(Object.keys(PLACES).filter((name) => !PROGRAMS.some(({ store }) => store === name))).toEqual([])
  })
})
for (const one of PROGRAMS) {
  const about: AboutTests = { ...one, what: 'the program' }
  const { store } = about
  const url = PLACES[store]
  if (url === undefined) continue
  if (PARTS > 0) {
    manyParts(about, PARTS)
    continue
  }
  everyStore(about)
  if (!WAYS[store]) continue
  otherWay(store, 'the program', async () => {
    const opened = await about.open(16)
    return { ...opened, fillOther: (parts, foreign) => (store === 'mongodb-atlas' ? itsOwnIds(url, parts) : WAYS[store]!.fill({ url, headers: HEADERS[store] ?? {} }, parts, foreign)) }
  })
}
