/** WIS-4 (#2366): the made-up Snowflake, Databricks, BigQuery and Redshift (infra/dev/fake-warehouses), asked over the platform. */
import { expect, test } from 'bun:test'
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, type WarehouseShop } from '../../../../../packages/agent-runtime/src/connectors/sql/__tests__/warehouses-world.ts'
import { type AnyShop, systemTests, type SystemWorld } from './systems-tests.ts'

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
const opened = async <F extends Sized & { close(): Promise<void> }>(fake: F, shop: WarehouseShop) => ({ shop: { ...shop, grant: (table: string) => shop.grant(table) } as unknown as AnyShop, close: () => fake.close() })

{
  let fake: Awaited<ReturnType<typeof startWarehouse.snowflake>>
  systemTests('snowflake', async () => { fake = await startWarehouse.snowflake(); return opened(fake, await openSnowflakeShop(fake)) }, (world) => {
    paid(world, () => fake, 'SALES.ORDERS')
    sleeps(world, (ms, warehouse) => Object.assign(fake.warehouse(warehouse), { state: 'SUSPENDED', wakesInMs: ms }))
  })
}
{
  let fake: Awaited<ReturnType<typeof startWarehouse.databricks>>
  systemTests('databricks', async () => { fake = await startWarehouse.databricks(); return opened(fake, await openDatabricksShop(fake)) }, (world) => {
    paid(world, () => fake)
    sleeps(world, (ms) => Object.assign(fake.warehouse, { state: 'STOPPED', startsInMs: ms }))
  })
}
{
  let fake: Awaited<ReturnType<typeof startWarehouse.bigquery>>
  systemTests('bigquery', async () => { fake = await startWarehouse.bigquery(); return opened(fake, await openBigQueryShop(fake)) }, (world) => paid(world, () => fake))
}
{
  let fake: Awaited<ReturnType<typeof startWarehouse.redshift>>
  systemTests('redshift', async () => { fake = await startWarehouse.redshift(); return opened(fake, await openRedshiftShop(fake)) }, (world) => {
    paid(world, () => fake)
    sleeps(world, (ms) => fake.sleep(ms))
  })
}
