/** What stands in a file with the rows of the runs (SEE-2, #2195). The files of real runs are in `src/__tests__/run-files.integration.ts`. */
import { describe, expect, test } from 'bun:test'
import type { ShownRow } from '../../routes/run-rows.ts'
import { COLUMN_IDS, type Column, columnsFor, USUAL_COLUMNS } from '../columns.ts'
import { fileColumns, type FileForm, fileLines } from '../file-lines.ts'

const at = new Date('2026-07-01T22:30:05.250Z')
const run: ShownRow['run'] = {
  id: 'run-1', caseKey: 'INV-1', subject: null, package: 'refunds', workflow: 'refund', state: 'waiting', startedBy: { kind: 'person', id: 'ada', name: 'Ada' }, isTest: false, createdAt: at, endedAt: null, deadlineAt: null, waitsFor: [], door: null,
}
const row: ShownRow = {
  id: 'run-1', caseId: 'case-1', run, conversation: null, runs: 1, of: 1, errors: 0, firstAt: at, lastAt: at,
  numbers: { worked: 1_500, waited: 0, first_word: null, tokens: 1_200, tokens_in: 1_000, tokens_cached: 10, tokens_out: 200, tokens_thinking: null, tool_calls: 2 },
  costUsd: '0.0125', savedUsd: '-0.5', score: 11 / 3, severity: 'high', marks: { good: 1, bad: 2 }, untold: ['tokens_thinking'], packages: [{ id: 'refunds', title: 'Refunds, all of them' }], workflows: [{ package: 'refunds', id: 'refund', title: 'Book "a" refund' }],
  versions: [{ package: 'refunds', version: '1.2.0' }], agents: [{ package: 'refunds', id: 'clerk', title: null }], tools: [{ package: 'refunds', id: 'pay', title: 'Pay', tookMs: 900 }, { package: 'refunds', id: 'read', title: 'Read', tookMs: 40 }], models: ['own/large'], errorCodes: [],
  startedBy: [{ kind: 'person', id: 'ada', name: 'Ada' }, { kind: 'schedule', id: 'daily', name: null }], people: [{ id: 'bo', name: null }], tags: ['late', 'a, b'], costCentres: [{ id: '10.12', title: null }],
  isAgain: false, choices: [{ package: 'refunds', name: 'ledger', nameTitle: null, key: 'de', title: null }, { package: 'refunds', name: 'supplier', nameTitle: 'Supplier', key: 'south', title: 'South, warm' }], channels: ['slack'], languages: ['de'], files: 3,
}
const form = (more: Partial<FileForm> = {}): FileForm => ({ columns: ['name'], format: 'csv', language: null, separator: null, timeZone: 'Europe/Berlin', ...more })
const all = COLUMN_IDS as Column[]

describe('for a program', () => {
  test('the names of the columns are these, and do not change', () => {
    expect(fileColumns(all).join(' ')).toBe(
      'id name state begun_at last_at ended_at runs runs_in_all errors workflow workflow_title package package_title version agents agents_title models tools tools_title tool_calls worked_ms waited_ms first_word_ms cost_usd saved_usd tokens tokens_in tokens_cached tokens_out tokens_thinking score marks_good marks_bad severity error started_by started_by_name person person_name tags cost_centre cost_centre_title choices choices_title channel language files case case_id conversation at_least',
    )
  })

  test('a line of JSON has numbers as numbers, money as it is written, lists as lists, and null for what nobody knows', () => {
    const { head, line } = fileLines(form({ columns: all, format: 'jsonl', language: 'de' }))
    expect(head).toBe('')
    expect(line(row).endsWith('}\n')).toBe(true)
    expect(JSON.parse(line(row))).toEqual({
      id: 'run-1', name: 'INV-1', state: 'waiting', begun_at: at.toISOString(), last_at: at.toISOString(), ended_at: null, runs: 1, runs_in_all: 1, errors: 0, workflow: ['refund'], workflow_title: ['Book "a" refund'], package: ['refunds'], package_title: ['Refunds, all of them'],
      version: ['1.2.0'], agents: ['clerk'], agents_title: ['clerk'], models: ['own/large'], tools: ['pay', 'read'], tools_title: ['Pay', 'Read'], tool_calls: 2, worked_ms: 1_500, waited_ms: 0, first_word_ms: null, cost_usd: '0.0125', saved_usd: '-0.5',
      tokens: 1_200, tokens_in: 1_000, tokens_cached: 10, tokens_out: 200, tokens_thinking: null, score: '3.6667', marks_good: 1, marks_bad: 2, severity: 'high', error: [], started_by: ['person:ada', 'schedule:daily'], started_by_name: ['Ada', 'daily'], person: ['bo'], person_name: ['bo'],
      tags: ['late', 'a, b'], cost_centre: ['10.12'], cost_centre_title: ['10.12'], choices: ['ledger=de', 'supplier=south'], choices_title: ['de', 'South, warm'], channel: ['slack'], language: ['de'], files: 3, case: 'INV-1', case_id: 'case-1', conversation: null, at_least: ['tokens_thinking'],
    })
  })

  test('a line with commas keeps them apart from those of a text, several values with the end of a line, and times in UTC', () => {
    const { head, line } = fileLines(form({ columns: ['begun', 'tags', 'agent', 'saved'] }))
    expect(head).toBe('id,begun_at,tags,workflow,workflow_title,saved_usd,at_least\r\n')
    expect(line(row)).toBe('run-1,2026-07-01T22:30:05.250Z,"late\na, b",refund,"Book ""a"" refund",-0.5,\r\n')
  })
})

describe('for a person', () => {
  test('the times are those of the area, seconds have a comma in German, and nothing becomes a day or a formula', () => {
    const { head, line } = fileLines(form({ columns: ['begun', 'worked', 'cost', 'cost_centre', 'state', 'started_by', 'tokens_thinking', 'version'], language: 'de' }))
    expect(head).toBe('\ufeffNummer;Begonnen;Gearbeitet, in Sekunden;Kosten in USD;Kostenstelle;Zustand;Gestartet von;Davon zum Nachdenken;Version;Mindestens, denn nicht jeder Lauf hat es gemeldet\r\n')
    expect(line(row)).toBe("run-1;2026-07-02 00:30:05;1,5;0,0125;'10.12;Wartet;Ada, Ein Zeitplan;;'1.2.0;Davon zum Nachdenken\r\n")
    expect(fileLines(form({ columns: ['choices'], language: 'de' })).line(row)).toBe('run-1;ledger: de, Supplier: South, warm\r\n')
    const english = fileLines(form({ columns: ['begun', 'worked', 'cost_centre', 'started_by'], language: 'en' }))
    expect(english.line(row)).toBe('run-1,2026-07-02 00:30:05,1.5,10.12,"Ada, A schedule",\r\n')
  })

  test.each(['=1+1', '+49 30 1', '-1', '@SUM(A1)', '\t=1', "'=1"])('a case that is called %p is a text in every spreadsheet', (name) => {
    const cell = fileLines(form({ language: 'en' })).line({ ...row, run: { ...run, caseKey: name } }).slice('run-1,'.length, -2)
    expect(cell.replace(/^"/, '').startsWith("'")).toBe(true)
  })

  test('a conversation is called as its person calls it, and for others as its agent. A run that it has started has its own name', () => {
    const talk = { id: 'c1', package: 'refunds', agent: 'clerk', agentTitle: 'Clerk', title: 'My invoice', person: null, isMine: true }
    const name = (more: Partial<ShownRow>) => fileLines(form({ columns: ['name', 'conversation'], language: 'en' })).line({ ...row, ...more })
    expect(name({ conversation: talk })).toBe('run-1,My invoice,My invoice\r\n')
    expect(name({ conversation: { ...talk, title: null, isMine: false } })).toBe('run-1,Clerk,c1\r\n')
    expect(name({ conversation: talk, run: { ...run, subject: 'INV-7' } })).toBe('run-1,INV-7,My invoice\r\n')
  })
})

test('every kind of row has its usual columns among those that it can show', () => {
  const auditor = { kind: 'access_key', id: 'k', area: 'finance', role: 'auditor' } as unknown as Parameters<typeof columnsFor>[0]
  for (const by of ['run', 'conversation', 'case'] as const) expect(USUAL_COLUMNS[by].filter((id) => !columnsFor(auditor, 'finance', by).includes(id))).toEqual([])
})

test.each(['en', 'de'] as const)('a state is called as the Console calls it: %s', async (language) => {
  const texts = (await Bun.file(new URL(`../../../../agent-console/src/i18n/locales/${language}.json`, import.meta.url)).json()) as Record<string, string>
  const { line } = fileLines(form({ columns: ['state'], language, separator: 'comma' }))
  for (const state of ['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue'] as const) expect(line({ ...row, run: { ...run, state } })).toBe(`run-1,${texts[`runs.state.${state}`]}\r\n`)
})
