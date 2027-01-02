/**
 * SQL Server 2016, 2017 and 2019 do not tell an ordinary account that a rule keeps rows back (PRV-6, #2481), so what it can count is held against what the table has. The server is made up here. A real
 * one of each version is asked by `hidden-tests.ts` of the Runtime (`TEST_SQLSERVER_IMAGE`).
 */
import { expect, test } from 'bun:test'
import { SqlFailed, sqlServerReader } from '../index.ts'

type Row = Record<string, string | number | null>
const TABLE = { schema: 'dbo', name: 'calls' }
/** `counted`: what the server says of the table, and null when it cannot be counted. */
async function hides(catalogue: Row[], counted: Row | null): Promise<{ someRows: boolean; counts: string[] }> {
  const counts: string[] = []
  const reader = sqlServerReader({
    query: async (text: string): Promise<Row[]> => {
      if (text.includes('as kind')) return [{ ...TABLE, kind: 'U ' }]
      if (text.includes('as unsaid')) return catalogue
      if (!text.includes('count_big')) return []
      counts.push(text)
      if (counted === null) throw new SqlFailed('10794', 'The hint is not supported with such a table.')
      return [counted]
    },
  } as unknown as Parameters<typeof sqlServerReader>[0], 'made-up')
  const [found] = await reader.hides!([TABLE])
  return { someRows: found!.someRows, counts }
}

test('whoever counts fewer rows than the table has gets only some of them, also while others write into it', async () => {
  const unsaid = [{ ...TABLE, rows: '100', ruled: 0, unsaid: 1 }]
  for (const [before, seen, after, someRows] of [[100, 40, 100, true], [100, 100, 100, false], [100, 0, 100, true], [100, 104, 110, false], [110, 104, 100, false], [110, 60, 100, true], [null, 0, null, false]] as const) {
    const found = await hides(unsaid, { before: before === null ? null : String(before), seen: String(seen), after: after === null ? null : String(after) })
    expect([before, seen, after, found.someRows, found.counts.length]).toEqual([before, seen, after, someRows, 1])
    // what somebody else has not finished yet stands in both, and nobody waits for them
    expect(found.counts[0]).toContain('with (nolock)')
  }
  expect((await hides(unsaid, null)).someRows).toBe(false)
})
test('where the server says it, or the table is no matter of it, nothing is held against its rows', async () => {
  expect(await hides([], { before: '100', seen: '40', after: '100' })).toEqual({ someRows: false, counts: [] })
  const ruled = [{ ...TABLE, rows: '100', ruled: 1, unsaid: 0 }]
  const [fewer, all] = [await hides(ruled, { rows: '40' }), await hides(ruled, { rows: '100' })]
  expect([fewer.someRows, all.someRows, fewer.counts[0]!.includes('nolock')]).toEqual([true, false, false])
})
