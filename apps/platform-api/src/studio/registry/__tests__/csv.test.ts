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
