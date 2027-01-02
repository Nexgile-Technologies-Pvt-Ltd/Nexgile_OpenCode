/** Which matches of a package go along with a question over several sources, and which of them stand in its record (#2511). */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import { asksOf, askableFor, entriesOf } from '../asked.ts'
import type { Entry } from '../release.ts'

const FIXTURE = join(import.meta.dirname, '../../../../agent-spec/fixtures/v1/client-by-name')
const found = readPackage(new Map(readdirSync(FIXTURE, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => { const path = join(one.parentPath, one.name); return [path.slice(FIXTURE.length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))] })))
if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join('\n'))
const pkg = found.package.model
const MATCH = pkg.matches['callers-and-accounts']!
const entryOf = (kind: string, id: string): Entry => ({ kind, id, isApproved: true, valid: { from: '2027-01-01', until: null } }) as unknown as Entry
const askedBy = (call: object, matches = pkg.matches) => {
  const asks = asksOf({ connection: 'crm', call: { question: Object.keys(pkg.objects), limit: 100, ...call } } as never, { ...pkg, matches }, entryOf)!
  return { asks, matches: Object.keys(asks.map.matches ?? {}), entries: asks.entries.map((one) => one as unknown as { kind: string; id: string }).filter(({ kind }) => kind === 'match').map(({ id }) => id) }
}
const ACROSS = { things: ['customer'], across: ['crm', 'support'] }

test('a match goes along when several sources are asked and both of its lists can be reached, as an entry that can be out of use', () => {
  expect(askedBy(ACROSS)).toMatchObject({ matches: ['callers-and-accounts'], entries: ['callers-and-accounts'] })
  // one source alone has nothing to compare
  expect(askedBy({})).toMatchObject({ matches: [], entries: [] })
  const other = { ...MATCH, id: 'callers-and-debtors', to: { ...MATCH.to, object: 'debtor' } }
  expect(askedBy(ACROSS, { ...pkg.matches, 'callers-and-debtors': other, 'debtors-and-accounts': { ...other, from: other.to, to: MATCH.to } }).matches).toEqual(['callers-and-accounts'])
})

test('a match that is not in use today gives no pairs to anybody', () => {
  const { asks } = askedBy(ACROSS)
  const pairedOf = (off: string[]) => Object.values(askableFor(asks, new Set(off), ['sales-head'], '2027-03-01').overThings?.map.things['customer']?.in ?? {}).filter((part) => 'paired' in part).length
  expect([pairedOf([]), pairedOf(['match/callers-and-accounts'])]).toEqual([1, 0])
})

test('the record names the matches that a question needed, each with the version of the map that it comes from', () => {
  const { asks } = askedBy(ACROSS)
  const question = { used: { links: [], numbers: [] }, tables: [], chosen: [] } as never
  expect(entriesOf(asks, question, [], ['callers-and-accounts'])).toEqual([{ entry: 'match/callers-and-accounts', title: 'Callers and accounts', from: MATCH.company_map! }])
  expect(entriesOf(asks, question, [], [])).toEqual([])
})
