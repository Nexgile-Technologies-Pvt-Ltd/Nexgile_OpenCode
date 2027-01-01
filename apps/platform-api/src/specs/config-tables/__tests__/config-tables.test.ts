/** DBR-2: the pure parts of configuration tables: reading a file, what may not be stored of it, keys, differences, candidates. */
import { describe, expect, test } from 'bun:test'
import { CONFIG_TABLE_LIMITS as L, ConfigTableCandidates, type PersonalDataPolicy } from '@nexgile/platform-client'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { convertXlsx } from '@nexgile/file-readers/xlsx'
import { leaveOut } from '../../../knowledge/left-out/leave-out.ts'
import { candidatesAnswer, looksPrivate, selectOf } from '../candidates.ts'
import { differenceOf, guessKey, keyProblem, sameValue, type TableContent } from '../compare.ts'
import { ConfigTableRefused, readTableFile } from '../file.ts'
import { judgeFile, namesSecret } from '../privacy.ts'
import { bytesOf, csv, LIMITS, limitsWith, xlsx } from './made-up-tables.ts'

const refusal = (read: () => unknown): [string, object] | null => {
  try {
    read()
    return null
  } catch (err) {
    if (!(err instanceof ConfigTableRefused)) throw err
    return [err.reason, err.at]
  }
}
const read = (rows: ReadonlyArray<readonly unknown[]>) => readTableFile(bytesOf(csv(rows)))
const tableOf = (rows: ReadonlyArray<readonly string[]>, key: string[]): TableContent => ({ columns: [...rows[0]!], key, rows: rows.slice(1).map((r) => [...r]) })
const POLICY: PersonalDataPolicy = { person_name: 'ask', email: 'ask', phone: 'ask', address: 'ask', birth_date: 'ask', iban: 'ask', card: 'ask', national_id: 'ask', ip_address: 'allow' }

describe('reading a file', () => {
  test('CSV with either separator, a byte order mark, quotes, another encoding, empty rows and columns', () => {
    const expected = { sheets: [], sheet: null, columns: ['CODE', 'TEXT'] }
    expect(readTableFile(bytesOf('\ufeffCODE;TEXT\n1;"a ""b""; c"\n\n2;\n'))).toEqual({ ...expected, rows: [{ number: 2, cells: ['1', 'a "b"; c'] }, { number: 4, cells: ['2', ''] }] })
    expect(readTableFile(bytesOf('CODE,TEXT,\r\n1,x,\r\n')).rows).toEqual([{ number: 2, cells: ['1', 'x'] }])
    expect(readTableFile(new Uint8Array([...bytesOf('CODE;NAME\n1;Gr'), 0xfc, ...bytesOf('n\n')])).rows[0]!.cells).toEqual(['1', 'Grün'])
    // a column with values and no heading is known by its letter
    expect(readTableFile(bytesOf('CODE;;X\n1;7;2\n')).columns).toEqual(['CODE', 'B', 'X'])
  })

  test('Excel: the first sheet that holds something, or the one that is named; numbers as numbers', () => {
    const file = xlsx({ Empty: [], Limits: [['CODE', 'MAX'], ['NEW', 5000]], Rates: [['ZONE', 'FEE'], ['EU', 4.9]] })
    expect(readTableFile(file)).toEqual({ sheets: ['Limits', 'Rates'], sheet: 'Limits', columns: ['CODE', 'MAX'], rows: [{ number: 2, cells: ['NEW', '5000'] }] })
    expect(readTableFile(file, 'Rates').rows[0]!.cells).toEqual(['EU', '4.9'])
    expect(refusal(() => readTableFile(file, 'Taxes'))).toEqual(['no_sheet', {}])
    // a cover of one column is passed over; a workbook of nothing else is refused as before
    const covered = { Cover: [['Limits of the shop'], ['Version 7']], Limits: [['CODE', 'MAX'], ['NEW', 5000]] }
    expect(readTableFile(xlsx(covered))).toMatchObject({ sheets: ['Cover', 'Limits'], sheet: 'Limits', columns: ['CODE', 'MAX'] })
    expect(refusal(() => readTableFile(xlsx({ Cover: covered.Cover })))).toEqual(['one_column', {}])
  })

  test('a long number that a spreadsheet has rounded is named with its column, and only that one', () => {
    const LONG = 400000012345678901n
    const book = xlsx({ Accounts: [['CODE', 'ACCOUNT', 'LIMIT', 'NOTE'], ['A', Number(LONG), 5_000_000_000_000_000, 'x'], ['B', 42, 7, 'y']] })
    expect(readTableFile(book)).toMatchObject({ rounded: ['ACCOUNT'], rows: [{ cells: ['A', '400000012345679000', '5000000000000000', 'x'] }, { cells: ['B', '42', '7', 'y'] }] })
    expect(readTableFile(bytesOf('CODE;ACCOUNT;LIMIT\nA;4,00000012345679E+017;1E+05\nB;42;7\n')).rounded).toEqual(['ACCOUNT'])
    // as the database wrote it, and as a text in a workbook, nothing is gone
    expect(readTableFile(bytesOf(`CODE;ACCOUNT\nA;${LONG}\n`)).rounded).toBeUndefined()
    expect(readTableFile(xlsx({ Accounts: [['CODE', 'ACCOUNT'], ['A', String(LONG)]] })).rounded).toBeUndefined()
  })

  test('words of a sheet that nobody sees are values without the marks that the knowledge base puts around them', () => {
    const tiny = { attributes: 's="1" t="inlineStr"', inside: '<is><t>new customer</t></is>' }
    const styles = '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts><font><sz val="11"/></font><font><sz val="1"/></font></fonts><fills><fill><patternFill patternType="none"/></fill></fills><cellXfs><xf fontId="0" fillId="0"/><xf fontId="1" fillId="0"/></cellXfs></styleSheet>'
    const file = excelFile({ sheets: [{ name: 'S', rows: [['CODE', 'MAX'], [tiny, 5000]] }], files: { 'xl/styles.xml': styles } })
    expect(leaveOut(convertXlsx(file, { maxChars: 10_000 }).markdown).text).toContain('[left out 1: not visible in the file]')
    expect(readTableFile(file).rows[0]!.cells).toEqual(['new customer', '5000'])
  })

  test('a table with 5,001 rows is refused, and one with 5,000 is not', () => {
    const rows = (count: number) => [['CODE', 'MAX'], ...Array.from({ length: count }, (_, i) => [`C${i}`, i])]
    expect(readTableFile(bytesOf(csv(rows(5000)))).rows).toHaveLength(5000)
    expect(refusal(() => readTableFile(bytesOf(csv(rows(5001)))))).toEqual(['too_many_rows', { count: 5001, max: 5000 }])
    expect(refusal(() => readTableFile(xlsx({ Limits: rows(5001) })))).toEqual(['too_many_rows', { count: 5001, max: 5000 }])
  })

  test('every other file that is no table has its reason, and no value of the file in it', () => {
    const wide = (count: number) => csv([Array.from({ length: count }, (_, i) => `C${i}`), Array.from({ length: count }, () => 1)])
    expect(readTableFile(bytesOf(wide(100))).columns).toHaveLength(100)
    for (const [bytes, reason] of [
      [bytesOf(''), ['empty', {}]],
      [bytesOf(' \n\n'), ['empty', {}]],
      [bytesOf('CODE;MAX\n'), ['no_rows', {}]],
      [bytesOf('just a sentence\nand another\n'), ['one_column', {}]],
      [bytesOf(wide(101)), ['too_many_columns', { count: 101, max: 100 }]],
      [bytesOf('Code;Max;CODE\n1;2;3\n'), ['column_twice', { column: 'CODE' }]],
      [bytesOf(`CODE;MAX\n1;2\n3;${'x'.repeat(L.cellChars + 1)}\n`), ['cell_too_long', { row: 3, column: 'MAX', max: L.cellChars }]],
      [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), ['old_excel', {}]],
      [new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]), ['unreadable', {}]],
      [new Uint8Array([67, 0, 59, 0, 0, 1, 2]), ['unreadable', {}]],
      [new Uint8Array(L.fileBytes + 1), ['too_large', {}]],
    ] as const) expect(refusal(() => readTableFile(bytes)) as unknown).toEqual(reason)
  })
})

describe('what may not be stored', () => {
  const PEOPLE = [['CODE', 'MAX', 'Email', 'CONTACT'], ['NEW', '5', 'anna.kowalski@contoso-mail.com', 'x'], ['GOLD', '7', 'jan.novak@contoso-mail.com', 'call petra.berg@contoso-mail.com'], ['OLD', '8', 'eva.lang@contoso-mail.com', '']]

  test('a column "Email" is found, and a single address in another column is hidden', () => {
    const judged = judgeFile(read(PEOPLE), POLICY)
    expect(judged.columns.map((c) => [c.found, c.mayKeep])).toEqual([[null, true], [null, true], [{ kind: 'email', rows: 3 }, true], [null, true]])
    expect(judged.cell(1, 3)).toStartWith('call ')
    expect(judged.cell(1, 3)).not.toContain('petra')
    expect(judged.hidden([0, 1, 3])).toBe(1)
    // the column's own values stay as they are for a person who keeps it with a reason
    expect(judged.cell(0, 2)).toBe('anna.kowalski@contoso-mail.com')
  })

  test('the organisation\'s rule: only "ask" lets a person keep the column; "allow" does not look for it', () => {
    const under = (email: PersonalDataPolicy['email']) => judgeFile(read(PEOPLE), { ...POLICY, email }).columns[2]!
    expect(under('mask')).toEqual({ found: { kind: 'email', rows: 3 }, mayKeep: false })
    expect(under('refuse')).toEqual({ found: { kind: 'email', rows: 3 }, mayKeep: false })
    expect(under('allow')).toEqual({ found: null, mayKeep: true })
    // the finder is switched off
    expect(judgeFile(read(PEOPLE), null).columns[2]).toEqual({ found: null, mayKeep: true })
  })

  test('passwords and keys go whatever the rule: a column by its name, and a value beside a setting of such a name', () => {
    const secret = 'Tr0ub4dor-and-3' // gitleaks:allow: a test value, not a secret (OPS-05)
    const byColumn = judgeFile(read([['SYSTEM', 'DB_PASSWORD', 'PASSWORD_MAX_AGE'], ['ERP', secret, '90'], ['CRM', 'hunter2-hunter2', '30']]), null)
    expect(byColumn.columns.map((c) => [c.found?.kind ?? null, c.mayKeep])).toEqual([[null, true], ['secret', false], [null, true]])
    const byName = judgeFile(read([['SETTING', 'VALUE'], ['SMTP_PASSWORD', secret], ['PASSWORD_MAX_AGE', '90'], ['SMTP_HOST', 'mail.intern'], ['API_TOKEN', '30']]), null)
    expect(byName.columns.map((c) => c.found)).toEqual([null, null])
    expect(byName.cell(0, 1)).not.toContain(secret)
    expect([byName.cell(1, 1), byName.cell(2, 1), byName.cell(3, 1), byName.cell(0, 0)]).toEqual(['90', 'mail.intern', '30', 'SMTP_PASSWORD'])
    expect(byName.hidden([0, 1])).toBe(1)
  })

  test('a value that sounds like the name of a secret itself is hidden beside its name: the weakest passwords are such words', () => {
    // `DB_PASSWORD` with the value `password` kept both: two names, and nothing beside them
    const weak = judgeFile(read([['SETTING', 'VALUE'], ['DB_PASSWORD', 'password'], ['JWT_SECRET', 'my-secret-1'], ['API_TOKEN', 'token'], ['PASSWORD_MAX_AGE', '90'], ['SMTP_HOST', 'mail.intern']]), null)
    expect([0, 1, 2].map((row) => weak.cell(row, 1))).toEqual(['[REDACTED]', '[REDACTED]', '[REDACTED]'])
    expect([0, 1, 2].map((row) => weak.cell(row, 0))).toEqual(['DB_PASSWORD', 'JWT_SECRET', 'API_TOKEN'])
    expect([weak.cell(3, 1), weak.cell(4, 1), weak.hidden([0, 1])]).toEqual(['90', 'mail.intern', 3])
    expect(weak.columns.map((c) => c.found)).toEqual([null, null])
    // the names stand in the column that has most of them, wherever it is
    const turned = judgeFile(read([['VALUE', 'SETTING'], ['secret', 'DB_PASSWORD'], ['Tr0ub4dor-and-3', 'SMTP_PASSWORD'], ['90', 'PASSWORD_MAX_AGE']]), null)
    expect([turned.cell(0, 0), turned.cell(1, 0), turned.cell(2, 0)]).toEqual(['[REDACTED]', '[REDACTED]', '90'])
    expect([turned.cell(0, 1), turned.cell(1, 1)]).toEqual(['DB_PASSWORD', 'SMTP_PASSWORD'])
    // what stands for "all" or "none" beside the name opens nothing, and a row is still told apart by it
    const scoped = judgeFile(read([['SETTING', 'BUCKET', 'VALUE'], ['SMTP_PASSWORD', '*', 'Tr0ub4dor-and-3'], ['MAX_MIB', '*', '32']]), null)
    expect([scoped.cell(0, 0), scoped.cell(0, 1), scoped.cell(0, 2), scoped.hidden([0, 1, 2])]).toEqual(['SMTP_PASSWORD', '*', '[REDACTED]', 1])
  })

  test('beside a password the region and the account of the row stay, so that two regions are two rows', () => {
    const stored = (rows: string[][]) => { const judged = judgeFile(read(rows), null); return rows.slice(1).map((row, at) => row.map((_, column) => judged.cell(at, column)).join(' ')) }
    const settings = [['REGION', 'ACCOUNT', 'SETTING', 'VALUE'], ['us', 'prod', 'MAX_SIZE', '500'], ['us', 'prod', 'MAIL_FROM', 'release'], ['us', 'prod', 'SMTP_PASSWORD', 'Tr0ub4dor-and-3'], ['eu', 'prod', 'MAX_SIZE', '300'], ['eu', 'prod', 'MAIL_FROM', 'release'], ['eu', 'prod', 'SMTP_PASSWORD', 'release'], ['eu', 'test', 'SMTP_PASSWORD', '']] // gitleaks:allow: a test value, not a secret (OPS-05)
    // `release` is a password here, and stands for a sender elsewhere: a column of values holds no regions. Nobody else has said what `test` is
    expect(stored(settings)).toEqual(['us prod MAX_SIZE 500', 'us prod MAIL_FROM release', 'us prod SMTP_PASSWORD [REDACTED]', 'eu prod MAX_SIZE 300', 'eu prod MAIL_FROM release', 'eu prod SMTP_PASSWORD [REDACTED]', 'eu [REDACTED] SMTP_PASSWORD '])
    // a user of the mail server is not a region: most of these words stand in one row
    expect(stored([['SETTING', 'VALUE', 'USER'], ['SMTP_HOST', 'mail.intern', 'mailer'], ['DB_HOST', 'db.intern', 'app'], ['QUEUE', 'q.intern', 'app'], ['SMTP_PASSWORD', 'Tr0ub4dor-and-3', 'mailer']]).at(-1)).toBe('SMTP_PASSWORD [REDACTED] [REDACTED]') // gitleaks:allow: a test value, not a secret (OPS-05)
    // without a heading that says so, a row of nothing but such words has its password among them
    const plain = [['SETTING', 'WHERE', 'IS'], ['SMTP_USER', 'eu', 'admin'], ['DB_USER', 'eu', 'admin'], ['SMTP_PASSWORD', 'eu', 'admin']]
    expect(stored(plain).at(-1)).toBe('SMTP_PASSWORD [REDACTED] [REDACTED]')
    expect(stored([...plain.slice(0, 3), ['SMTP_PASSWORD', 'eu', 'Tr0ub4dor-and-3']]).at(-1)).toBe('SMTP_PASSWORD eu [REDACTED]')
  })

  test('names that say so, and names that only look like it', () => {
    for (const name of ['PASSWORD', 'smtpPassword', 'api-key', 'ACCESS_TOKEN', 'client_secret', 'DB_PWD_PROD', 'Passwort', '数据库密码', '密钥']) expect([name, namesSecret(name)]).toEqual([name, true])
    for (const name of ['KEY', 'SETTING_KEY', 'TOKENS_PER_DAY', 'PASSWORD_MIN_LENGTH', 'AUTH_METHOD', 'MAX_AMOUNT', '密码最小长度', 'the password is kept somewhere']) expect([name, namesSecret(name)]).toEqual([name, false])
  })

  test('leaves out columns whose headings say in Chinese that they hold people or a secret, and keeps the limits', () => {
    const judged = judgeFile(read([['规则名称', '单笔最高抵用比例', '联系人', '手机号', '短信密码'], ['积分抵扣', '50%', '王小明', '13800138000', 'Ab#2026x'], ['会员日双倍', '30%', '李四', '13900139000', 'Cd#2026y']]), POLICY)
    expect(judged.columns.map((c) => c.found)).toEqual([null, null, { kind: 'person_name', rows: 2 }, { kind: 'phone', rows: 2 }, { kind: 'secret', rows: 2 }])
  })
})

describe('which columns tell the rows apart', () => {
  test('the first one, one that is named like a key, or several together; a number that happens to be there once is none', () => {
    const guess = (rows: ReadonlyArray<readonly string[]>, usable = rows[0]!.map((_, i) => i)) => guessKey(rows[0]!, rows.slice(1), usable).map((at) => rows[0]![at])
    expect(guess([['CODE', 'MAX'], ['A', '1'], ['B', '1']])).toEqual(['CODE'])
    expect(guess(LIMITS)).toEqual(['CUSTOMER_TYPE', 'COUNTRY'])
    expect(guess([['TEXT', 'MAX', 'LIMIT_ID'], ['x', '1', '7'], ['x', '2', '8']])).toEqual(['LIMIT_ID'])
    expect(guess([['TEXT', 'MAX'], ['x', '1'], ['x', '1']])).toEqual([])
    // never one that is left out
    expect(guess([['ID', 'A', 'B'], ['1', 'x', '1'], ['2', 'x', '2']], [1, 2])).toEqual(['A', 'B'])
  })

  test('rows with one key, and rows without a value in it, are named', () => {
    expect(keyProblem([['a', '1'], ['b', '2'], ['a', '3']], [0])).toEqual({ problem: 'twice', rows: [0, 2] })
    expect(keyProblem([['a', '1'], ['', '2']], [0])).toEqual({ problem: 'empty', rows: [1] })
    expect(keyProblem([['a', '1'], ['a', '2']], [0, 1])).toBeNull()
    // two columns whose values run into each other are still two values
    expect(keyProblem([['ab', 'c'], ['a', 'bc']], [0, 1])).toBeNull()
  })
})

describe('what is different between two exports', () => {
  const KEY = ['CUSTOMER_TYPE', 'COUNTRY']
  test('by the key of several columns: changed, added and gone rows, whatever their order', () => {
    const was = tableOf(limitsWith({}), KEY)
    const now = tableOf([...limitsWith({ 'NEW DE': '6000' }, ['GOLD FR']), ['VIP', 'DE', '90000', '']], KEY)
    expect(differenceOf(was, { ...now, rows: [...now.rows].reverse() })).toEqual({
      added: 1, changed: 1, gone: 1,
      changes: [
        { what: 'added', key: ['VIP', 'DE'], cells: [] },
        { what: 'changed', key: ['NEW', 'DE'], cells: [{ column: 'MAX_AMOUNT', was: '5000', now: '6000' }] },
        { what: 'gone', key: ['GOLD', 'FR'], cells: [] },
      ],
    })
    expect(differenceOf(was, was)).toEqual({ added: 0, changed: 0, gone: 0, changes: [] })
  })

  test('columns: another order or other capitals say nothing; a new one and one that is gone do', () => {
    const was = tableOf([['CODE', 'MAX', 'OLD'], ['A', '1', 'x'], ['B', '2', '']], ['CODE'])
    expect(differenceOf(was, tableOf([['Old', 'Max', 'Code'], ['x', '1', 'A'], ['', '2', 'B']], ['Code']))).toMatchObject({ added: 0, changed: 0, gone: 0 })
    expect(differenceOf(was, tableOf([['CODE', 'MAX', 'NEW'], ['A', '1', 'n'], ['B', '2', '']], ['CODE'])).changes).toEqual([{ what: 'changed', key: ['A'], cells: [{ column: 'NEW', was: null, now: 'n' }, { column: 'OLD', was: 'x', now: null }] }])
  })

  test('5000 and 5000.00 are one value; 007 and 7, a date and a word are not', () => {
    for (const [a, b] of [['5000', '5000.00'], ['0', '-0.0'], ['1.50', '1.5'], ['x', 'x'], ['5.000,00', '5000.00'], ['5,000.50', '5.000,5'], ['1.000.000', '1000000'], ['-1 000', '-1000'], ["12'500", '12500'], ['500,00', '500'], ['0,00', '0']] as const) expect([a, b, sameValue(a, b)]).toEqual([a, b, true])
    for (const [a, b] of [['007', '7'], ['5000', '5001'], ['1,5', '1.5'], ['1,500', '1500'], ['1.500', '1500'], ['1.000.000', '1.000,000'], ['10.0.0.1', '10001'], ['5.000,00', '50000'], ['x', 'X'], ['', '0'], ['99999999999999999999', '99999999999999999998']] as const) expect([a, b, sameValue(a, b)]).toEqual([a, b, false])
  })

  test('counts all, names the first 200', () => {
    const rows = (from: number) => tableOf([['CODE', 'MAX'], ...Array.from({ length: 300 }, (_, i) => [`C${i}`, String(from + i)])], ['CODE'])
    const found = differenceOf(rows(0), rows(1))
    expect([found.changed, found.changes.length]).toEqual([300, L.changes])
  })
})

describe('tables that the code makes look like settings', () => {
  const commit = 'c'.repeat(40)
  const LIMIT = { name: 't_limits', why: ['never_written', 'name'], file: 'db/tables.sql', line: 4, columns: ['customer_type', 'max_amount', 'contact_email', 'api_key'], readers: 2, readBy: [{ name: 'may_order', file: 'src/order.sql', line: 9 }] }
  const answered = (candidates: unknown[], more = 0) => ({ state: 'answered', graph: { commit, builtAt: 1, files: 3, newer: false }, tables: 30, candidates, more })
  const url = (file: string, line: number | null, at: string | null) => `https://git.example.test/${at?.slice(0, 4)}/${file}#L${line}`

  test('each with where it is, a statement without private columns, and the project\'s table of that name', () => {
    const answer = candidatesAnswer(answered([LIMIT, { ...LIMIT, name: 'BANK.T_RATES', file: null, line: null, columns: [] }]), { url, tables: [{ id: 'id-1', name: 'ERP.T_Limits' }] })
    expect(answer).toEqual({
      state: 'answered', commit, tables: 30, more: 0,
      items: [
        {
          name: 't_limits', why: ['never_written', 'name'], made: { file: 'db/tables.sql', line: 4, url: 'https://git.example.test/cccc/db/tables.sql#L4' }, columns: LIMIT.columns, readers: 2,
          readBy: [{ name: 'may_order', file: 'src/order.sql', line: 9, url: 'https://git.example.test/cccc/src/order.sql#L9' }],
          select: 'select customer_type, max_amount\nfrom t_limits', without: ['contact_email', 'api_key'], tableId: 'id-1',
        },
        expect.objectContaining({ name: 'BANK.T_RATES', made: null, columns: [], select: 'select *\nfrom BANK.T_RATES', without: [], tableId: null }),
      ],
    } as never)
    expect(ConfigTableCandidates.safeParse({ ...answer, items: [] }).success).toBe(true)
  })

  test('a name that is no plain one is written so that it stays a name', () => {
    expect(selectOf('t; drop table x', ['a b', 'c"d', 'größe', 'x$1'])).toEqual({ select: 'select "a b", "c""d", größe, x$1\nfrom "t; drop table x"', without: [] })
    expect(selectOf('erp.t-limits', []).select).toBe('select *\nfrom erp."t-limits"')
    // only private ones: the person decides
    expect(selectOf('t', ['email']).select).toBe('select *\nfrom t')
    expect(['EMAIL', 'birth_date', 'smtp_password', 'max_amount', 'name'].map(looksPrivate)).toEqual([true, true, true, false, false])
  })

  test('nothing of the runner\'s answer is taken as it is', () => {
    const source = { url, tables: [] }
    const odd = [null, { ...LIMIT, why: ['because'] }, { ...LIMIT, file: '../../etc/passwd' }, { ...LIMIT, readers: -1 }, { ...LIMIT, name: ' ' }, { ...LIMIT, columns: 'all' }]
    expect(candidatesAnswer(answered([...odd, LIMIT]), source)).toMatchObject({ items: [{ name: 't_limits' }] })
    const many = candidatesAnswer(answered(Array.from({ length: 80 }, () => ({ ...LIMIT, columns: Array.from({ length: 300 }, (_, i) => `c${i}`), name: 'n'.repeat(5000) }))), source)
    expect(many?.state === 'answered' && [many.items.length, many.items[0]!.columns.length, many.items[0]!.name.length]).toEqual([50, 100, 500])
    for (const raw of [null, 'x', {}, { state: 'answered' }, { state: 'dreaming' }]) expect(candidatesAnswer(raw, source)).toBeNull()
    expect(candidatesAnswer({ state: 'building', phase: 'parsing', current: 3, total: 9 }, source)).toEqual({ state: 'building', current: 3, total: 9 })
    // Past the reading it counts the links of the code, which are no files
    expect(candidatesAnswer({ state: 'building', phase: 'resolving', current: 3, total: 900 }, source)).toEqual({ state: 'building', current: 0, total: 0 })
    expect(candidatesAnswer({ state: 'failed', code: 'off' }, source)).toEqual({ state: 'no_graph', reason: 'off' })
    expect(candidatesAnswer({ state: 'error', code: 'timeout' }, source)).toEqual({ state: 'unavailable', reason: 'timeout' })
  })
})
