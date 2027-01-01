/**
 * Each database for the check of a connection (RDY-4), with nothing in it: the free program in a container, or our made-up copy of a warehouse that runs
 * only in the cloud. With a login that reads, and a second one that may make a schema.
 */
import { randomBytes } from 'node:crypto'
import { openBigQueryShop, openDatabricksShop, openRedshiftShop, openSnowflakeShop, startWarehouse, storeUrl } from '../../../connectors/sql/__tests__/warehouses-world.ts'
import { createSqlConnector, type SqlSettings, SqlSettingsSchema } from '../../../connectors/sql/index.ts'
import type { AppSystem, SystemName } from '../../../connectors/sql/settings.ts'
import { databaseDoor, type DatabaseDoor } from '../../../connectors/sql/proof/index.ts'
import type { Around } from '../../../connectors/sql/driver.ts'
import type { Setup } from '../../../connectors/sql/proof/with-setup.ts'

export interface DatabaseToProve {
  /** `program`: the one that companies run themselves. `made_up`: our copy. */
  with: 'program' | 'made_up'
  settings: SqlSettings
  password: string
  setup: Setup
  /** Has the administrator of the server run something. */
  run(statement: string): Promise<unknown>
  close(): Promise<void>
  /** Where the door asks, when it is not the internet. */
  fetch?: Around['fetch']
  /** Of a system that is no database: whose records somebody would name for the check. */
  object?: string
}
const READER = 'nexgile_check_reader'
const ZONE = 'Europe/Berlin'
const around = (area: string): Setup['around'] => ({ fetch: (input, init) => fetch(input, init), now: () => new Date(), kept: new Map(), area })
const settingsOf = (settings: object): SqlSettings => SqlSettingsSchema.parse(settings)
const newPassword = (): string => `Px9!${randomBytes(12).toString('hex')}`

const OPENED: Record<SystemName, () => Promise<DatabaseToProve>> = {
  postgresql: () => overPostgres(),
  mysql: () => overMysql('mysql'),
  mariadb: () => overMysql('mariadb'),
  oracle: () => overMysql('oracle'),
  async sqlserver() {
    const { startSqlServer } = await import('../../../testing/sqlserver.ts')
    const server = await startSqlServer()
    try {
      const password = newPassword()
      await server.script('master', 'create database proving')
      await server.script('master', `create login ${READER} with password = '${password}'`)
      await server.script('proving', `create user ${READER} for login ${READER}`)
      const url = new URL(server.urlOf('proving'))
      const base = { system: 'sqlserver', host: url.hostname, port: Number(url.port), database: 'proving', tls: 'off' }
      return {
        with: 'program', settings: settingsOf({ ...base, user: READER, time_zone: ZONE }), password,
        setup: { settings: settingsOf({ ...base, user: 'sa' }), password: decodeURIComponent(url.password), reader: READER, around: around('setup') },
        run: (statement) => server.script('proving', statement), close: () => server.stop(),
      }
    } catch (error) {
      await server.stop()
      throw error
    }
  },
  snowflake: async () => overCopy(await openSnowflakeShop(await startWarehouse.snowflake())),
  databricks: async () => overCopy(await openDatabricksShop(await startWarehouse.databricks())),
  redshift: async () => overCopy(await openRedshiftShop(await startWarehouse.redshift())),
  async bigquery() {
    const fake = await startWarehouse.bigquery()
    const shop = await openBigQueryShop(fake)
    const { client_email: mail } = JSON.parse(shop.administrator.password) as { client_email: string }
    await fake.run(`gcloud projects add-iam-policy-binding ${fake.project} --member "serviceAccount:${mail}" --role roles/bigquery.admin`)
    return overCopy(shop)
  },
  async mongodb() {
    const { startMongo } = await import('../../../testing/mongo.ts')
    const { openMongoShop } = await import('../../../connectors/sql/__tests__/mongo-world.ts')
    const server = await startMongo()
    const shop = await openMongoShop(server)
    return {
      with: 'program', settings: shop.settings, password: shop.secret, run: () => Promise.reject(new Error('A MongoDB takes no statements.')),
      setup: { settings: settingsOf({ ...shop.settings, user: server.user, auth_database: undefined }), password: server.password, reader: null, around: around('setup') },
      close: async () => { await shop.close(); await server.stop() },
    }
  },
  async dynamodb() {
    const { readsOnly, startDynamo } = await import('../../../../../../infra/dev/fake-warehouses/dynamodb.ts')
    const { openDynamoShop } = await import('../../../connectors/sql/__tests__/dynamo-world.ts')
    const fake = await startDynamo()
    const shop = await openDynamoShop(fake)
    const [admin, reader] = [shop.login('setup', [{ actions: ['*'] }]), shop.login('reader', readsOnly('*'))]
    return {
      with: 'made_up', settings: settingsOf(reader.settings), password: reader.password, run: () => Promise.reject(new Error('A DynamoDB takes no statements.')),
      setup: { settings: settingsOf(admin.settings), password: admin.password, reader: null, around: around('setup') }, close: () => shop.close(),
    }
  },
  salesforce: () => overApp('salesforce'), sap: () => overApp('sap'), servicenow: () => overApp('servicenow'), dynamics: () => overApp('dynamics'),
}
/** Nothing is made there, so the check has no second login. */
async function overApp(system: AppSystem): Promise<DatabaseToProve> {
  const { startFakeApps } = await import('../../../../../../infra/dev/fake-apps.ts')
  const { startFakeBusiness } = await import('../../../../../../infra/dev/fake-business.ts')
  const { CONNECTIONS } = await import('../../../connectors/sql/apps/__tests__/connections.ts')
  const { NAMES, SERVICE } = await import('../../../connectors/sql/apps/__tests__/sap-world.ts')
  const [apps, business] = await Promise.all([startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 })])
  const { settings, password, fetch: by } = await CONNECTIONS[system]({ apps, business }, { time_zone: ZONE })
  return {
    with: 'made_up', settings, password, run: () => Promise.reject(new Error('Nothing is ever changed there.')), fetch: by, ...(system === 'sap' && { object: `${SERVICE}.${NAMES.Opportunity}` }),
    setup: { settings, password, reader: null, around: { ...around('setup'), fetch: by } }, close: async () => { await Promise.all([apps.stop(), business.stop()]) },
  }
}
/** `shop`: a copy of a warehouse that a test has opened itself, to let something happen to it. */
export const openDatabaseToProve = async (system: SystemName, shop?: Shop): Promise<DatabaseToProve> => (shop ? overCopy(shop) : OPENED[system]())

async function overPostgres(): Promise<DatabaseToProve> {
  const { default: pg } = await import('pg')
  const url = new URL(storeUrl())
  const server = new pg.Client({ connectionString: url.href })
  await server.connect()
  // the server serves many tests at once, and the script of a page names the same schema each time, so each test has a database of its own
  const own = randomBytes(4).toString('hex')
  const [reader, password, database] = [`${READER}_${own}`, newPassword(), `nexgile_proof_${own}`]
  await server.query(`create database ${database}`)
  url.pathname = `/${database}`
  const admin = new pg.Client({ connectionString: url.href })
  await admin.connect()
  await admin.query(`create role ${reader} login password '${password}'`)
  const base = { system: 'postgresql', host: url.hostname, port: Number(url.port || 5432), database, tls: 'off' }
  return {
    with: 'program', settings: settingsOf({ ...base, user: reader, time_zone: ZONE }), password,
    // a server for tests that lets everybody in has no word for its administrator
    setup: { settings: settingsOf({ ...base, user: decodeURIComponent(url.username) }), password: decodeURIComponent(url.password) || 'none', reader, around: around('setup') },
    run: (statement) => admin.query(statement),
    close: async () => {
      await admin.end()
      await server.query(`drop database ${database} with (force)`)
      await server.query(`drop role ${reader}`)
      await server.end()
    },
  }
}

async function overMysql(system: 'mysql' | 'mariadb' | 'oracle'): Promise<DatabaseToProve> {
  const { openAdmin, startDatabase } = await import('../../../testing/databases.ts')
  const server = await startDatabase(system)
  try {
    const admin = await openAdmin(system, server)
    const [isOracle, password] = [system === 'oracle', newPassword().replace('!', 'x')]
    if (isOracle) {
      await admin.run(`create user ${READER} identified by "${password}"`)
      await admin.run(`grant create session to ${READER}`)
    } else {
      await admin.run(`create user '${READER}'@'%' identified by '${password}'`)
      await admin.run('create database nothing_there')
      await admin.run(`grant select on nothing_there.* to '${READER}'@'%'`)
    }
    const base = { system, host: server.host, port: server.port, database: isOracle ? server.service : 'nothing_there', tls: 'off' }
    return {
      with: 'program', settings: settingsOf({ ...base, user: READER, time_zone: ZONE }), password,
      setup: { settings: settingsOf({ ...base, user: server.user }), password: server.password, reader: READER, around: around('setup') },
      run: (statement) => admin.run(statement), close: async () => { await admin.close(); await server.stop() },
    }
  } catch (error) {
    await server.stop()
    throw error
  }
}

type Shop = Awaited<ReturnType<typeof openSnowflakeShop | typeof openDatabricksShop | typeof openBigQueryShop | typeof openRedshiftShop>>
function overCopy({ administrator, connections, reader, fake, close }: Shop): DatabaseToProve {
  const { settings, password } = connections.warehouse!
  return {
    with: 'made_up', settings: settingsOf({ ...settings, most_seconds: 20 }), password: password!, setup: { settings: settingsOf(administrator.settings), password: administrator.password!, reader, around: around('setup') },
    run: (statement) => fake.run(statement), close: async () => { await close() },
  }
}

/** The door that the agents of an area would have. */
export function doorOfDatabase({ settings, password, fetch: by }: Pick<DatabaseToProve, 'settings' | 'password' | 'fetch'>): { door: DatabaseDoor; close(): void } {
  const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password }), ...(by && { fetch: by }) })
  return { door: databaseDoor(connector, { areaId: 'sales', connection: 'to-prove', settings }), close: () => connector.close() }
}
