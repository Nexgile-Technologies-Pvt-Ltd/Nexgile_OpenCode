/** WIS-4 (#2366): the made-up Snowflake, Databricks, BigQuery and Redshift (infra/dev/fake-warehouses), asked over the platform. */
import { expect, test } from 'bun:test'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from '../../../../../packages/agent-runtime/src/connectors/sql/__tests__/warehouses-world.ts'
import { bodyOf, goesTheWay, type ShopOfPeople, systemTests, type SystemWorld } from './systems-tests.ts'

const TB = 1e12
interface Sized {
  sizes: Map<string, { stated: number; read: number }> | Map<string, { stated?: number; read: number }>
  signOut(): void
}
/** What every warehouse that is paid by the question or the hour does. */
function paid(world: () => SystemWorld, fake: () => Sized, name = 'sales.orders') {
  test('a question that would read 5 TB is not asked, and says how much it is', async () => {
    const { x, sales } = world()
    const sizes = fake().sizes as Map<string, { stated: number; read: number }>
    sizes.set(name, { stated: 5 * TB, read: 5 * TB })
    try {
      const asked = await x.ask(sales.id, 'select id from orders')
      expect(asked).toMatchObject({ state: 'over_limit', reason: 'bytes', answer: null })
      // Databricks says it with one digit behind the point, in TiB
      expect(Math.abs(asked.statedBytes! - 5 * TB) / TB).toBeLessThan(0.1)
      expect(asked.message).toMatch(/would read (5|4\.9) TB, and the limit of the connection for one question is 10 GB/)
      sizes.set(name, { stated: 3e9, read: 2e9 })
      await x.change(sales.id, { price: { perTerabyte: 5, perHour: null } })
      expect(await x.ask(sales.id, 'select id from orders')).toMatchObject({ state: 'ok', reason: null })
      expect((await x.get(sales.id, x.P.editor)).myDayBytes).toBeGreaterThan(1.9e9)
    } finally {
      sizes.delete(name)
    }
  })
  test('a sign-in that ended in between is made anew', async () => {
    const { x, sales } = world()
    expect((await x.ask(sales.id, 'select id from orders')).state).toBe('ok')
    fake().signOut()
    // a key signs with the time in whole seconds, and what it signed in the second of the end is refused
    await Bun.sleep(1_100)
    // the clock of these tests stands still
    x.w.clock.now = Date.now()
    expect((await x.ask(sales.id, 'select id from orders')).state).toBe('ok')
  })
}
/** How long a warehouse needs to wake, in thousandths of a second: `WAKES_MS=40000` for one that is slow. */
const WAKES_MS = Number(process.env.WAKES_MS ?? 6_000)
/** One that has nothing to do goes to sleep, and the first question wakes it. */
function sleeps(world: () => SystemWorld, putToSleep: (ms: number, warehouse: string) => void) {
  test('a warehouse that sleeps is waited for', async () => {
    const { x, sales } = world()
    putToSleep(WAKES_MS, String((sales.settings as { warehouse?: string } | null)?.warehouse))
    const from = Date.now()
    expect(await x.ask(sales.id, 'select id from orders')).toMatchObject({ state: 'ok', reason: null })
    expect(Date.now() - from).toBeGreaterThan(WAKES_MS - 1_000)
  }, WAKES_MS + 60_000)
}
/** The key, the password or the secret of the account holds no more, as after its last day. `renew` gives the account another one and says it. */
function ends(world: () => SystemWorld, fake: () => Sized, renew: (settings: Record<string, unknown>, before: string) => Promise<string>) {
  test('a key that has ended is said, nobody asks with it any more, and another one opens it again', async () => {
    const { x, sales, shop } = world()
    const { settings, password } = shop.connections.warehouse as { settings: Record<string, unknown>; password: string }
    const next = await renew(settings, password)
    fake().signOut()
    await Bun.sleep(1_100)
    x.w.clock.now = Date.now()
    const asked = await x.ask(sales.id, 'select id from orders')
    expect(asked).toMatchObject({ state: 'failed', answer: null })
    await x.call(x.P.admin, 'POST', `${x.at(sales.id)}/check`, undefined, 202)
    // one that did not let us in is tried once in half a minute (ACR-9), and with another key at once
    await x.halfAMinute()
    await x.work()
    const { state, proof } = await x.get(sales.id)
    expect([state, proof!.steps.find((step) => step.state === 'no')?.name]).toEqual(['failing', 'sign_in'])
    expect(await x.ask(sales.id, 'select id from orders')).toMatchObject({ state: 'refused', reason: 'not_ready', answer: null })
    const { way, settings: place, secret } = bodyOf({ settings, password: next }, 'again')
    for (const value of [...Object.values(secret), ...Object.values(bodyOf({ settings, password }, 'before').secret)]) expect(JSON.stringify([asked, proof])).not.toContain(value.slice(0, 40))
    await x.change(sales.id, { place: { way, settings: place, relaySystemId: null, secret } })
    await x.work()
    expect((await x.get(sales.id)).state).toBe('ready')
    expect(await x.ask(sales.id, 'select id from orders')).toMatchObject({ state: 'ok', rows: 6 })
    expect(asked.message).toMatch(/account|sign|password|key/i)
  }, 60_000)
}
const opened = async <F extends Sized & { close(): Promise<void> }>(fake: F, shop: WarehouseShop) => ({ shop: shop as unknown as ShopOfPeople, close: () => fake.close() })

{
  let fake: Awaited<ReturnType<typeof startWarehouse.snowflake>>
  systemTests('snowflake', async () => { fake = await startWarehouse.snowflake(); return opened(fake, await openSnowflakeShop(fake)) }, (world) => {
    paid(world, () => fake, 'SALES.ORDERS')
    sleeps(world, (ms, warehouse) => Object.assign(fake.warehouse(warehouse), { state: 'SUSPENDED', wakesInMs: ms }))
    ends(world, () => fake, async ({ user }) => {
      const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
      const body = publicKey.export({ type: 'spki', format: 'pem' }).toString().replace(/-----[^-]+-----|\s/g, '')
      await fake.run(`alter user ${String(user)} set rsa_public_key = '${body}'`)
      return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    })
    test('as an application, with a token of the sign-in service of the company that holds for a second', async () => {
      const { shop, body } = world()
      const { user, ...rest } = shop.connections.warehouse!.settings as Record<string, unknown>
      const secret = `Secret-of-${randomBytes(12).toString('hex')}`
      await fake.run(`create client chats secret '${secret}' user ${String(user)} seconds 1`)
      const settings = { ...rest, sign_in: 'oauth', token_url: `${fake.url}/_sign-in/oauth2/token`, client_id: 'chats', scope: `session:role:${String(rest.role)}` }
      const open = await goesTheWay(world(), { ...bodyOf({ settings, password: secret }, 'x'), name: body().name }, { schema: 'SALES' })
      await Bun.sleep(1_200)
      expect(await world().x.ask(open.id, 'select id from orders')).toMatchObject({ state: 'ok', rows: 6 })
    }, 60_000)
  })
}
{
  let fake: Awaited<ReturnType<typeof startWarehouse.databricks>>
  systemTests('databricks', async () => { fake = await startWarehouse.databricks(); return opened(fake, await openDatabricksShop(fake)) }, (world) => {
    paid(world, () => fake)
    sleeps(world, (ms) => Object.assign(fake.warehouse, { state: 'STOPPED', startsInMs: ms }))
    ends(world, () => fake, async ({ client_id: id }) => {
      const next = `dose${randomBytes(16).toString('hex')}`
      await fake.run(`alter service principal \`${String(id)}\` secret '${next}'`)
      return next
    })
  })
}
{
  let fake: Awaited<ReturnType<typeof startWarehouse.bigquery>>
  systemTests('bigquery', async () => { fake = await startWarehouse.bigquery(); return opened(fake, await openBigQueryShop(fake)) }, (world) => {
    paid(world, () => fake)
    ends(world, () => fake, (_settings, before) => {
      const { client_email: email, token_uri: at } = JSON.parse(before) as { client_email: string; token_uri: string }
      return Promise.resolve(JSON.stringify({ ...fake.keyOf(email, true), token_uri: at }))
    })
  })
}
{
  let fake: Awaited<ReturnType<typeof startWarehouse.redshift>>
  systemTests('redshift', async () => { fake = await startWarehouse.redshift(); return opened(fake, await openRedshiftShop(fake)) }, (world) => {
    paid(world, () => fake)
    sleeps(world, (ms) => fake.sleep(ms))
    ends(world, () => fake, async ({ user }) => {
      const next = `Aa1${randomBytes(12).toString('hex')}`
      await fake.run(`alter user ${String(user)} password '${next}'`)
      return next
    })
    test('with a key of AWS, which gives a password for an hour, for a cluster and for a workgroup', async () => {
      const { x, shop, body } = world()
      const { user: _, ...rest } = shop.connections.warehouse!.settings as Record<string, unknown>
      for (const place of [{ cluster: fake.api.cluster }, { workgroup: fake.api.workgroup }]) {
        const role = `chats_${randomBytes(3).toString('hex')}`
        await fake.run(`create user "IAMR:${role}" password disable; grant usage on schema sales to "IAMR:${role}"; grant select on sales.orders to "IAMR:${role}"`)
        const key = { accessKeyId: `AKIA${randomBytes(8).toString('hex').toUpperCase()}`, secretAccessKey: randomBytes(20).toString('hex'), role, mayAsk: true }
        fake.api.keys.push(key)
        const settings = { ...rest, sign_in: 'access_key', region: fake.api.region, ...place }
        const password = JSON.stringify({ access_key_id: key.accessKeyId, secret_access_key: key.secretAccessKey })
        const open = await goesTheWay(world(), { ...bodyOf({ settings, password }, 'x'), name: body().name }, {
          // the address of AWS is no field of the page: here it is the made-up one
          before: (id) => x.w.t.admin`update data_connections set settings = settings || ${{ credentials_url: fake.api.url }}::jsonb where id = ${id}`,
        })
        expect(open.account).toBe(`…${key.accessKeyId.slice(-4)}`)
      }
    }, 60_000)
  })
}
