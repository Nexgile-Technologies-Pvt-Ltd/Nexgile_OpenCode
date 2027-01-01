import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import pg from 'pg'
import { Parcels } from '../src/parcels.mjs'

let container
let db
let parcels

before(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start()
  db = new pg.Client({ connectionString: container.getConnectionUri() })
  await db.connect()
  parcels = new Parcels(db)
  await parcels.setUp()
})

after(async () => {
  await db?.end()
  await container?.stop()
})

test('a parcel waits until it is sent, and is sent once', async () => {
  await parcels.add('A-1', 'Lund')
  await parcels.add('A-2', 'LUND')
  assert.deepEqual(await parcels.waitingFor('lund'), ['A-1', 'A-2'])
  assert.equal(await parcels.send('A-1'), true)
  assert.equal(await parcels.send('A-1'), false)
  assert.deepEqual(await parcels.waitingFor('Lund'), ['A-2'])
})

test('two parcels never have the same code', async () => {
  await parcels.add('B-1', 'Porto')
  await assert.rejects(parcels.add('B-1', 'Oslo'), { code: '23505' })
})
