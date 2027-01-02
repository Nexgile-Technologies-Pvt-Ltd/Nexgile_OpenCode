/** The programs of the ready skills, started as the sealed box starts them: in the folder of the skill, with Python and nothing that has to be installed. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { contentOfReadySkill, READY_SKILLS, type ReadySkillId } from '../index.ts'

const python = Bun.which('python3')
const withPython = test.skipIf(python === null)
let place = ''
beforeAll(async () => {
  place = mkdtempSync(join(tmpdir(), 'ready-skills-'))
  for (const { id, programs } of READY_SKILLS.filter((skill) => skill.programs.length > 0)) {
    const { files } = await contentOfReadySkill(id)
    for (const path of programs) {
      mkdirSync(dirname(join(place, id, path)), { recursive: true })
      writeFileSync(join(place, id, path), files.en[path]!)
    }
  }
})
afterAll(() => rmSync(place, { recursive: true, force: true }))

function run(id: ReadySkillId, { input = '', files = {}, args = [] }: { input?: string | object; files?: Record<string, string>; args?: string[] }) {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(place, id, name), text)
  const [program] = READY_SKILLS.find((skill) => skill.id === id)!.programs
  const done = Bun.spawnSync([python!, program!, ...args], { cwd: join(place, id), stdin: new TextEncoder().encode(typeof input === 'string' ? input : JSON.stringify(input)), env: { PYTHONIOENCODING: 'utf-8' } })
  return { code: done.exitCode, lines: done.stdout.toString().trimEnd().split(/\r?\n/), trouble: done.stderr.toString().trim() }
}

test('ten skills have a program, and each has one test here', () => {
  expect(READY_SKILLS.filter(({ programs }) => programs.length > 0).map(({ id, programs }) => [id, ...programs])).toEqual([
    ['reading-invoices', 'scripts/check_sums.py'], ['excel-files', 'scripts/add_up.py'], ['comparing-offers', 'scripts/compare.py'], ['plain-language', 'scripts/measure.py'], ['rule-tables', 'scripts/check_table.py'],
    ['tables-from-texts', 'scripts/check_rows.py'], ['translation', 'scripts/check_terms.py'], ['travel-costs', 'scripts/check_costs.py'], ['checking-data', 'scripts/check_data.py'], ['planning-a-project', 'scripts/dates.py'],
  ])
})

withPython('they need nothing but what comes with Python, and say what they want when they get nothing', async () => {
  for (const { id, programs } of READY_SKILLS.filter((skill) => skill.programs.length > 0)) {
    const { files } = await contentOfReadySkill(id)
    const loads = [...files.en[programs[0]!]!.matchAll(/^(?:import|from) (\w+)/gm)].map(([, name]) => name!)
    expect(loads.filter((name) => !['argparse', 'collections', 'csv', 'datetime', 'decimal', 'io', 'itertools', 'json', 're', 'sys'].includes(name))).toEqual([])
    const { code, trouble } = run(id, {})
    expect({ id, code: code > 0, trouble: trouble.length > 0 && !trouble.includes('Traceback') }).toEqual({ id, code: true, trouble: true })
  }
})

describe('the sums of an invoice', () => {
  const invoice = { lines: [{ name: 'Chair', quantity: '4', price: '180.00', amount: '720.00', rate: '20' }], net: '720.00', tax: [{ rate: '20', net: '720.00', amount: '144.00' }], total: '864.00' }
  withPython('are right', () => {
    const { code, lines } = run('reading-invoices', { input: invoice })
    expect([code, lines.filter((line) => !line.startsWith('OK'))]).toEqual([0, lines.filter((line) => line.startsWith('NOT CHECKED'))])
  })
  withPython('are wrong', () => {
    expect(run('reading-invoices', { input: { ...invoice, total: '884.00' } }).lines.filter((line) => line.startsWith('WRONG'))).toHaveLength(1)
  })
})

describe('a table is added up', () => {
  withPython('by a column, with a comma for the decimals', () => {
    const { lines } = run('excel-files', { input: 'Monat;Umsatz\nJan;1.200,50\nJan;99,50\nFeb;300,00\nSumme;1.600,00\n', args: ['--by', 'Monat', '--decimal', 'comma'] })
    const text = lines.join('\n')
    expect(text).toContain('1300')
    expect(text).toContain('300')
  })
})

withPython('offers are compared by what they cost altogether', () => {
  const { code, lines } = run('comparing-offers', { input: { quantity: '800', offers: [{ supplier: 'South', price: '0.90' }, { supplier: 'North', price: '0.95', steps: [{ from: '500', price: '0.80' }], costs: [{ what: 'freight', amount: '45' }] }] } })
  const text = lines.join('\n')
  expect(code).toBe(0)
  expect(text.indexOf('North')).toBeLessThan(text.indexOf('South'))
  expect(text).toContain('685.00')
  expect(text).toContain('720.00')
})

withPython('a long sentence is named, a short text is not', () => {
  const long = `We ${'really '.repeat(30)}want this.`
  expect(run('plain-language', { input: long }).lines.join('\n')).not.toBe(run('plain-language', { input: 'We want this. You pay on Monday.' }).lines.join('\n'))
  expect(run('plain-language', { input: long }).lines.join('\n')).toContain('33')
})

describe('a table of rules', () => {
  const inputs = { amount: 'number', kind: ['software', 'other'] }
  withPython('has a gap', () => {
    const { lines } = run('rule-tables', { input: { inputs, lines: [{ amount: '< 500', kind: '-', result: 'nobody' }, { amount: '> 500', kind: '-', result: 'team lead' }] } })
    expect(lines).toEqual(['2 lines, 10 combinations tried', '2 without an answer:', '  amount 500, kind software', '  amount 500, kind other', '0 groups of lines with different answers for one case'])
  })
  withPython('is complete', () => {
    expect(run('rule-tables', { input: { inputs, lines: [{ amount: '<= 500', kind: '-', result: 'nobody' }, { amount: '> 500', kind: '-', result: 'team lead' }] } }).lines.slice(1)).toEqual(['0 without an answer', '0 groups of lines with different answers for one case'])
  })
})

describe('the rows of a table', () => {
  withPython('have mixed forms', () => {
    const { lines } = run('tables-from-texts', { input: 'Mail,Day,Amount,City\n1,2027-03-12,12.5,Leeds\n2,13.03.2027,7,leeds\n3,,-,York\n3,,-,York\n' })
    expect(lines).toEqual([
      '4 rows, 4 columns', '1 rows stand there more than once, such as: 3, , -, York', 'Mail: 0 empty', 'Day: 2 empty, LOOK, different forms: day 2027-03-12 (1), day 12.03.2027 (1)',
      'Amount: 0 empty, LOOK, different forms: a word for nothing (2), number 1234.5 (1), number (1)', 'City: 0 empty', '  LOOK, written in two ways: Leeds and leeds', 'Look at what is named above.',
    ])
  })
  withPython('are all right', () => { expect(run('tables-from-texts', { input: 'A;B\n1;x\n2;y\n' }).lines.at(-1)).toBe('All columns have one form.') })
})

describe('a translation', () => {
  const original = 'Your order of 1,234.50 EUR from 12 May 2027. See {name}, ask@example.com.\n'
  const compare = (translation: string) => run('translation', { files: { 'original.txt': original, 'translation.txt': translation, 'terms.csv': 'order,Bestellung\n' }, args: ['original.txt', 'translation.txt', '--terms', 'terms.csv'] }).lines
  withPython('holds all numbers, places and terms', () => { expect(compare('Ihre Bestellung über 1.234,50 EUR vom 12. Mai 2027. Siehe {name}, ask@example.com.\n')).toEqual(['Nothing to look at.']) })
  withPython('has lost some', () => {
    expect(compare('Ihr Auftrag über 1.234,50 EUR vom 13. Mai 2027. Siehe {Name}, ask@example.com.\n')).toEqual([
      'LOOK  the number 12 is missing', 'LOOK  the number 13 is new', 'LOOK  place to fill in: {name} is missing', 'LOOK  place to fill in: {Name} is new', 'LOOK  "order" stands there 1 times, "Bestellung" 0 times', '5 places to look at.',
    ])
  })
})

withPython('travel costs are held against the limits', () => {
  const costs = [
    { day: '2027-05-03', kind: 'hotel', what: 'Hotel Mill', amount: '260.00', count: 2, receipt: true, currency: 'EUR' }, { day: '2027-05-04', kind: 'meal', what: 'Meals', amount: '28', currency: 'EUR' },
    { day: '2027-05-04', kind: 'taxi', what: 'Taxi', amount: '24', receipt: false, currency: 'EUR' }, { day: '2027-05-04', kind: 'taxi', what: 'taxi', amount: '24.00', receipt: false, currency: 'EUR' }, { day: '2027-05-09', kind: 'hotel', what: 'Inn', amount: '100', currency: 'NOK' },
  ]
  expect(run('travel-costs', { input: { limits: { hotel: { limit: '120.00', by: 'night', currency: 'EUR' }, meal: { limit: '28.00', by: 'day' } }, from: '2027-05-03', to: '2027-05-05', costs } }).lines).toEqual([
    'Line 1: 2027-05-03 Hotel Mill, 260.00 EUR. Fits the limit: 240.00. LOOK: 20.00 above the limit of 240.00 (2 x 120.00 for each night)', 'Line 2: 2027-05-04 Meals, 28.00 EUR. Fits',
    'Line 3: 2027-05-04 Taxi, 24.00 EUR. LOOK: no limit for "taxi" was given; no receipt', 'Line 4: 2027-05-04 taxi, 24.00 EUR. LOOK: no limit for "taxi" was given; no receipt; the same as line 3',
    'Line 5: 2027-05-09 Inn, 100.00 NOK. LOOK: the limit is in EUR, so it was not compared; the day 2027-05-09 is not within 2027-05-03 to 2027-05-05', 'Together 336.00 EUR: 28.00 without a remark, 308.00 to look at', 'Together 100.00 NOK: 0 without a remark, 100.00 to look at',
  ])
})

withPython('data are looked at', () => {
  const list = 'No,Name,Day,Amount\n1,Ann ,2027-01-02,10\n2,Bob,2027-02-30,12\n2,Bea,2031-01-01,11\n4,MÃ¼ller,03.01.2027,9000\n5,,2027-01-05,10\n6,x,2027-01-06,12\n7,Kai,2027-01-07,13\n8,Kim,2027-01-08,-5\n8,Kim,2027-01-08,-5\n'
  const { lines } = run('checking-data', { files: { 'list.csv': list }, args: ['list.csv', '--key', 'No', '--today', '2027-05-01'] })
  expect(lines).toEqual([
    '9 rows, 4 columns', 'LOOK  the same in every cell: rows 9, 10', 'No: 9 filled, 7 different', '  LOOK  there more than once: 2 in rows 3, 4', '  LOOK  there more than once: 8 in rows 9, 10', 'Name: 8 filled, 7 different', '  LOOK  empty: 1, rows 6',
    '  LOOK  a word for nothing: 1, rows 7', '  LOOK  spaces at the ends: 1, rows 2', '  LOOK  damaged signs: 1, rows 5', 'Day: 9 filled, 8 different', '  LOOK  a day that does not exist: 1, rows 3', '  LOOK  a day after 2027-05-01: 1, rows 4',
    '  LOOK  another form than most: 1, rows 5', 'Amount: 9 filled, 6 different', '  LOOK  far away from the other numbers: 3, rows 5, 9, 10', '  LOOK  below zero: 2, rows 9, 10',
  ])
  expect(run('checking-data', { files: { 'list.csv': list }, args: ['list.csv', '--key', 'Number'] }).trouble).toBe('There is no column "Number". The columns are: No, Name, Day, Amount')
})

describe('the days of a plan', () => {
  const steps = [{ id: 'A', days: 3 }, { id: 'B', days: 5, after: ['A'] }, { id: 'C', days: 15, after: ['A'], calendar: true }, { id: 'D', days: 2, after: ['B', 'C'] }]
  withPython('leave out weekends and holidays, and name the chain that sets the end', () => {
    expect(run('planning-a-project', { input: { start: '2027-05-03', end: '2027-05-21', holidays: ['2027-05-06'], steps } }).lines).toEqual([
      'A: Mon 2027-05-03 to Wed 2027-05-05, 3 working days', 'B: Fri 2027-05-07 to Thu 2027-05-13, 5 working days', 'C: Fri 2027-05-07 to Fri 2027-05-21, 15 days', 'D: Mon 2027-05-24 to Tue 2027-05-25, 2 working days',
      'The plan ends on Tuesday 2027-05-25.', 'Must not be late: A -> C -> D', 'The wished day 2027-05-21 is NOT met: 2 working days too late.',
    ])
  })
  withPython('cannot be worked out when steps wait for each other', () => {
    expect(run('planning-a-project', { input: { start: '2027-05-03', steps: [{ id: 'A', days: 1, after: ['B'] }, { id: 'B', days: 1, after: ['A'] }] } })).toEqual({ code: 1, lines: [''], trouble: 'These steps wait for each other: A -> B -> A' })
    expect(run('planning-a-project', { input: { start: '2027-05-03', steps: [{ id: 'A', days: 1, after: ['Z'] }] } }).trouble).toBe('Step "A" waits for "Z", which is not in the plan.')
  })
})
