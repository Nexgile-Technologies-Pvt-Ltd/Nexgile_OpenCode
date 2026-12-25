/** What the Runtime and the command line say to a driver, and what they make of its answer. The databases themselves: `sql-reader`. */
import { expect, test } from 'bun:test'
import { ConnectionLost, postgresLimits, SqlFailed, sqlServerAddress, sqlServerBatch, sqlServerFailure, WrongAddress } from '../index.ts'

test('the address of a SQL Server: a port or an instance, signs in a password, and encrypted if nobody says otherwise', () => {
  expect(sqlServerAddress('sqlserver://reads:p%40ss%2Fword@db.acme.test/orders')).toEqual({ server: 'db.acme.test', userName: 'reads', password: 'p@ss/word', database: 'orders', port: 1433, encrypt: true, trustServerCertificate: false })
  expect(sqlServerAddress('mssql://reads:x@db.acme.test:14330/Lager%202?encrypt=false&trustServerCertificate=true')).toMatchObject({ database: 'Lager 2', port: 14330, encrypt: false, trustServerCertificate: true })
  const named = sqlServerAddress('sqlserver://reads:x@db.acme.test?instance=SALES')
  expect([named.instanceName, 'port' in named, 'database' in named]).toEqual(['SALES', false, false])
  expect(sqlServerAddress('sqlserver://reads:x@[::1]/orders').server).toBe('::1')
})

test('a word in the address that nobody knows is no secret way to switch encryption off', () => {
  expect(() => sqlServerAddress('sqlserver://reads:x@db.acme.test/orders?Encrypt=false')).toThrow(WrongAddress)
  expect(() => sqlServerAddress('sqlserver://reads:x@db.acme.test/orders?encrypt=no')).toThrow('"encrypt" in the address of the database is true or false.')
})

test('each query has limits, and nothing it does stays', () => {
  expect(postgresLimits(10_000)).toBe('set local statement_timeout = 10000; set local lock_timeout = 2000; set local search_path = pg_catalog, pg_temp')
  expect(postgresLimits(500)).toContain('lock_timeout = 500')
  expect(sqlServerBatch('select 1')).toMatch(/begin transaction; select 1; if @@trancount > 0 rollback transaction;$/)
})

test('an error of a query is not the end of the connection, and the other way round', () => {
  const failure = (more: object, query?: boolean) => sqlServerFailure(Object.assign(new Error('as the server says it'), more), query)
  const code = (error: Error) => (error instanceof SqlFailed ? error.code : error.constructor)
  expect(code(failure({ number: 229, class: 14 }, true))).toBe('229')
  expect(code(failure({ code: 'ELOGIN' }))).toBe('18456')
  expect(code(failure({ code: 'ETIMEOUT' }))).toBe(ConnectionLost)
  expect(code(failure({ code: 'ETIMEOUT' }, true))).not.toBe(ConnectionLost)
  for (const more of [{ number: 6005, class: 10 }, { number: 596, class: 21 }, { code: 'ESOCKET' }]) expect(code(failure(more, true))).toBe(ConnectionLost)
  // the first of several messages is the reason
  expect(failure({ errors: [Object.assign(new Error('No right to read sales.secret'), { number: 229 }), Object.assign(new Error('Nothing was done'), { number: 3621 })] }, true).message).toBe('No right to read sales.secret')
})
