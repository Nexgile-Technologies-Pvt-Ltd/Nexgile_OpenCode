import { expect, test } from 'bun:test'
import { databaseForms } from '../forms.ts'
import { secretOf } from '../secret.ts'
import { settingsProblem, SqlSettingsSchema } from '../settings.ts'
import { SYSTEMS } from '../systems.ts'

const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----'
const FILLED: Record<string, unknown> = { host: 'db.acme.test', port: 5000, database: 'orders', user: 'reads', tls: 'verify', ca: PEM, time_zone: 'Europe/Berlin', at_once: 3, person_setting: 'app.person', most_rows: 200, most_seconds: 20, most_megabytes: 500, most_calls: 12, services: '/sap/opu/odata/sap/API_SALES_ORDER_SRV', client: '100', language: 'de',
  account: 'ACME-EU1', warehouse: 'AGENTS', schema: 'SALES', role: 'NEXGILE_READER', token_url: 'https://login.acme.test/oauth2/token', client_id: 'agents', tenant: 'acme.test', sign_in_url: 'https://login.acme.test', service_name: 'MSSQLSvc/sql1.acme.test:1433', scope: 'session:role:READER', warehouse_id: '4b9b953939869799', catalog: 'shop', project: 'acme-sales', dataset: 'shop', location: 'EU' }
/** What has another meaning there, or a place of its own. */
const OWN: Record<string, Record<string, unknown>> = {
  // the name of a cluster says its port and its set, so those two have a test of their own
  dynamodb: { host: 'vpce-1.dynamodb.eu-central-1.vpce.amazonaws.com', region: 'eu-central-1', role: 'arn:aws:iam::123456789012:role/reads', external_id: 'x-1', sts_url: 'https://sts.eu-central-1.amazonaws.com' },
  mongodb: { auth_database: 'admin', replica_set: 'rs0', srv: false },
  redshift: {
    host: 'asks.abc123.eu-central-1.redshift.amazonaws.com', region: 'eu-central-1', cluster: 'asks', workgroup: 'asks', role: 'arn:aws:iam::123456789012:role/reads', external_id: 'x-1',
    credentials_url: 'https://redshift.eu-central-1.amazonaws.com', sts_url: 'https://sts.eu-central-1.amazonaws.com',
  },
}
/** What a secret opens the door with, where it is not a password. */
const KEYS = { access_key_id: 'access', client_secret: 'secret', private_key: 'key', private_key_password: 'key', key: 'key' } as Record<string, string>

test('there is a form for every system, and one that is filled in is right', () => {
  const forms = databaseForms()
  expect(forms.map(({ system }) => system).sort()).toEqual(Object.keys(SYSTEMS).sort() as never)
  for (const { system, title, fields, signIn } of forms) {
    expect(title).toBe(SYSTEMS[system].title)
    for (const [at, { way, secret, fields: own }] of signIn.entries()) {
      const valueOf = (name: string) => OWN[system]?.[name] ?? FILLED[name]
      // of a cluster and a workgroup there is only one
      const filled = (some: typeof fields) => Object.fromEntries(some.filter(({ name }) => name !== 'workgroup').map(({ name }) => [name, valueOf(name)]))
      const settings = { system, ...(at > 0 && { sign_in: way }), ...filled(fields), ...filled(own) }
      expect({ system, way, problem: settingsProblem(settings) }).toEqual({ system, way, problem: null })
      const least = { system, ...(at > 0 && { sign_in: way }), ...filled([...fields, ...own].filter(({ isRequired }) => isRequired)) }
      expect({ system, way, problem: settingsProblem(least) }).toEqual({ system, way, problem: null })
      // nothing that is asked for can be left out, and a field of another way is refused
      for (const { name } of [...fields, ...own].filter(({ isRequired }) => isRequired)) expect(settingsProblem({ ...least, [name]: undefined })).toContain(name)
      for (const { name } of signIn.filter((other) => other.way !== way).flatMap((other) => other.fields).filter(({ name }) => !own.some((mine) => mine.name === name))) expect(settingsProblem({ ...settings, [name]: valueOf(name) })).toContain(name)
      if (secret.length === 0 || secret.some(({ name }) => KEYS[name])) continue
      const given = secret.length === 1 ? 'a password' : JSON.stringify(Object.fromEntries(secret.map(({ name, isLong }) => [name, isLong ? PEM : 'x'])))
      expect(secretOf(SqlSettingsSchema.parse(settings), given).password).toBe(secret.length === 1 ? 'a password' : secret.some(({ name }) => name === 'password') ? 'x' : '')
      // the parts that are asked for are enough
      const leastSecret = Object.fromEntries(secret.filter(({ isRequired }) => isRequired).map(({ name, isLong }) => [name, isLong ? PEM : 'x']))
      if (secret.length > 1) expect(secretOf(SqlSettingsSchema.parse(settings), JSON.stringify(leastSecret)).password).toBe('')
    }
  }
})

test('the form of Oracle', () => {
  const oracle = databaseForms().find(({ system }) => system === 'oracle')!
  expect(oracle).toMatchObject({ title: 'Oracle', port: 2484, signIn: [{ way: 'password', secret: [{ name: 'password', isRequired: true, isLong: false }] }, { way: 'wallet', secret: [{ name: 'wallet', isRequired: true, isLong: true }, { name: 'wallet_password' }, { name: 'password' }] }] })
  expect(oracle.fields.map(({ name, type, isRequired }) => `${name} ${type}${isRequired ? ' !' : ''}`)).toEqual(['host text !', 'port number', 'database text !', 'user text !', 'tls choice', 'ca long_text', 'time_zone text', 'at_once number', 'most_rows number'])
  expect(oracle.fields.find(({ name }) => name === 'at_once')).toMatchObject({ least: 1, most: 50 })
})

test('the form of SQL Server asks for a user only where there is a password, and for a secret only where somebody has one', () => {
  const { port, fields, signIn } = databaseForms().find(({ system }) => system === 'sqlserver')!
  const written = (some: { name: string; isRequired: boolean }[]) => some.map(({ name, isRequired }) => `${name}${isRequired ? ' !' : ''}`)
  expect([port, ...written(fields)]).toEqual([1433, 'host !', 'port', 'database !', 'tls', 'ca', 'time_zone', 'at_once', 'most_rows', 'person_setting'])
  const ofEntra = ['client_id !', 'tenant !', 'sign_in_url']
  expect(signIn.map(({ way, secret, fields: own }) => [way, written(secret), written(own)])).toEqual([
    ['password', ['password !'], ['user !']], ['machine', [], ['client_id']], ['oauth', ['client_secret !'], ofEntra], ['certificate', ['certificate !', 'certificate_password'], ofEntra], ['kerberos', [], ['service_name']],
  ])
})

test('the form of MongoDB asks for no user where there is a certificate, and takes the name of one machine or of a cluster', () => {
  const { port, fields, signIn } = databaseForms().find(({ system }) => system === 'mongodb')!
  const written = (some: { name: string; isRequired: boolean }[]) => some.map(({ name, isRequired }) => `${name}${isRequired ? ' !' : ''}`)
  expect([port, ...written(fields)]).toEqual([27_017, 'host !', 'port', 'srv', 'replica_set', 'database !', 'tls', 'ca', 'time_zone', 'at_once', 'most_megabytes', 'most_rows'])
  expect(fields.find(({ name }) => name === 'most_megabytes')).toMatchObject({ usual: 500, least: 1 })
  expect(signIn.map(({ way, secret, fields: own }) => [way, written(secret), written(own)])).toEqual([
    ['password', ['password !'], ['user !', 'auth_database']], ['certificate', ['certificate !', 'certificate_password'], []],
  ])
})

test('the form of DynamoDB asks for a region and nothing else, and for no secret where the machine has a role', () => {
  const { port, fields, signIn } = databaseForms().find(({ system }) => system === 'dynamodb')!
  expect([port, ...fields.map(({ name, isRequired }) => `${name}${isRequired ? ' !' : ''}`)]).toEqual([443, 'region !', 'role', 'external_id', 'sts_url', 'most_megabytes', 'most_rows', 'host', 'port', 'tls', 'ca', 'time_zone', 'at_once'])
  expect(signIn.map(({ way, secret, fields: own }) => [way, secret.map(({ name, isRequired }) => `${name}${isRequired ? ' !' : ''}`), own])).toEqual([['machine', [], []], ['access_key', ['access_key_id !', 'secret_access_key !', 'session_token'], []]])
  expect(fields.find(({ name }) => name === 'most_megabytes')).toMatchObject({ usual: 20, least: 1, most: 10_000 })
})

test('the form of Databricks asks for a service principal, and for no more seconds than one call may wait', () => {
  const { port, fields, signIn } = databaseForms().find(({ system }) => system === 'databricks')!
  expect([port, ...fields.map(({ name, isRequired }) => `${name}${isRequired ? ' !' : ''}`)]).toEqual([443, 'host !', 'warehouse_id !', 'catalog !', 'schema', 'client_id !', 'most_seconds', 'most_rows', 'port', 'tls', 'ca', 'time_zone', 'at_once'])
  expect(signIn).toEqual([{ way: 'oauth', secret: [{ name: 'client_secret', isRequired: true, isLong: false }], fields: [] }])
  expect(fields.find(({ name }) => name === 'most_seconds')).toMatchObject({ least: 5, most: 50, usual: 20 })
})

test('the form of BigQuery asks for no secret where the machine has an account of its own', () => {
  const { port, fields, signIn } = databaseForms().find(({ system }) => system === 'bigquery')!
  expect([port, ...fields.map(({ name, isRequired }) => `${name}${isRequired ? ' !' : ''}`)]).toEqual([443, 'project !', 'dataset', 'location !', 'most_seconds', 'most_megabytes', 'most_rows', 'host', 'port', 'tls', 'ca', 'time_zone', 'at_once'])
  expect(signIn).toEqual([{ way: 'machine', secret: [], fields: [] }, { way: 'key', secret: [{ name: 'key', isRequired: true, isLong: true }], fields: [] }])
  expect(fields.find(({ name }) => name === 'host')).toMatchObject({ usual: 'bigquery.googleapis.com' })
})

test('the form of Redshift asks for an account only where there is a password, and for the cluster only where the address does not say it', () => {
  const { port, fields, signIn } = databaseForms().find(({ system }) => system === 'redshift')!
  const written = (some: typeof fields) => some.map(({ name, isRequired }) => `${name}${isRequired ? ' !' : ''}`)
  expect([port, ...written(fields)]).toEqual([5439, 'host !', 'port', 'database !', 'schema', 'most_seconds', 'most_rows', 'tls', 'ca', 'time_zone', 'at_once'])
  const ofAws = ['region', 'cluster', 'workgroup', 'role', 'external_id', 'credentials_url', 'sts_url']
  expect(signIn.map(({ way, secret, fields: own }) => [way, secret.map(({ name }) => name), written(own)])).toEqual([
    ['password', ['password'], ['user !']], ['machine', [], ofAws], ['access_key', ['access_key_id', 'secret_access_key', 'session_token'], ofAws],
  ])
})

test('the form of Snowflake asks for each way to sign in what belongs to it, and offers the limits that hold when nobody writes one', () => {
  const { port, fields, signIn } = databaseForms().find(({ system }) => system === 'snowflake')!
  const written = (some: typeof fields) => some.map(({ name, isRequired }) => `${name}${isRequired ? ' !' : ''}`)
  expect([port, ...written(fields)]).toEqual([443, 'host !', 'account', 'warehouse !', 'database !', 'schema', 'role', 'most_seconds', 'most_megabytes', 'most_rows', 'port', 'tls', 'ca', 'time_zone', 'at_once'])
  expect(signIn.map(({ way, secret, fields: own }) => [way, secret.map(({ name }) => name), written(own)])).toEqual([
    ['key_pair', ['private_key', 'private_key_password'], ['user !']],
    ['oauth', ['client_secret'], ['token_url !', 'client_id !', 'scope']],
  ])
  expect(fields.filter(({ usual }) => usual !== undefined).map(({ name, usual }) => [name, usual])).toEqual([['most_seconds', 20], ['most_megabytes', 500], ['most_rows', 1_000], ['tls', 'verify']])
})
