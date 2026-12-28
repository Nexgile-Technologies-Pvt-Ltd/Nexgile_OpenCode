/** How the connector comes into a Redshift: with a password for an hour that AWS gives to one of its own roles, and what it does when there is no line, no room or no password. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import type { AwsKey, FakeRedshift } from '../../../../../../infra/dev/fake-warehouses/redshift.ts'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { createSqlConnector, type SqlConnector } from '../index.ts'
import { allEnded } from '../warehouse/asked.ts'
import { codeOf, idsOf, query } from './system-tests.ts'
import { openRedshiftShop, startWarehouse, type WarehouseShop } from './warehouses-world.ts'
import { callOf } from './world.ts'

const ALL = ['r-1', 'r-2', 'r-3']
const ORDERS: JsonObject = { table: 'shop.orders', columns: { id: 'order_no' }, order: [{ column: 'order_no', direction: 'up' }], limit: 10 }
const keyOf = (role: string, mayAsk = true): AwsKey => ({ accessKeyId: `AKIA${randomBytes(8).toString('hex').toUpperCase()}`, secretAccessKey: randomBytes(20).toString('hex'), role, mayAsk })
const secretFrom = ({ accessKeyId, secretAccessKey, sessionToken }: AwsKey): string => JSON.stringify({ access_key_id: accessKeyId, secret_access_key: secretAccessKey, ...(sessionToken !== undefined && { session_token: sessionToken }) })

let fake: FakeRedshift
let shop: WarehouseShop<FakeRedshift>
const open: SqlConnector[] = []
beforeAll(async () => {
  fake = await startWarehouse.redshift()
  shop = await openRedshiftShop(fake)
}, 60_000)
afterEach(async () => {
  fake.settle()
  fake.sleep(0)
  fake.api.holds = 900
  for (const connector of open.splice(0)) connector.close()
  await allEnded()
})
afterAll(async () => {
  await shop?.close()
  await fake?.close()
}, 30_000)

/** A connector that knows nothing yet. */
function reader(settings: JsonObject, secret: string): { connector: SqlConnector; read(operation?: JsonObject, timeoutMs?: number): Promise<ToolOutcome> } {
  const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password: secret }) })
  open.push(connector)
  return { connector, read: (operation = ORDERS, timeoutMs = 10_000) => connector.read(callOf(operation, {}, { timeoutMs, wakeMs: 0, outputSchema: null })) }
}
const ofAws = (more: JsonObject): JsonObject => {
  const { user: _, ...settings } = shop.settings as unknown as JsonObject
  return { ...settings, sign_in: 'access_key', region: fake.api.region, credentials_url: fake.api.url, ...more }
}
/** A role of AWS with an account of the database that may read. */
async function aRole(role = `reads_${randomBytes(3).toString('hex')}`): Promise<AwsKey> {
  await fake.run(`create user "IAMR:${role}" password disable; grant usage on schema shop to "IAMR:${role}"; grant select on shop.orders to "IAMR:${role}"`)
  const key = keyOf(role)
  fake.api.keys.push(key)
  return key
}
const asked = (what: RegExp) => fake.calls.filter(({ method, path }) => what.test(`${method} ${path}`)).length

describe('a password for a while from AWS', () => {
  test('of a cluster and of a workgroup: it is asked for once for many reads, and the account is the one of the role', async () => {
    for (const place of [{ cluster: fake.api.cluster }, { workgroup: fake.api.workgroup }] as JsonObject[]) {
      const key = await aRole()
      const { connector, read } = reader(ofAws({ ...place, at_once: 3 }), secretFrom(key))
      const before = asked(/^POST \/$/)
      const outcomes = await Promise.all(Array.from({ length: 6 }, () => read()))
      expect({ place, found: outcomes.map(idsOf) }).toEqual({ place, found: outcomes.map(() => ALL) })
      expect(asked(/^POST \/$/) - before).toBe(1)
      expect(fake.questions().filter(({ user }) => user === `IAMR:${key.role}`).length).toBeGreaterThan(5)
      expect(await connector.test({ areaId: 'sales', connection: 'warehouse' })).toMatchObject({ ok: true })
    }
  }, 30_000)

  test('of the role that the machine has, without anything that somebody keeps', async () => {
    const key = await aRole()
    fake.api.keys.unshift({ ...key, sessionToken: 'made-up-session' })
    fake.api.keys.splice(fake.api.keys.indexOf(key), 1)
    const names = ['AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_CONFIG_FILE'] as const
    const before = names.map((name) => [name, process.env[name]] as const)
    for (const name of names) delete process.env[name]
    Object.assign(process.env, { AWS_CONTAINER_CREDENTIALS_FULL_URI: `${fake.api.url}/machine`, AWS_SHARED_CREDENTIALS_FILE: '/nowhere', AWS_CONFIG_FILE: '/nowhere' })
    try {
      expect(idsOf(await reader(ofAws({ cluster: fake.api.cluster, sign_in: 'machine' }), '').read())).toEqual(ALL)
    } finally {
      for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value
    }
  }, 20_000)

  test('of a role in another account of AWS, which its owner lets us take with a word', async () => {
    const gives = { ...(await aRole()), sessionToken: 'made-up-session' }
    fake.api.keys.pop()
    const own = keyOf('ourselves', false)
    fake.api.keys.push(own)
    const role = `arn:aws:iam::123456789012:role/${gives.role}`
    fake.api.roles.push({ arn: role, externalId: 'x-4711', gives })
    const settings = (external_id: string) => ofAws({ cluster: fake.api.cluster, role, external_id, sts_url: `${fake.api.url}/sts` })
    expect(idsOf(await reader(settings('x-4711'), secretFrom(own)).read())).toEqual(ALL)
    expect(await reader(settings('another'), secretFrom(own)).read()).toMatchObject({ kind: expect.stringMatching(/^(not_sent|refused)$/), message: expect.stringContaining('"external_id"') })
  }, 20_000)

  test('one that has ended is not used for another line, and one that Redshift refuses is asked for again, once', async () => {
    const key = await aRole()
    const { read } = reader(ofAws({ cluster: fake.api.cluster }), secretFrom(key))
    const before = asked(/^POST \/$/)
    // it ends within the two minutes in which nobody begins with it any more
    fake.api.holds = 100
    expect(idsOf(await read())).toEqual(ALL)
    fake.signOut()
    expect(idsOf(await read())).toEqual(ALL)
    expect(asked(/^POST \/$/) - before).toBe(2)
    // and here the clocks of the two do not agree
    fake.api.holds = 900
    fake.signOut()
    expect(idsOf(await read())).toEqual(ALL)
    fake.forget()
    fake.signOut()
    expect(idsOf(await read())).toEqual(ALL)
    expect(asked(/^POST \/$/) - before).toBe(4)
  }, 20_000)

  test('what AWS refuses is said with what to do, and without the key', async () => {
    const key = await aRole()
    const stranger = keyOf('nobody')
    const mayNot = keyOf('may_not', false)
    fake.api.keys.push(mayNot)
    for (const [settings, who, says] of [
      [{ cluster: fake.api.cluster }, stranger, /AWS does not accept the access key/],
      [{ workgroup: fake.api.workgroup }, stranger, /AWS does not accept the access key/],
      [{ cluster: fake.api.cluster }, { ...key, secretAccessKey: 'another-one' }, /AWS does not accept the access key/],
      [{ cluster: fake.api.cluster }, mayNot, /It needs the right "redshift:GetClusterCredentialsWithIAM"/],
      [{ workgroup: fake.api.workgroup }, mayNot, /It needs the right "redshift-serverless:GetCredentials"/],
      [{ cluster: 'gone' }, key, /AWS knows the cluster "gone" not in eu-central-1/],
      [{ workgroup: 'gone' }, key, /AWS knows the workgroup "gone" not in eu-central-1/],
    ] as const) {
      const outcome = await reader(ofAws(settings), secretFrom(who)).read()
      expect({ settings, outcome }).toEqual({ settings, outcome: { kind: 'refused', code: 'no_login', message: expect.stringMatching(says) as unknown as string } })
      expect(JSON.stringify(outcome)).not.toContain(who.secretAccessKey)
    }
  }, 20_000)

  test('a service of AWS that has a bad moment is asked again with growing pauses, and one that stays away is said within the time of the read', async () => {
    const key = await aRole()
    for (const fault of ['too_many', 'unavailable', 'broken'] as const) {
      fake.order({ fault, times: 2, path: 'POST /' })
      const outcome = await reader(ofAws({ cluster: fake.api.cluster }), secretFrom(key)).read()
      expect({ fault, found: idsOf(outcome) }).toEqual({ fault, found: ALL })
    }
    fake.order({ fault: 'unavailable', times: 1_000, path: 'POST /' })
    const begin = Date.now()
    expect(codeOf(await reader(ofAws({ cluster: fake.api.cluster }), secretFrom(key)).read(ORDERS, 2_000))).toMatch(/^not_sent (busy|timeout)$/)
    expect(Date.now() - begin).toBeLessThan(3_000)
  }, 30_000)
})

describe('the line', () => {
  const own = () => reader(shop.settings as unknown as JsonObject, shop.secret)

  test('when there is no room for one more, or it is starting, a read waits for its turn and asks once', async () => {
    for (const fault of ['too_many', 'unavailable'] as const) {
      fake.order({ fault, times: 3, path: 'CONNECT' })
      const before = fake.questions().length
      expect({ fault, found: idsOf(await own().read()) }).toEqual({ fault, found: ALL })
      expect(fake.questions().slice(before).filter(({ text }) => text.includes('"order_no"')).length).toBe(1)
    }
  }, 20_000)

  test('when it goes before the question was asked, another one is taken. When it goes after that, the question is not asked twice', async () => {
    const { read } = own()
    expect(idsOf(await read())).toEqual(ALL)
    fake.signOut()
    expect(idsOf(await read())).toEqual(ALL)
    for (const fault of ['broken', 'lost_answer', 'unavailable'] as const) {
      const before = fake.questions().length
      fake.order({ fault, times: 1, path: 'QUESTION' })
      expect({ fault, code: codeOf(await read()) }).toEqual({ fault, code: 'not_known connection_lost' })
      expect(fake.questions().slice(before).filter(({ text }) => text.includes('"order_no"')).length).toBeLessThan(2)
      expect(idsOf(await read())).toEqual(ALL)
    }
  }, 20_000)

  test('a password that Redshift keeps with SHA-256 is said as such, because only its own programs can sign in with it', async () => {
    const [user, password] = [`digest_${randomBytes(3).toString('hex')}`, `Pass1${randomBytes(8).toString('hex')}`]
    await fake.run(`create user ${user} password 'sha256|${password}'`)
    expect(await reader({ ...(shop.settings as unknown as JsonObject), user }, password).read()).toMatchObject({ kind: 'refused', code: 'no_login', message: expect.stringContaining('SHA-256') })
  })
})

describe('names', () => {
  test('of a table that was made with capitals, and of one that differs from another only by them', async () => {
    await fake.run('set enable_case_sensitive_identifier to true; create table shop."Late Orders" ("Order No" varchar(20), "order no" varchar(20)); insert into shop."Late Orders" values (\'A-1\', \'a-1\'); create table shop."late orders" (id int)')
    await fake.run('grant select on all tables in schema shop to ' + shop.reader)
    const { read } = reader(shop.settings as unknown as JsonObject, shop.secret)
    expect(await read({ table: 'shop.Late Orders', columns: { large: 'Order No', small: 'order no' }, limit: 5 })).toMatchObject({ kind: 'done', output: [{ large: 'A-1', small: 'a-1' }] })
    expect(await read({ table: 'shop.late orders', columns: { id: 'id' }, limit: 5 })).toMatchObject({ kind: 'done', output: [] })
    // the names in the text of a person are read as Redshift is set up, and there they lose their capitals
    expect(codeOf(await read(query('select "Order No" as id from "shop"."Late Orders"')))).toBe('refused no_column')
    expect(await read(query('select "ORDER_NO" as "Id" from "SHOP"."Orders" order by 1 limit 1'))).toMatchObject({ kind: 'done', output: [{ id: 'r-1' }] })
  }, 20_000)
})
