/** `map check --results`: the file for a project of Studio (#1460). What Studio does with it: apps/platform-api/src/studio/ontology/__tests__/studio-map-checks.integration.ts. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resultsFile, type ResultsFile } from '@nexgile/agent-ontology/checks'
import { typeInto } from './terminal.ts'

const root = mkdtempSync(join(tmpdir(), 'map results '))
const folder = join(root, 'refund')
const HEAD = 'customerId,paidBy,amount,total,refunded,currency,status,allowed\n'
const row = (id: string, status: string, allowed: string) => `${id},${id},20.00,20.00,0.00,EUR,${status},${allowed}\n`
beforeEach(() => {
  for (const name of ['refund', 'results.json', 'other', 'past.csv']) rmSync(join(root, name), { recursive: true, force: true })
  cpSync(join(import.meta.dir, '../../../../agent-runtime/examples/refund'), folder, { recursive: true })
  // people said yes to one that the rule refuses
  writeFileSync(join(root, 'past.csv'), `${HEAD}${row('c-4711', 'paid', 'yes').repeat(9)}${row('c-4712', 'open', 'yes').repeat(4)}`)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
const check = (...args: string[]) => typeInto(root, ['map', 'check', 'refund', '--cases', 'past.csv', ...args], [])
const results = (): ResultsFile => JSON.parse(readFileSync(join(root, 'results.json'), 'utf8')) as ResultsFile
const decisions = () => results().entries[0]!.results.find(({ name }) => name === 'decisions')!.note!

test('has each entry of this call with the digest of what was checked, and is written although a check has failed', async () => {
  const before = Date.now()
  const { exit, out } = await check('--results', 'results.json', '--json')
  expect(exit).toBe(1)
  expect(JSON.parse(out)).toMatchObject({ failed: 1, results: 'results.json' })
  const { format, from, at, entries } = results()
  expect([format, from, entries.length]).toEqual(['nexgile.map-checks/1', 'map-check', 1])
  expect(Date.parse(at)).toBeGreaterThanOrEqual(before)
  const kept = (JSON.parse(readFileSync(join(folder, '.nexgile-map.json'), 'utf8')) as { entries: { content: { id: string }; checks?: { digest: string } }[] }).entries.find(({ content }) => content.id === 'refund-allowed')!
  expect(entries[0]).toMatchObject({ kind: 'rule', id: 'refund-allowed', digest: kept.checks!.digest, results: [{ name: 'rule', outcome: 'passed' }, { name: 'cases', outcome: 'passed' }, { name: 'decisions', outcome: 'failed' }, { name: 'other rules' }] })
})

test('holds no value of a row, unless somebody says so, and then the package has them too', async () => {
  await check('--results', 'results.json')
  expect(decisions()).not.toMatch(/ was yes/)
  expect(readFileSync(join(root, 'results.json'), 'utf8')).not.toContain('471')
  expect(readFileSync(join(folder, '.nexgile-map.json'), 'utf8')).not.toMatch(/ was yes/)
  // its own file is written again
  await check('--results', 'results.json', '--with-examples')
  expect(decisions()).toContain('"allowed" was yes, and the rule says no')
  expect(readFileSync(join(folder, '.nexgile-map.json'), 'utf8')).toContain(' was yes')
  // and without the file the examples stay beside the data, as before
  expect((await check()).out).toContain(' was yes')
})

describe('nothing is checked, and nothing is written', () => {
  test('over a file that this command has not written', async () => {
    writeFileSync(join(root, 'results.json'), '{ "mine": true }')
    expect(await check('--results', 'results.json')).toMatchObject({ exit: 1, out: '', error: expect.stringContaining('results.json is there, and this command has not written it. Choose another place, or delete the file.') })
    expect(readFileSync(join(root, 'results.json'), 'utf8')).toBe('{ "mine": true }')
    expect(existsSync(join(folder, '.nexgile-map.json'))).toBe(false)
  })
  test('to a place inside the package, where it would become a part of a release', async () => {
    expect(await check('--results', 'refund/results.json')).toMatchObject({ exit: 2, out: '' })
    expect(existsSync(join(folder, 'results.json'))).toBe(false)
    expect((await check('--results', 'refund/.nexgile/results.json')).exit).toBe(1)
    expect(existsSync(join(folder, '.nexgile/results.json'))).toBe(true)
  })
  test('to a folder', async () => {
    mkdirSync(join(root, 'other'))
    expect((await check('--results', 'other')).exit).not.toBe(0)
    expect(existsSync(join(folder, '.nexgile-map.json'))).toBe(false)
  })
  test('with options that do not go together', async () => {
    expect(await check('--with-examples')).toMatchObject({ exit: 2, error: expect.stringContaining('--with-examples belongs to --results.') })
    expect(await check('--results', 'results.json', '--with-examples', '--without-examples')).toMatchObject({ exit: 2, error: expect.stringContaining('do not go together') })
    expect(existsSync(join(root, 'results.json'))).toBe(false)
  })
})

test('a note that is longer than Studio takes is cut, and one that is not stays', () => {
  const file = resultsFile(new Map([['read/list', { digest: 'x', results: [{ name: 'answer', outcome: 'failed' as const, note: 'a'.repeat(5_000) }, { name: 'read', outcome: 'passed' as const, note: 'b'.repeat(2_000) }] }]]), 'map-check', '2026-12-25T00:00:00.000Z')
  expect(file.entries[0]).toMatchObject({ kind: 'read', id: 'list', results: [{ note: `${'a'.repeat(1_999)}…` }, { note: 'b'.repeat(2_000) }] })
})
