/** DBR-8: files that say what production called: three formats of coverage, and tables as gateways, schedulers and databases export them. */
import { describe, expect, test } from 'bun:test'
import { UNUSED_CODE_LIMITS } from '@nexgile/platform-client'
import { xlsx } from '../../config-tables/__tests__/made-up-tables.ts'
import { callsOf, entriesOf, readUsageFile, UsageListRefused, type UsageEntry } from '../list-file.ts'
import { addressOf, nameParts, pathOf } from '../names.ts'
import { bytesOf, COBERTURA, JACOCO, LCOV, LCOV_NEW, PROGRAMS, ROUTES, ROUTINES } from './made-up-lists.ts'

const read = (text: string) => readUsageFile(bytesOf(text))
const say = (e: UsageEntry) => `${e.file === null ? '' : `${e.file}: `}${e.name || '(file)'} ${e.calls}`
const said = (text: string, from: string | null = null) => {
  const file = read(text)
  return entriesOf(file, file.kind, from).entries.map(say)
}
const refusal = (run: () => unknown): [string, unknown?] => {
  try {
    run()
  } catch (err) {
    if (err instanceof UsageListRefused) return Object.keys(err.at).length > 0 ? [err.reason, err.at] : [err.reason]
    throw err
  }
  return ['read']
}

describe('a table of calls', () => {
  test('programs with their runs, by the headings of the file', () => {
    expect(read(PROGRAMS)).toMatchObject({ format: 'table', kind: 'programs', sheets: [], sheet: null, from: null, to: null })
    expect(said(PROGRAMS)).toEqual(['PAYROLL 365', 'TAXCALC 12', 'YEAREND 1', 'OLDPROG 0'])
  })

  test('addresses keep no value: numbers, identifiers, email addresses and queries go, and what is the same then counts together', () => {
    const file = read(ROUTES)
    expect(file.kind).toBe('routes')
    expect(entriesOf(file, 'routes', null)).toEqual({
      entries: [
        { name: 'GET /api/orders/{…}', file: null, calls: 1_235 },
        { name: 'POST /api/orders/new', file: null, calls: 7 },
        { name: 'GET /customers/{…}/orders', file: null, calls: 3 },
      ],
      dropped: 0,
    })
  })

  test('routines with their package', () => {
    expect(read(ROUTINES).kind).toBe('routines')
    expect(said(ROUTINES)).toEqual(['OLD_API.RUN_JOBS 52', 'OLD_API.NEVER_CALLED 0', 'REPORTS_API.YEARLY 1'])
  })

  test('a list by day or month: the calls of a name add up, and the period is read', () => {
    const text = 'Month,Job name,Starts\n2025-11,PAYJOB,30\n2025-12,PAYJOB,31\n2025-12,YEARJOB,1\n2026-02,PAYJOB,28\n'
    expect(read(text)).toMatchObject({ kind: 'programs', from: '2025-11-01', to: '2026-02-28' })
    expect(said(text)).toEqual(['PAYJOB 89', 'YEARJOB 1'])
  })

  test('only the day of the last call: called when it is in the period, and one that was never called is not', () => {
    const text = 'Program,Last used\nPAY01,2026-03-02\nPAY02,2019-01-31\nPAY03,never\nPAY04,\n'
    expect(said(text)).toEqual(['PAY01 1', 'PAY02 1', 'PAY03 0', 'PAY04 0'])
    expect(said(text, '2025-11-01')).toEqual(['PAY01 1', 'PAY02 0', 'PAY03 0', 'PAY04 0'])
  })

  test('days as a spreadsheet in America writes them: the others of the column say which number is the month', () => {
    expect(said('Program,Last used\nPAY01,03/02/2026 10:15:00 PM\nPAY02,01/31/2019\n', '2026-03-01')).toEqual(['PAY01 1', 'PAY02 0'])
    expect(said('Program,Last used\nPAY01,03/02/2026\nPAY02,31/01/2019\n', '2026-03-01')).toEqual(['PAY01 0', 'PAY02 0'])
    expect(read('Day,Job name,Starts\n11/01/2025,PAYJOB,1\n11/30/2025,PAYJOB,1\n')).toMatchObject({ from: '2025-11-01', to: '2025-11-30' })
    // the two columns can be written in two ways
    expect(refusal(() => read('Program,Last used\nPAY01,03/02/2026\nPAY02,05/05/2026\n'))).toEqual(['calls_unread', { rows: [2], count: 1 }])
  })

  test('without a heading, as a command line writes it, and a total below', () => {
    expect(said('120,/orders\n3,/reports/old\n')).toEqual(['/orders 120', '/reports/old 3'])
    expect(read('120,/orders\n3,/reports/old\n').kind).toBe('routes')
    expect(said('name,calls\nPAY01,3\nTotal,3\n')).toEqual(['PAY01 3'])
  })

  test('a sheet of a workbook', () => {
    const bytes = xlsx({ Usage: [['Transaction', 'Executions'], ['VA01', 1200], ['ZOLD', 0]], Notes: [['Read me'], ['Nothing here']] })
    expect(readUsageFile(bytes)).toMatchObject({ format: 'table', sheets: ['Usage', 'Notes'], sheet: 'Usage', kind: 'programs' })
    expect(entriesOf(readUsageFile(bytes), 'programs', null).entries.map(say)).toEqual(['VA01 1200', 'ZOLD 0'])
    expect(refusal(() => readUsageFile(bytes, 'Notes'))).toEqual(['no_name'])
    expect(refusal(() => readUsageFile(bytes, 'Gone'))).toEqual(['no_sheet'])
  })

  test('a number of calls as programs write it, and what is none', () => {
    expect(['0', '17', '1,234', '1.234.567', '1 204', "12'000", '12.0', '0.4', '1.2E+05', '99999999999'].map(callsOf)).toEqual([0, 17, 1234, 1234567, 1204, 12000, 12, 1, 120000, 2_000_000_000])
    expect(['', '-', 'n/a', '-3', 'many', '1,2,3'].map(callsOf)).toEqual([null, null, null, null, null, null])
  })

  test('is refused with the reason where it does not say how often', () => {
    expect(refusal(() => read('Program,Runs\nPAY01,3\nPAY02,\nPAY03,often\n'))).toEqual(['calls_unread', { rows: [3, 4], count: 2 }])
    expect(refusal(() => read('Program,Owner\nPAY01,Finance\n'))).toEqual(['no_calls'])
    expect(refusal(() => read('Colour,Calls\nred,3\n'))).toEqual(['no_name'])
    expect(refusal(() => read('PAY01\nPAY02\n'))).toEqual(['no_calls'])
    expect(refusal(() => read('Program,Runs\n'))).toEqual(['empty'])
    expect(refusal(() => read(' \n'))).toEqual(['empty'])
    expect(refusal(() => read('<html><body>Sign in</body></html>'))).toEqual(['unreadable'])
    expect(refusal(() => readUsageFile(new Uint8Array(UNUSED_CODE_LIMITS.fileBytes + 1)))).toEqual(['too_large'])
    const many = `Program,Runs\n${Array.from({ length: UNUSED_CODE_LIMITS.entries + 1 }, (_, i) => `P${i},1`).join('\n')}\n`
    expect(refusal(() => said(many))).toEqual(['too_many_names', { count: UNUSED_CODE_LIMITS.entries + 1, max: UNUSED_CODE_LIMITS.entries }])
  })

  test('a name that looks like personal data or a secret is not taken over', () => {
    const key = ['gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('')
    const file = read(`Script,Runs\nnightly.sh,30\nmail jane.miller@shop-berlin.de,2\nsync ${key},4\n`)
    const { entries, dropped } = entriesOf(file, 'programs', null)
    expect([entries.map(say), dropped]).toEqual([['nightly.sh 30'], 2])
    // two names after each other are two texts
    const lines = entriesOf(read('Script,Runs\ncall +43,30\n660 1234567.sh,2\n'), 'programs', null)
    expect([lines.entries.map(say), lines.dropped]).toEqual([['call +43 30', '660 1234567.sh 2'], 0])
  })
})

describe('coverage of production', () => {
  test('LCOV, before and since version 2.2, without the home folder of who wrote it', () => {
    expect(read(LCOV)).toMatchObject({ format: 'lcov', kind: 'coverage' })
    expect(said(LCOV)).toEqual(['shop/api/orders.ts: (file) 41', 'shop/api/orders.ts: showOrder 41', 'shop/api/orders.ts: oldReport 0', 'shop/api/island.ts: (file) 0', 'shop/api/island.ts: alone 0'])
    expect(said(LCOV_NEW)).toEqual(['src/api/orders.ts: (file) 41', 'src/api/orders.ts: showOrder 41', 'src/api/orders.ts: oldReport 0'])
  })

  test('Cobertura, with the methods that .NET writes as classes', () => {
    expect(read(COBERTURA)).toMatchObject({ format: 'cobertura', from: null, to: '2025-12-01' })
    expect(said(COBERTURA)).toEqual(['src/Orders.cs: Show 12', 'src/Orders.cs: Old 0', 'src/Orders.cs: (file) 12', 'src/Orders.cs: LoadAsync 5', 'src/Attic.cs: (file) 0'])
  })

  test('JaCoCo: a method with two forms ran when one of them did, and the period of its sessions', () => {
    expect(read(JACOCO)).toMatchObject({ format: 'jacoco', from: '2024-12-01', to: '2025-12-01' })
    expect(said(JACOCO)).toEqual(['shop/Old.java: (file) 1', 'shop/Old.java: unusedPrivate 0', 'shop/Old.java: total 1', 'shop/attic/Attic.java: (file) 0'])
  })

  test('a file that is not whole is refused, and nothing outside of one is ever read', () => {
    expect(refusal(() => read(JACOCO.slice(0, -40)))).toEqual(['unreadable'])
    const outside = COBERTURA.replace('<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">', '<!DOCTYPE coverage [<!ENTITY x SYSTEM "file:///etc/passwd">]>').replace('name="Show"', 'name="&x;"')
    expect(said(outside).some((line) => line.includes('root:'))).toBe(false)
  })
})

describe('names', () => {
  test('an address with its values taken out', () => {
    expect(['GET /a/b?x=1 HTTP/1.1', 'https://h.example/v2/orders/4711/', 'post /x/{id}/y', '/users/:id', '/reports/2024-01', '/oauth2/step-3', '/x;jsessionid=1A2B/y', '/', '/files/%E2%9C%93'].map((a) => addressOf(a))).toEqual(['GET /a/b', '/v2/orders/{…}', 'POST /x/{…}/y', '/users/{…}', '/reports/{…}', '/oauth2/step-3', '/x/y', '/', '/files/✓'])
    expect(addressOf('/orders', 'get')).toBe('GET /orders')
    expect(addressOf('/orders', 'ANY')).toBe('/orders')
  })

  test('a program or a routine by its parts', () => {
    expect(['PAY01', '/opt/batch/run-year.sh', 'C:\\jobs\\old.bat', 'PROD.LOAD(PAY01)', 'com.acme.NightlyJob', 'batch.jar'].map((n) => nameParts(n, 'programs'))).toEqual([['pay01'], ['run-year'], ['old'], ['pay01'], ['com', 'acme', 'nightlyjob'], ['batch']])
    expect(['SHOP."OLD_API".YEARLY(NUMBER)', '[dbo].[usp_old]', 'Old::total', 'shop.Old#total'].map((n) => nameParts(n, 'routines'))).toEqual([['shop', 'old_api', 'yearly'], ['dbo', 'usp_old'], ['old', 'total'], ['shop', 'old', 'total']])
  })

  test('a path from where a repository can begin', () => {
    expect(['C:\\Users\\jane\\shop\\src\\a.cs', '/home/jane/shop/a.ts', './src/a.ts', 'file:///app/a.js', '../x/a.ts'].map(pathOf)).toEqual(['shop/src/a.cs', 'shop/a.ts', 'src/a.ts', 'app/a.js', 'x/a.ts'])
  })
})
