import { expect, test } from 'bun:test'
import { CSV_COLUMNS, registryCsv } from '../csv.ts'

/** The columns of the file as it was on 30 December 2026. */
const BEFORE = ['Agent', 'File name', 'Kind', 'Project or platform', 'What it is for', 'Answers for it', 'Folder', 'Tags', 'What it may do', 'Model', 'Tools', 'State', 'Last release', 'Works in', 'Runs in 30 days', 'Failed in 30 days', 'Cost in 30 days (US$)', 'Used last', 'Asked last', 'Address', 'Data that it sees', 'Contract until']

test('a program that reads a column of the list by its place still finds it there: new columns stand behind the old ones', () => {
  const heads = registryCsv([], []).replace('\uFEFF', '').trim().split(',')
  expect(heads.slice(0, BEFORE.length)).toEqual(BEFORE)
  expect(heads).toHaveLength(CSV_COLUMNS.length)
  expect(new Set(heads).size).toBe(heads.length)
})

test('when an agent was last used is a time that a spreadsheet can sort, by the clock of whoever saves the list', () => {
  const agent = { id: 'refunds', title: 'Refunds', description: '', does: 'reads', model: null, tools: [], release: null, places: [], project: { id: 'p', title: 'Returns' } }
  const item = { kind: 'own', agent, owner: null, folder: null, tags: [], state: 'draft', use: null, sign: { askedAt: '2027-01-01T10:17:12.721Z' }, lastUsedAt: '2027-07-01T22:30:00.000Z', facts: null, madeAt: null, changedAt: null }
  const row = { item, notes: new Map() } as unknown as Parameters<typeof registryCsv>[0][number]
  const cells = (timeZone?: string) => registryCsv([row], [], { timeZone }).split('\r\n')[1]!.split(',')
  const [used, asked] = [CSV_COLUMNS.indexOf('lastUsed'), CSV_COLUMNS.indexOf('asked')]
  expect([cells('Europe/Berlin')[used], cells('Europe/Berlin')[asked]]).toEqual(['2027-07-02 00:30:00', '2027-01-01 11:17:12'])
  expect([cells()[used], cells()[asked]]).toEqual(['2027-07-01 22:30:00', '2027-01-01 10:17:12'])
})
