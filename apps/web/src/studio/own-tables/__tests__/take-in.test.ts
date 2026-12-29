/** The tables of a file become a part of a project (DAT-6): everything that the dialog makes passes the check of the package, and the same file again takes the place of its table. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { checkPackage } from '@nexgile/agent-spec/check'
import { rightOf } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { excelFile, formatted, type ExcelParts } from '@nexgile/file-readers/testing/excel-file'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { answerTableFile, THE_FILE, type HowMeant, type SeenTable } from '../table-file'
import { askersOf, howAsBefore, rolesIn, rowFiles, tableBefore, tablesFromFiles, takeIn, type ColumnUse, type SheetToTake, type TakeIn } from '../take-in'

setupI18n()
const { t } = i18n
const DAY = '2026-12-29'
const ZONE = 'Europe/Berlin'
const fixture = (name: string): PackageFiles => {
  const folder = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1', name)
  const all = (inside: string): string[] => readdirSync(inside).flatMap((one) => (statSync(join(inside, one)).isDirectory() ? all(join(inside, one)) : [join(inside, one)]))
  return new Map(all(folder).map((path) => [relative(folder, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]))
}
const [REFUND, TARGETS, FIGURES] = [fixture('refund'), fixture('targets'), fixture('figures')]
const modelOf = (files: PackageFiles) => readPackage(files).package.model
/** What the check says beside what it said before. */
const newFindings = (before: PackageFiles, after: PackageFiles) => {
  // a draft waits for somebody, and an agent of a workflow is asked by a program too
  const said = (files: PackageFiles) => checkPackage(files).findings.filter(({ code }) => code !== 'READ_NOT_APPROVED' && code !== 'START_WITHOUT_PERSON').map(({ severity, code, file, message }) => `${severity} ${code} ${file}: ${message}`)
  const known = new Set(said(before))
  return said(after).filter((one) => !known.has(one))
}

interface Given extends Partial<Pick<TakeIn, 'roles' | 'agents'>> { how?: Record<number, HowMeant>; uses?: Record<string, ColumnUse>; only?: number[]; asNew?: boolean }
/** The way of the dialog: look at the file, put what is there already in its place, look again, take in, and write the rows. */
function add(files: PackageFiles, name: string, content: string | ExcelParts, { roles = ['role:finance'], agents = [], how = {}, uses = {}, only, asNew = false }: Given = {}) {
  const bytes = new Map([[THE_FILE, typeof content === 'string' ? new TextEncoder().encode(content) : excelFile(content)]])
  const model = modelOf(files)
  const look = (with_: Record<number, HowMeant>) => {
    const answer = answerTableFile(bytes, { do: 'look', name, zone: ZONE, how: with_ })
    if (answer.do !== 'look') throw new Error(JSON.stringify(answer))
    return answer.sheets.filter(({ at }) => only?.includes(at) ?? true).map(({ at, sheet, ...found }) => { if (!found.ok) throw new Error(JSON.stringify(found.problem)); return { at, sheet, table: found.table } })
  }
  const all: Record<number, HowMeant> = { ...how }
  const first = look(all).map((one) => ({ ...one, before: asNew ? null : tableBefore(model, name, one.sheet) }))
  for (const { at, table, before } of first) if (before) all[at] = { ...howAsBefore(before, table.columns), ...how[at] }
  const sheets: Array<SheetToTake & { table: SeenTable }> = look(all).map((one, index) => ({ ...one, before: first[index]!.before, uses }))
  const taken = takeIn(t, { files, model }, { name, sheets, roles, agents, day: DAY })
  if (!taken.ok) throw new Error(JSON.stringify(taken))
  const written = answerTableFile(bytes, { do: 'write', name, zone: ZONE, sheets: taken.tables.map(({ at, names }) => ({ at, names, how: all[at] ?? {} })) })
  if (written.do !== 'write') throw new Error(JSON.stringify(written))
  const after = new Map(taken.files)
  for (const [index, { id }] of taken.tables.entries()) {
    const { set, gone } = rowFiles(files, id, written.texts[index]!)
    for (const { path, content: text } of set) after.set(path, new TextEncoder().encode(text))
    for (const path of gone) after.delete(path)
  }
  return { files: after, model: modelOf(after), objects: taken.objects, sheets }
}
const AGENT = Object.keys(modelOf(REFUND).agents)[0]!
const BOOK = (rows: number): ExcelParts => ({
  formats: ['dd.mm.yyyy', '0%', '#,##0.00 "€"'],
  sheets: [
    { name: 'Targets', rows: [['Country', 'Quarter', 'Target', 'New customers', 'Agreed on', 'Share'], ...Array.from({ length: rows }, (_, at) => [['DE', 'AT', 'CH'][at % 3]!, `2026-Q${1 + Math.floor(at / 3)}`, formatted(1000 + at / 2, 2), at, formatted(46_000 + at, 0), formatted(0.05, 1)])] },
    { name: 'Offices', rows: [['Country', 'City', 'Head of the office', 'Remarks'], ['DE', 'Hamburg', 'Mia Muster', 'ask first'], ['AT', 'Vienna', 'Ada Acme', null]] },
  ],
})

describe('a file with two sheets', () => {
  const { files, model, objects } = add(REFUND, 'Targets 2026.xlsx', BOOK(6), { agents: [AGENT] })

  test('becomes two objects, with what stands in each column and what agents may do with it', () => {
    expect(objects).toEqual(['targets-2026-targets', 'targets-2026-offices'])
    const { fields, ...target } = model.objects['targets-2026-targets']!
    expect(target).toMatchObject({
      title: 'Targets 2026: Targets', description: 'The rows of the sheet "Targets" of the file "Targets 2026.xlsx".', table: 'targets-2026-targets', key: ['country', 'quarter'], state: 'draft', valid: { from: DAY, until: null },
      questions: { connection: 'files', rows: [{ who: 'role:finance', all: true }] }, source: { kind: 'document', ref: 'Targets 2026.xlsx', place: 'sheet "Targets"' },
    })
    expect(fields).toEqual({
      country: { type: 'string', title: 'Country', agents_may: ['show', 'group', 'join'], examples: ['AT', 'CH', 'DE'] },
      quarter: { type: 'string', title: 'Quarter', agents_may: ['show', 'group', 'join'], examples: ['2026-Q1', '2026-Q2'] },
      target: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Target', agents_may: ['show', 'add_up'] },
      new_customers: { type: 'integer', title: 'New customers', agents_may: ['show', 'add_up'] },
      agreed_on: { type: 'string', format: 'date', title: 'Agreed on', agents_may: ['show', 'group'] },
      share: { type: 'string', format: 'decimal', title: 'Share', description: 'A part of one: 0.05 is 5 percent.', agents_may: ['show'] },
    })
    // who somebody is, and what people write, is closed until somebody opens it
    const { head_of_the_office: head, remarks } = model.objects['targets-2026-offices']!.fields
    expect([head, remarks]).toEqual([{ type: 'string', title: 'Head of the office', agents_may: ['show', 'group', 'join'] }, { type: 'string', nullable: true, title: 'Remarks', agents_may: 'never' }])
  })

  test('is asked by the agent that was chosen, and by no other one', () => {
    expect(model.connections!.connections.files).toEqual({ kind: 'tables', title: 'Tables from files', access: 'itself' })
    expect(model.reads['ask-tables']).toMatchObject({ connection: 'files', call: { question: objects, limit: 1000 }, state: 'draft' })
    expect(model.agents[AGENT]!.tools).toContain('read:ask-tables')
    expect(askersOf(model).map(({ id }) => id)).toEqual([AGENT])
    expect(rightOf(files, { part: 'agents', id: AGENT }, 'ask-tables')).toBe('allowed')
    expect(tablesFromFiles(model).map(({ id }) => id)).toEqual(['targets-2026-offices', 'targets-2026-targets'])
  })

  test('and the package is right', () => expect(newFindings(REFUND, files)).toEqual([]))

  test('a third table later comes to the same read, and a second agent gets it', () => {
    const agents = Object.keys(model.agents)
    const { model: later } = add(files, 'Prices.csv', 'Part;Price (EUR)\nA1;1,50\nA2;2,50\n', { agents })
    expect(later.reads['ask-tables']!.call).toMatchObject({ question: [...objects, 'prices'] })
    expect(Object.keys(later.reads).length).toBe(Object.keys(model.reads).length)
    expect(askersOf(later).map(({ id }) => id).sort()).toEqual([...agents].sort())
    expect(later.objects.prices).toMatchObject({ title: 'Prices', key: ['part'], fields: { price_eur: { currency: 'EUR', agents_may: ['show'] } } })
    expect(later.objects.prices!.source).toEqual({ kind: 'document', ref: 'Prices.csv' })
  })
})

test('whoever talks with the agent and sees the rows may ask for them: an agent does only what the person behind it may do too', () => {
  const may = (files: PackageFiles, role: string) => rightOf(files, { part: 'roles', id: role }, 'ask-tables')
  const csv = 'Country,Target\nDE,1\nAT,2\n'
  const { files } = add(FIGURES, 'targets.csv', csv, { agents: ['figures'], roles: ['role:finance-lead', 'role:care'] })
  expect(rightOf(files, { part: 'agents', id: 'figures' }, 'ask-tables')).toBe('allowed')
  expect(['finance-lead', 'care', 'sales-at'].map((role) => may(files, role))).toEqual(['allowed', 'allowed', 'nobody'])
  expect(newFindings(FIGURES, files)).toEqual([])
  // nobody else gets it from another file, and the new rows of the same one change no right
  const policies = (all: PackageFiles) => new TextDecoder().decode(all.get('policies/figures.cedar'))
  expect(policies(add(files, 'targets.csv', 'Country,Target\nCH,1\n', { agents: ['figures'], roles: ['role:sales-at'] }).files)).toBe(policies(files))
  const more = add(files, 'offices.csv', 'City,People\nKiel,4\n', { agents: ['figures'], roles: ['role:sales-at', 'role:care'] }).files
  expect(policies(more).match(/principal in Role::"care",\n {2}action == Action::"ask-tables"/g)).toHaveLength(1)
  expect(may(more, 'sales-at')).toBe('allowed')
})

test('nothing asks a table when no agent was chosen, and nobody sees a row when no role was', () => {
  const { model, files } = add(REFUND, 'prices.csv', 'Part,Pieces\nA1,1\nA2,2\n', { roles: [] })
  expect([Object.keys(model.reads).length - Object.keys(modelOf(REFUND).reads).length, model.objects.prices!.questions!.rows]).toEqual([0, []])
  expect(newFindings(REFUND, files).some((one) => one.includes('TABLE_ANSWERS_NOTHING'))).toBe(true)
})

test('what somebody said about a column in the dialog holds: a person, closed, or asked about in spite of its name', () => {
  const { model } = add(REFUND, 'a.csv', 'Contact person,City,Pieces\nMia,Berlin,1\nAda,Bonn,2\n', { uses: { A: 'asked', B: 'person', C: 'closed' } })
  const { contact_person: who, city, pieces } = model.objects.a!.fields
  expect([who, city, pieces]).toEqual([{ type: 'string', title: 'Contact person', agents_may: ['show', 'group', 'join'] }, { type: 'string', title: 'City', personal: true, agents_may: 'never' }, { type: 'integer', title: 'Pieces', agents_may: 'never' }])
  expect(add(REFUND, 'a.csv', 'Contact person,City\nMia,Berlin\n').model.objects.a!.fields.contact_person).toMatchObject({ personal: true, agents_may: 'never' })
})

describe('odd files', () => {
  const right = (name: string, content: string | ExcelParts, given: Given = {}) => {
    const done = add(REFUND, name, content, { agents: [AGENT], ...given })
    expect(newFindings(REFUND, done.files)).toEqual([])
    return done.model.objects[done.objects[0]!]!
  }
  test('two columns with one name, and one without', () => {
    expect(Object.entries(right('a.csv', 'Amount,amount,,Amount\n1,2,x,4\n2,3,y,5\n').fields).map(([name, { title }]) => [name, title])).toEqual([['amount', 'Amount'], ['amount_2', 'amount (2)'], ['column_c', 'Column C'], ['amount_3', 'Amount (3)']])
  })
  test('names in other scripts, with signs of Markdown, of YAML and of a formula, and one that changes the direction', () => {
    const { fields } = right('Übersicht: "Süd" #1 & 配送.csv', '=cmd|\' /C calc\'!A0,"a: b # c",配送,"\u202Eabc","---",@{x}\n1,2,x,y,z,w\n')
    expect(Object.keys(fields).length).toBe(6)
  })
  test('names that a query cannot say', () => expect(Object.keys(right('2026.csv', 'order,2025,select,date\n1,2,x,2026-01-01\n').fields)).toEqual(['order', 'c_2025', 'select_value', 'date']))
  test('a table without a key', () => expect(right('a.csv', 'A,B\nx,\nx,\n').key).toEqual([]))
  test('a sheet with a very long name, and two files whose names say the same', () => {
    const { files } = add(REFUND, 'Prices.csv', 'A\n1\n')
    const { objects, model } = add(files, 'prices!.csv', 'A\n1\n')
    expect([objects, model.objects[objects[0]!]!.title]).toEqual([['prices-2'], 'prices!'])
    expect(right(`${'long '.repeat(60)}.xlsx`, { sheets: [{ name: 'S', rows: [['A'], [1]] }] }).title.length).toBeLessThan(200)
  })
  test('200 columns', () => expect(Object.keys(right('wide.csv', `${Array.from({ length: 200 }, (_, at) => `Column ${at}`).join(',')}\n${Array.from({ length: 200 }, (_, at) => at).join(',')}\n`).fields).length).toBe(200))
})

describe('the same file again', () => {
  test('takes the place of its table, and what a person said about it stays', () => {
    const before = modelOf(TARGETS)
    const { files, model, objects } = add(TARGETS, 'offices.csv', 'country,city,people,head\nDE,Kiel,4,Mia\nFR,Paris,7,Ada\n')
    expect(objects).toEqual(['office'])
    expect(model.objects.office).toEqual(before.objects.office!)
    expect(new TextDecoder().decode(files.get('tables/offices.csv'))).toBe('country,city,people,head\nDE,Kiel,4,Mia\nFR,Paris,7,Ada\n')
    expect(model.reads).toEqual(before.reads)
    expect(newFindings(TARGETS, files)).toEqual([])
  })
  test('with one column more and one with gaps, only these are new', () => {
    const { model, files } = add(TARGETS, 'offices.csv', 'city,country,people,head,Opened on\nKiel,DE,4,,2026-01-02\nParis,FR,,Ada,2026-01-03\n')
    const old = modelOf(TARGETS).objects.office!
    expect(model.objects.office!.fields).toEqual({ ...old.fields, people: { ...old.fields.people!, nullable: true } as never, head: { ...old.fields.head!, nullable: true } as never, opened_on: { type: 'string', format: 'date', title: 'Opened on', agents_may: ['show', 'group'] } })
    expect(newFindings(TARGETS, files)).toEqual([])
  })
  test('keeps the kind of a column, also when its values look like another one', () => {
    const { model } = add(REFUND, 'codes.csv', 'Code,Name\nA1,one\nA2,two\n')
    const again = add(add(REFUND, 'codes.csv', 'Code,Name\nA1,one\nA2,two\n').files, 'codes.csv', 'Code,Name\n17,three\n18,four\n')
    expect(again.model.objects.codes!.fields).toEqual(model.objects.codes!.fields)
  })
  test('of a workbook finds the table of each sheet by its name', () => {
    const { files } = add(REFUND, 'Targets 2026.xlsx', BOOK(6))
    const again = add(files, 'Targets 2026.xlsx', BOOK(3))
    expect([again.objects, tablesFromFiles(again.model).length]).toEqual([['targets-2026-targets', 'targets-2026-offices'], 2])
    expect(tableBefore(modelOf(TARGETS), 'Targets 2026.xlsx', 'Targets')!.id).toBe('target')
    expect(tableBefore(modelOf(TARGETS), 'Targets 2026.xlsx', 'Other')).toBeNull()
    expect(tableBefore(modelOf(TARGETS), 'Targets 2027.xlsx', 'Targets')).toBeNull()
  })
  test('can be added as another table', () => {
    const { objects, model } = add(TARGETS, 'offices.csv', 'country,city\nDE,Kiel\n', { asNew: true })
    expect(objects).toEqual(['offices-2'])
    expect(model.objects['offices-2']!.title).toBe('offices (2)')
  })
  test('with fewer rows leaves no file of the longer one', () => {
    const files = new Map([...TARGETS, ['tables/offices.2.csv', new TextEncoder().encode('country,city,people,head\nFR,Paris,7,Ada\n')] as const])
    expect(add(files, 'offices.csv', 'country,city,people,head\nDE,Kiel,4,Mia\n').files.has('tables/offices.2.csv')).toBe(false)
  })
  test('says which column is gone', async () => {
    const { fieldsIn } = await import('../take-in')
    expect(fieldsIn(modelOf(TARGETS).objects.target!, [{ letter: 'A', name: 'country', heading: 'Country' }]).missing).toEqual(['Quarter', 'Target amount', 'New customers', 'Agreed on', 'Is final'])
  })
})

test('the roles to choose from are those of the people who talk with the agents, and those of the tables', () => {
  expect(rolesIn(modelOf(TARGETS))).toEqual(['role:finance-lead', 'role:sales-de'])
})
