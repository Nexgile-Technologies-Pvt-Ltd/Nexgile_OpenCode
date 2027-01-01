/** The file of the people (SEE-5): its columns, its words, and what a name may not do in a spreadsheet. */
import { expect, test } from 'bun:test'
import { PEOPLE_COLUMNS, PEOPLE_USUAL_COLUMNS, PersonLine } from '@nexgile/platform-client'
import { useCsv } from '../../../../studio/all-runtimes/use-file.ts'
import { peopleColumnsAsked, peopleTable } from '../file.ts'

const at = '2026-12-01T09:30:00.000Z'
const member = PersonLine.parse({
  id: '0190a000-0000-7000-8000-000000000001', member: { userId: '0190a000-0000-7000-8000-000000000001', displayName: '=HYPERLINK("https://x.test")', email: 'ada@acme.test', role: 'editor', joinedAt: at, endsOn: '2027-01-31' },
  invitation: null, invitedBy: { userId: '0190a000-0000-7000-8000-000000000002', name: 'Owen "O"; Owner' }, signedIn: { state: 'on', on: '2026-12-30', by: 'single_sign_on' }, activeOn: '2026-12-31',
  numbers: { projects: 3, looksAfter: { agents: 1, sources: 2, documents: 0 }, tries: 12, releases: 0, answers: 5, tokens: 1_234_567, costUsd: '12.345678', tasks: 2, runs: 0 },
})
const invited = PersonLine.parse({
  id: '0190a000-0000-7000-8000-000000000003', member: null, invitedBy: null, signedIn: { state: 'never' }, activeOn: null, numbers: {},
  invitation: { id: '0190a000-0000-7000-8000-000000000003', email: 'new@acme.test', role: 'viewer', invitedBy: member.id, createdAt: at, expiresAt: at, expired: false },
})

test('every column has a place, an unknown one is refused, and without a choice the usual ones are there', () => {
  expect(peopleColumnsAsked(undefined)).toEqual(PEOPLE_USUAL_COLUMNS)
  expect(peopleColumnsAsked('cost,role,cost')).toEqual(['role', 'cost'])
  expect(peopleColumnsAsked('role,name')).toBeNull()
  expect(peopleColumnsAsked('constructor')).toBeNull()
  const { heads, rows } = peopleTable([member, invited], PEOPLE_COLUMNS, false)
  // looks after is three numbers in a file, and name, address and state stand first
  expect(heads).toHaveLength(PEOPLE_COLUMNS.length + 2 + 3)
  expect(new Set(heads).size).toBe(heads.length)
  for (const row of rows) expect(row).toHaveLength(heads.length)
})

test('a program reads names that never change, a person reads words, and an invited person has no numbers', () => {
  const columns = ['role', 'signed_in', 'looks_after', 'cost', 'way', 'ends'] as const
  const program = peopleTable([invited], columns, false)
  expect(program.heads).toEqual(['name', 'email', 'state', 'role', 'signed_in', 'agents', 'sources', 'documents', 'cost_usd', 'way', 'ends'])
  expect(program.rows).toEqual([[null, 'new@acme.test', 'invited', 'viewer', 'never', null, null, null, null, null, null]])
  const person = peopleTable([invited], columns, true)
  expect(person.heads.slice(0, 5)).toEqual(['Name', 'Email', 'State', 'Role', 'Last sign-in'])
  expect(person.rows[0]!.slice(0, 5)).toEqual([null, 'new@acme.test', 'Invited', 'Viewer', 'never'])
})

test('a name that begins like a formula stays text, and quotes and semicolons do not break a line', () => {
  const [, line] = useCsv(peopleTable([member], ['role', 'invited_by', 'tokens', 'cost'], false), 'semicolon').trimEnd().split('\r\n')
  expect(line).toBe(`"'=HYPERLINK(""https://x.test"")";ada@acme.test;member;editor;"Owen ""O""; Owner";1234567;"12,345678"`)
})
