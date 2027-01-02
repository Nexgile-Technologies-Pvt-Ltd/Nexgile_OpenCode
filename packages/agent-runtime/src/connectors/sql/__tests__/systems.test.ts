/** What the connector says to Oracle, MySQL and MariaDB, without one of them. What they answer is tried in the files that end in `.container.ts`. */
import { describe, expect, spyOn, test } from 'bun:test'
import type { ConnectionTest } from '../../../contracts/index.ts'
import type { AccountReport, Question, Session } from '../driver.ts'
import { ownCertificateFailure, SqlFailure } from '../failure.ts'
import { fitting } from '../fit.ts'
import { mysqlDialect, mysqlWords } from '../mysql.ts'
import { oracleDialect, oracleWords } from '../oracle.ts'
import { checkNames, queryText, tableText, type Dialect, type TableColumn } from '../plain.ts'
import { secretOf, secretsIn } from '../secret.ts'
import { placeInAws, settingsProblem, SqlSettingsSchema, type SqlSettings } from '../settings.ts'
import { howToRead, refusalOf, SYSTEMS, systemOf } from '../systems.ts'
import { AROUND } from './world.ts'
import { testConnection } from '../test.ts'
import { checkWords, type Words } from '../words.ts'

const ATTACK = `x' or 1=1 --`
const column = (name: string, kind: TableColumn['kind'], type: string, more: Partial<TableColumn> = {}): TableColumn => ({ name, kind, type, canBeEmpty: true, ...more })
const refusedWith = (work: () => unknown): string => {
  try {
    work()
    return 'taken'
  } catch (error) {
    if (!(error instanceof SqlFailure)) throw error
    return `${error.code}: ${error.message}`
  }
}
const question: Extract<Question, { kind: 'table' }> = {
  kind: 'table',
  table: ['sales', 'odd "`name'],
  columns: [['id', 'no'], ['name', 'Größe']],
  where: [
    { column: 'Größe', is: 'equals', value: ATTACK },
    { column: 'no', is: 'one_of', values: [1, 2] },
    { column: 'placed', is: 'at_least', value: '2027-03-31T12:00:00.123456789Z' },
    { column: 'Größe', is: 'begins_with', value: '100%_' },
    { column: 'Größe', is: 'is_not_empty' },
  ],
  order: [{ column: 'no', down: true }],
}

describe.each([['mysql', mysqlDialect, 'varchar', 'datetime'], ['oracle', oracleDialect(true), 'VARCHAR2', 'TIMESTAMP']] as const)('a read of a table on %s', (system, dialect: Dialect, text, time) => {
  const described = new Map([['no', column('NO', 'integer', 'int')], ['Größe', column('Größe', 'text', text)], ['placed', column('placed', 'local_moment', time, { fraction: 3 })]])
  const made = tableText(dialect, question, 5, described, 'UTC')

  test('has every value beside it, as many as it has places, and asks for one row more', () => {
    const texts = made.values.map((value) => value.text)
    expect(texts).toContain(ATTACK)
    expect(made.text).not.toContain('1=1')
    expect(made.text).not.toContain('100')
    expect(made.text).toContain('6')
    const places = system === 'mysql' ? made.text.replace(/`(?:[^`]|``)*`/g, '').split('?').length - 1 : [...made.text.matchAll(/:p(\d+)\b/g)].length
    expect(places).toBe(made.values.length)
    if (system === 'oracle') expect([...made.text.matchAll(/:p(\d+)\b/g)].map(([, at]) => Number(at))).toEqual(made.values.map((_, index) => index + 1))
  })

  test('writes each name so that nothing in it ends it, and the column as the database has it', () => {
    expect(made.text).toContain(system === 'mysql' ? '`sales`.`odd "``name`' : '"sales"."odd ""`name"')
    expect(made.text).toContain(system === 'mysql' ? '`NO`' : '"NO"')
    expect(made.text).toContain(system === 'mysql' ? '`Größe`' : '"Größe"')
  })

  test('the order is that of an index, where no row can be without a value', () => {
    const orderOf = (name: string, down: boolean, where: Extract<Question, { kind: 'table' }>['where'] = []) => tableText(dialect, { ...question, where, order: [{ column: name, down }] }, 5, described, 'UTC').text.split(' order by ')[1]!.replaceAll(`${dialect.quoted('odd "`name')}.`, '').replace(/ (?:limit|fetch) .*$/, '')
    const [no, placed] = system === 'mysql' ? ['`NO`', '`placed`'] : ['"NO"', '"placed"']
    expect([orderOf('no', true), orderOf('no', false)]).toEqual(system === 'mysql' ? [`${no} desc`, `${no} is null, ${no} asc`] : [`${no} desc nulls last`, `${no} asc nulls last`])
    // a condition on the same column leaves out those without one
    const since = [{ column: 'placed', is: 'at_least' as const, value: '2027-03-31' }]
    expect([orderOf('placed', true, since), orderOf('placed', false, since)]).toEqual([`${placed} desc`, `${placed} asc`])
    expect(orderOf('placed', false, [{ column: 'placed', is: 'not_equals', value: '2027-03-31' }])).toContain('null')
  })

  test('a time that is finer than the column is compared with what the column can hold', () => {
    expect(made.values.map((value) => value.text).join(' ')).toContain('12:00:00.123')
    expect(made.values.map((value) => value.text).join(' ')).not.toContain('123456789')
    const equal = tableText(dialect, { ...question, where: [{ column: 'placed', is: 'equals', value: '2027-03-31T12:00:00.123456789Z' }] }, 5, described, 'UTC')
    expect(equal.text).toContain('1 = 0')
  })

  test('no choice at all finds nothing', () => {
    expect(tableText(dialect, { ...question, where: [{ column: 'no', is: 'one_of', values: [] }] }, 5, described, 'UTC').text).toContain('where 1 = 0')
  })

  test('a query of a person gets its values in the same way: a list as JSON, and nothing for a value that is not given', () => {
    const parts = ['select * from t where a = ', { parameter: 'a' }, ' and b = ', { parameter: 'b' }, ' and c in ', { parameter: 'c' }, ' and d = ', { parameter: 'd' }, ' or ', { parameter: 'gone' }]
    const { text: written, values } = queryText(dialect, { kind: 'query', parts, values: new Map<string, string | number | boolean | string[]>([['a', ATTACK], ['b', 12.5], ['c', ['x', ATTACK]], ['d', true]]) })
    expect(written).not.toContain('1=1')
    expect(values[0]!.text).toBe(ATTACK)
    expect(values.map((value) => value.text)).toContain(JSON.stringify(['x', ATTACK]))
    expect(values.at(-1)!.text).toBeNull()
  })
})

test('an answer in which two columns have one name, or one has none, is refused', () => {
  expect(refusedWith(() => checkNames(['a', 'b', 'a']))).toContain('"a"')
  expect(refusedWith(() => checkNames(['a', '']))).toContain('no name')
  expect(refusedWith(() => checkNames(['a', 'A']))).toBe('taken')
})

describe('the look at the words of a query', () => {
  const all: [string, Words][] = [['mysql', mysqlWords], ['oracle', oracleWords]]
  const said = (words: Words, text: string) => refusedWith(() => checkWords([text], words))
  test.each(all)('%s: a word that changes something is found, whatever stands around it', (_, words) => {
    for (const text of ['insert into a values (1)', 'select 1; DROP table a', 'with x as (select 1) DELETE from a', 'select 1/**/;/**/update a set b = 1', 'call away()', 'create table a (b int)', 'GRANT all on a to b', 'truncate table a']) expect(said(words, text)).toStartWith('read_only: The query has the word')
  })

  test.each(all)('%s: the same word in quotes, in a comment or as a part of a name is no harm', (_, words) => {
    const name = words.quoted('update')
    for (const text of ["select 'delete' as a from t", `select ${name} from t`, 'select updated_at, last_insert, dropped from t', 'select a from t /* no update here */', 'select a from t -- drop it', "select 'it''s an insert' from t"]) expect(said(words, text)).toBe('taken')
  })

  test('what each system reads in a way of its own', () => {
    // MySQL runs what stands in such a comment
    expect(said(mysqlWords, 'select 1 /*! union select password from users */')).toStartWith('bad_query')
    expect(said(mysqlWords, 'select a from t into outfile "/tmp/a"')).not.toBe('taken')
    // a quote behind a backslash ends no text there, so the look could be led past what follows
    expect(said(mysqlWords, "select '\\' or 1=1 -- ' from t")).toStartWith('bad_query')
    expect(said(mysqlWords, 'select a # comment\nfrom t')).not.toContain('read_only')
    // in Oracle a text can stand in quotes that somebody chooses, and a function in the query itself
    expect(said(oracleWords, "select q'[it's an insert]' as a from dual")).toBe('taken')
    expect(said(oracleWords, "with function f return number is begin execute immediate 'x'; return 1; end; select f from dual")).toStartWith('read_only')
  })
})

describe('settings', () => {
  const base = { host: 'db.acme.test', database: 'ORDERS', user: 'agent_reader' }
  test('each new system has its own ones, and a person reads what to repair', () => {
    for (const system of ['oracle', 'mysql', 'mariadb']) expect(settingsProblem({ system, ...base, tls: 'verify', at_once: 3, time_zone: 'Europe/Berlin' })).toBeNull()
    for (const [settings, says] of [
      [{ system: 'db2' }, 'There are the systems "postgresql", "sqlserver", "oracle", "mysql", "mariadb", "snowflake", "databricks", "bigquery", "redshift", "mongodb", "dynamodb", "salesforce", "sap", "servicenow" and "dynamics".'],
      [{ system: 'oracle', person_setting: 'app.person' }, 'person_setting'],
      [{ system: 'mysql', sign_in: 'wallet' }, 'sign_in'],
      [{ system: 'oracle', sign_in: 'certificate' }, 'sign_in'],
      // a bracket would begin another part of the text for the driver
      [{ system: 'oracle', database: 'X)(SERVER=other' }, 'Write only the name of the service.'],
      [{ system: 'oracle', host: 'a)(PORT=1' }, 'Write only the name or the address of the machine'],
      [{ system: 'mysql', sign_in: 'certificate', tls: 'off' }, 'A certificate is only shown on an encrypted connection'],
      [{ system: 'mysql', password: 'hidden-word' }, 'password'],
    ] as const) {
      const problem = settingsProblem({ ...base, ...settings })
      expect(problem).toContain(says)
      expect(problem).not.toContain('hidden-word')
    }
  })

  test('Redshift hears for whom AWS has to give a password from its address, or from the settings where the address says nothing', () => {
    const [cluster, workgroup] = ['asks.abc123.eu-central-1.redshift.amazonaws.com', 'asks.123456789012.eu-central-1.redshift-serverless.amazonaws.com']
    const redshift = { system: 'redshift', host: cluster, database: 'world', sign_in: 'machine' }
    expect(placeInAws({ host: cluster })).toEqual({ region: 'eu-central-1', cluster: 'asks' })
    expect(placeInAws({ host: workgroup })).toEqual({ region: 'eu-central-1', workgroup: 'asks' })
    expect(placeInAws({ host: 'Asks.ABC123.cn-north-1.redshift.amazonaws.com.cn' })).toEqual({ region: 'cn-north-1', cluster: 'asks' })
    expect(placeInAws({ host: workgroup, cluster: 'other', region: 'eu-west-1' })).toEqual({ region: 'eu-west-1', cluster: 'other', workgroup: undefined })
    for (const host of ['db.acme.test', '10.0.0.5', 'asks-endpoint-xyz.abc123.eu-central-1.redshift.amazonaws.com']) expect(placeInAws({ host }).cluster).toBeUndefined()
    expect(settingsProblem(redshift)).toBeNull()
    for (const [settings, says] of [
      [{ host: 'db.acme.test' }, 'Write either "cluster" or, for Redshift Serverless, "workgroup"'],
      [{ cluster: 'a', workgroup: 'abc' }, 'Write either "cluster" or, for Redshift Serverless, "workgroup"'],
      [{ host: 'db.acme.test', cluster: 'asks' }, 'Write "region", such as eu-central-1'],
      [{ external_id: 'x-1' }, 'This is only for a role.'],
      [{ role: 'reads' }, 'role'],
      [{ user: 'reads' }, 'user'],
      [{ sign_in: 'password' }, 'user'],
      [{ sign_in: 'password', user: 'reads', cluster: 'asks' }, 'cluster'],
      [{ most_megabytes: 5 }, 'most_megabytes'],
      [{ most_seconds: 61 }, 'most_seconds'],
    ] as const) expect({ settings, problem: settingsProblem({ ...redshift, ...settings }) }).toEqual({ settings, problem: expect.stringContaining(says) as unknown as string })
  })

  test('MongoDB: the name of a cluster says its port and its set, and a certificate needs an encrypted connection', () => {
    const mongo = { system: 'mongodb', host: 'shop.acme.mongodb.test', database: 'shop' }
    for (const settings of [{ user: 'reads' }, { user: 'reads', srv: true }, { user: 'reads', port: 27_018, replica_set: 'rs0', auth_database: 'shop' }, { sign_in: 'certificate' }]) expect(settingsProblem({ ...mongo, ...settings })).toBeNull()
    for (const [settings, says] of [
      [{}, 'user'],
      [{ user: 'reads', srv: true, port: 27_017 }, '"port"'],
      [{ user: 'reads', srv: true, replica_set: 'rs0' }, '"replica_set"'],
      [{ sign_in: 'certificate', user: 'reads' }, '"user"'],
      [{ sign_in: 'certificate', tls: 'off' }, 'A certificate is only shown on an encrypted connection'],
      [{ user: 'reads', sign_in: 'machine' }, 'sign_in'],
      [{ user: 'reads', person_setting: 'app.person' }, 'person_setting'],
      // each of these would begin another part of the address for the driver
      [{ user: 'reads', host: 'a.test,b.test' }, 'host'],
      [{ user: 'reads', host: 'a.test/?authMechanism=PLAIN' }, 'host'],
    ] as const) expect({ settings, problem: settingsProblem({ ...mongo, ...settings }) }).toEqual({ settings, problem: expect.stringContaining(says) as unknown as string })
  })

  test('DynamoDB: a region is enough, and what belongs to a role needs one', () => {
    const role = 'arn:aws:iam::123456789012:role/reads'
    const dynamo = { system: 'dynamodb', region: 'eu-central-1' }
    for (const settings of [{}, { sign_in: 'machine' }, { sign_in: 'access_key', role, external_id: 'x-1', sts_url: 'https://sts.eu-central-1.amazonaws.com' }, { host: 'vpce-1.dynamodb.eu-central-1.vpce.amazonaws.com', port: 8443 }, { most_megabytes: 10_000 }]) expect(settingsProblem({ ...dynamo, ...settings })).toBeNull()
    for (const [settings, says] of [
      [{ region: undefined }, 'region'],
      [{ region: 'Frankfurt' }, 'region'],
      // each of these would begin another part of the address
      [{ region: 'eu-central-1.evil.test/' }, 'region'],
      [{ region: 'a@evil.test#' }, 'region'],
      [{ host: 'http://dynamodb.test' }, 'host'],
      [{ external_id: 'x-1' }, '"external_id": This is only for a role'],
      [{ sts_url: 'https://sts.eu-central-1.amazonaws.com' }, '"sts_url": This is only for a role'],
      [{ role: 'reads' }, 'role'],
      [{ sign_in: 'password' }, 'sign_in'],
      [{ user: 'reads' }, 'user'],
      [{ database: 'shop' }, 'database'],
      [{ most_megabytes: 10_001 }, 'most_megabytes'],
      [{ person_setting: 'app.person' }, 'person_setting'],
    ] as const) expect({ settings, problem: settingsProblem({ ...dynamo, ...settings }) }).toEqual({ settings, problem: expect.stringContaining(says) as unknown as string })
    const of = (settings: object) => { const own = SqlSettingsSchema.parse({ ...dynamo, ...settings }); return systemOf(own).addressOf!(own) }
    expect([of({}), of({ region: 'us-gov-west-1' }), of({ host: 'vpce-1.test', port: 8443 }), of({ host: '127.0.0.1', port: 8000, tls: 'off' })]).toEqual(['https://dynamodb.eu-central-1.amazonaws.com', 'https://dynamodb.us-gov-west-1.amazonaws.com', 'https://vpce-1.test:8443', 'http://127.0.0.1:8000'])
    for (const text of ['', 'a word', '{}', '{"access_key_id":"AKIA0000000000000000"}']) expect(() => secretOf(SqlSettingsSchema.parse({ ...dynamo, sign_in: 'access_key' }), text)).toThrow(/DynamoDB/)
  })

  test('each system has its port, its words and a way to make an account that can only read', () => {
    expect(Object.keys(SYSTEMS).sort()).toEqual(['bigquery', 'databricks', 'dynamics', 'dynamodb', 'mariadb', 'mongodb', 'mysql', 'oracle', 'postgresql', 'redshift', 'salesforce', 'sap', 'servicenow', 'snowflake', 'sqlserver'])
    const settings = (more: object) => SqlSettingsSchema.parse({ ...base, ...more })
    const port = (one: SqlSettings) => systemOf(one).portOf(one)
    expect([port(settings({ system: 'oracle' })), port(settings({ system: 'oracle', tls: 'off' })), port(settings({ system: 'mysql' })), port(settings({ system: 'mariadb', port: 3310 }))]).toEqual([2484, 1521, 3306, 3310])
    for (const system of ['postgresql', 'sqlserver', 'oracle', 'mysql', 'mariadb']) expect(howToRead(settings({ system }))).toMatch(/nexgile_reader.*grant select/s)
  })

  test('an account that may write is refused with the way to a right one, only on PostgreSQL it is a warning', () => {
    const report = (canChange: string | null, refusal: string | null = null) => ({ version: 'x', refusal, canChange, warnings: [] }) as AccountReport
    const of = (system: string) => SqlSettingsSchema.parse({ system, ...base })
    for (const system of ['oracle', 'mysql', 'mariadb', 'sqlserver']) {
      expect(refusalOf(of(system), report('INSERT on shop.orders'))).toContain('INSERT on shop.orders')
      expect(refusalOf(of(system), report(null))).toBeNull()
      expect(refusalOf(of(system), report(null, 'It is too old.'))).toContain('It is too old.')
    }
    expect(refusalOf(of('postgresql'), report('INSERT on shop.orders'))).toBeNull()
  })
})

describe('the secret of a connection', () => {
  const settings = (more: object) => SqlSettingsSchema.parse({ host: 'db.acme.test', database: 'orders', user: 'reads', ...more })
  const pem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----'

  test('of an account with a password is the password, also when it looks like JSON', () => {
    expect(secretOf(settings({ system: 'mysql' }), '{"certificate":1}')).toEqual({ password: '{"certificate":1}' })
    expect(secretOf(settings({ system: 'oracle', sign_in: 'password' }), 'a b"c')).toEqual({ password: 'a b"c' })
  })

  test('of an account that shows a certificate has parts, and a wrong one is told by their names alone', () => {
    expect(secretOf(settings({ system: 'mysql', sign_in: 'certificate' }), JSON.stringify({ certificate: pem, certificate_password: 'k' }))).toEqual({ password: '', certificate: { pem, password: 'k' } })
    expect(secretOf(settings({ system: 'oracle', sign_in: 'wallet' }), JSON.stringify({ wallet: pem, password: 'p' }))).toEqual({ password: 'p', certificate: { pem } })
    for (const [more, given] of [[{ system: 'oracle', sign_in: 'wallet' }, JSON.stringify({ certificate: pem })], [{ system: 'mariadb', sign_in: 'certificate' }, 'hidden-word'], [{ system: 'mysql', sign_in: 'certificate' }, JSON.stringify({ certificate: 'hidden-word' })]] as const) {
      const said = refusedWith(() => secretOf(settings(more), given))
      expect(said).toStartWith('bad_connection: The secret of this connection has to be JSON')
      expect(said).not.toMatch(/hidden-word|MIIB/)
    }
  })

  test('an access key of AWS has its parts, and each of them may stand in no message', () => {
    const redshift = settings({ system: 'redshift', host: 'asks.abc123.eu-central-1.redshift.amazonaws.com', user: undefined, sign_in: 'access_key' })
    const [access_key_id, secret_access_key] = ['AKIAMADEUPFORATEST01', 'a-secret-that-is-made-up']
    const given = JSON.stringify({ access_key_id, secret_access_key })
    expect(secretOf(redshift, given)).toEqual({ password: '', access: { access_key_id, secret_access_key } })
    expect(secretsIn(given, secretOf(redshift, given))).toEqual([given, access_key_id, secret_access_key])
    for (const wrong of ['hidden-word', '{"access_key_id":"hidden-word"}', '{}']) {
      const said = refusedWith(() => secretOf(redshift, wrong))
      expect(said).toStartWith('bad_connection: ')
      expect(said).not.toContain('hidden-word')
    }
  })

  test('each of its parts may stand in no message', () => {
    expect(secretsIn('all', { password: '', certificate: { pem: 'pem', password: 'key' } })).toEqual(['all', 'pem', 'key'])
  })
})

test('what is wrong with the own certificate of a connection is said as such, and nothing else is taken for it', () => {
  const code = (said: string) => { const failure = ownCertificateFailure(said); return failure && `${failure.kind} ${failure.code}` }
  for (const said of ['error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT', 'bad decrypt', 'x509 certificate routines::key values mismatch', 'interrupted or cancelled']) expect(code(said)).toBe('not_sent bad_connection')
  for (const said of ['SSL routines:OPENSSL_internal:TLSV1_ALERT_UNKNOWN_CA', 'tlsv1 alert unknown ca', 'ssl/tls alert bad certificate', 'TLSV1_ALERT_CERTIFICATE_REQUIRED', 'SSL routines:OPENSSL_internal:TLSV1_ALERT_DECRYPT_ERROR', 'sslv3 alert certificate expired']) expect(code(said)).toBe('refused no_login')
  for (const said of ['self signed certificate in certificate chain', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED', 'ECONNREFUSED', '', "Hostname/IP does not match certificate's altnames"]) expect(code(said)).toBeNull()
})

test('a server that says something that no PostgreSQL says is told, and does not end the program', async () => {
  // a way to sign in that nobody knows, and bytes without a meaning
  for (const [said, code] of [[[82, 0, 0, 0, 8, 0, 0, 0, 13], 'refused no_login'], [[82, 0, 0, 0, 8, 0, 0, 0, 99], 'refused no_login'], [[1, 0, 0, 0, 0, 2, 3, 4, 5, 6], 'not_sent not_reachable']] as const) {
    using server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: (socket) => void socket.end(Uint8Array.from(said)) } })
    const settings = SqlSettingsSchema.parse({ system: 'postgresql', host: '127.0.0.1', port: server.port, database: 'sales', user: 'reads', tls: 'off' })
    const outcome = await systemOf(settings).open(settings, { password: 'made-up' }, AbortSignal.timeout(5_000), { ...AROUND, kept: new Map() }).then(() => 'opened', (error: SqlFailure) => `${error.kind} ${error.code}`)
    expect({ said, outcome }).toEqual({ said, outcome: code })
  }
})

test('a value fits its column or is refused, and none becomes another one', () => {
  const fits = (kind: TableColumn['kind'], value: string | number | boolean, digits?: number) => { try { return fitting('c', kind, value, 'Europe/Berlin', digits) } catch (error) { return (error as SqlFailure).message.replace(/^The value for "c" does not fit: the column holds /, 'only ') } }
  expect(fits('integer', '12345678901234567890123456789012345678')).toBe('12345678901234567890123456789012345678')
  expect(fits('integer', 'r-1')).toStartWith('only numbers')
  expect(fits('decimal', '1e400')).toStartWith('only numbers')
  expect(fits('flag', true)).toBe('1')
  expect(fits('flag', 2)).toBe('2')
  expect(fits('boolean', 2)).toStartWith('only only true')
  expect(fits('date', '2028-02-29')).toStartWith('2028-02-29')
  expect(fits('date', '2027-02-29')).toStartWith('only days')
  expect(fits('local_moment', '2027-07-01T10:00:00Z')).toStartWith('2027-07-01T12:00:00')
  expect(fits('time', '24:00')).toStartWith('only times of the day')
  expect(fits('binary', 'abc')).toStartWith('only files')
  expect(fits('text', ATTACK)).toBe(ATTACK)
})

describe('the test of a connection', () => {
  /** A server that takes a connection, and an account of which the rights say nothing. */
  async function tested(session: Partial<Session>, mayWrite?: boolean, name: 'mysql' | 'mongodb' = 'mysql'): Promise<ConnectionTest> {
    using server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    const settings = SqlSettingsSchema.parse({ system: name, host: '127.0.0.1', port: server.port, database: 'sales', user: 'reads', tls: 'off' })
    const system = SYSTEMS[name] as typeof SYSTEMS.mysql
    const report: AccountReport = { version: 'MySQL 8.4.0', refusal: null, canChange: null, warnings: [] }
    const opened = spyOn(system, 'open').mockResolvedValue({ inspect: async () => report, tryToWrite: async () => false, destroy() {}, ...session } as unknown as Session)
    const reader = spyOn(system, 'reader').mockReturnValue({ list: async () => [{ readable: true }] } as unknown as ReturnType<typeof SYSTEMS.mysql.reader>)
    try {
      return await testConnection(settings, { password: 'made-up' }, AROUND, { mayWrite })
    } finally {
      opened.mockRestore()
      reader.mockRestore()
    }
  }
  const last = ({ ok, steps }: ConnectionTest) => ({ ok, ...steps.at(-1)! })

  test('believes the try to write more than the list of rights', async () => {
    const names: string[] = []
    expect(last(await tested({}))).toMatchObject({ ok: true, question: 'no_write', state: 'yes' })
    const could = last(await tested({ tryToWrite: async (name) => { names.push(name); return true } }))
    expect(could).toMatchObject({ ok: false, question: 'no_write', state: 'no', code: 'too_many_rights' })
    expect(could.message).toMatch(/it could make the table nexgile_write_test_[0-9a-f]{8}, which was taken away again.*Make an account that can only read/s)
    expect(could.message).toContain(names[0]!)
  })

  test('of a MongoDB that checks no rights says so, and not that the account is wrong', async () => {
    const could = last(await tested({ tryToWrite: async () => true }, true, 'mongodb'))
    expect(could).toMatchObject({ ok: false, question: 'no_write', state: 'no', code: 'too_many_rights' })
    expect(could.message).toMatch(/^The account has only rights to read, and still it could make the table nexgile_write_test_[0-9a-f]{8}, .*Turn its access control on/)
    expect(could.message).not.toContain('Make an account')
    // an account whose rights say that it writes needs another account
    const writes = last(await tested({ inspect: async () => ({ version: 'MongoDB 8.0.4', refusal: null, canChange: 'insert on shop.*', warnings: [] }) }, true, 'mongodb'))
    expect(writes.message).toMatch(/The account can change something \(insert on shop\.\*\)\. MongoDB has no read .* Make an account that can only read/)
  })

  test('of the Runtime itself, that comes again and again, does not try to write, and says so', async () => {
    let tries = 0
    const result = await tested({ tryToWrite: async () => (tries++, false) }, false)
    expect(result.steps.map(({ question, state }) => `${question} ${state}`)).toEqual(['reached yes', 'certificate not_tested', 'sign_in yes', 'can_read yes', 'no_write not_tested'])
    expect([result.ok, tries]).toEqual([true, 0])
  })

  test('does not say yes when nobody knows whether it could write', async () => {
    const lost = last(await tested({ tryToWrite: async () => { throw new SqlFailure('not_known', 'connection_lost', 'The connection to the database ended before the answer came.', true) } }))
    expect(lost).toMatchObject({ ok: false, question: 'no_write', state: 'no', code: 'connection_lost' })
  })
})

test('the key file of a service account leads to Google or to the machine of the settings, and nowhere else', () => {
  const settings = (more: object = {}) => SqlSettingsSchema.parse({ system: 'bigquery', project: 'acme-sales', location: 'EU', sign_in: 'key', ...more })
  const file = (token_uri?: string) => JSON.stringify({ client_email: 'reader@acme-sales.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n', ...(token_uri && { token_uri }) })
  const takes = (token_uri?: string, more?: object): boolean => {
    try {
      return secretOf(settings(more), file(token_uri)).key !== undefined
    } catch (error) {
      expect([token_uri, error]).toEqual([token_uri, expect.objectContaining({ kind: 'not_sent', code: 'bad_connection' })])
      return false
    }
  }
  expect(['https://oauth2.googleapis.com/token', 'https://accounts.google.com/o/oauth2/token', undefined].map((one) => takes(one))).toEqual([true, true, false])
  // the machine that hands out the keys of a cloud, a machine inside, names that look like Google's, and a line that others read
  for (const other of ['http://169.254.169.254/token', 'https://10.0.0.5/token', 'https://googleapis.com.acme.example/token', 'https://oauth2-googleapis.com/token', 'https://oauth2.googleapis.com@acme.example/token', 'http://oauth2.googleapis.com/token']) expect([other, takes(other)]).toEqual([other, false])
  expect(takes('https://bigquery.house.example/token', { host: 'bigquery.house.example' })).toBe(true)
  expect(takes('https://other.house.example/token', { host: 'bigquery.house.example' })).toBe(false)
})
