/** What the Runtime and the command line say to a driver, and what they make of its answer. The databases themselves: `sql-reader`. */
import { expect, test } from 'bun:test'
import { ConnectionLost, hostAddress, isNoLogin, MYSQL_TIMEOUT, mysqlBegin, mysqlFailure, mysqlVersion, ORACLE_TIMEOUT, oracleConnectText, oracleFailure, postgresLimits, SqlFailed, sqlServerAddress, sqlServerBatch, sqlServerFailure, WrongAddress, wrongMysql } from '../index.ts'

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

test('the address of a MySQL, a MariaDB and an Oracle: encrypted if nobody says otherwise, and with the name of a database or a service', () => {
  expect(hostAddress('mysql://reads:p%40ss%2Fword@db.acme.test/orders')).toEqual({ host: 'db.acme.test', port: null, user: 'reads', password: 'p@ss/word', database: 'orders', encrypt: true })
  expect(hostAddress('mariadb://reads:x@[::1]:3307/Lager%202?encrypt=false')).toMatchObject({ host: '::1', port: 3307, database: 'Lager 2', encrypt: false })
  for (const [address, says] of [['mysql://a:x@h/d?ssl=false', '"ssl"'], ['mysql://a:x@h/d?encrypt=0', 'is true or false'], ['mysql://a:x@h', 'the database'], ['oracle://a:x@h/', 'the service'], ['oracle://a:x@h/X)(PORT=1', 'signs that no service has']] as const) {
    expect(() => hostAddress(address)).toThrow(WrongAddress)
    expect(() => hostAddress(address)).toThrow(says)
  }
  expect(oracleConnectText(hostAddress('oracle://a:x@db.acme.test/ORDERS'), 5)).toContain('(PROTOCOL=tcps)(HOST=db.acme.test)(PORT=2484)')
  expect(oracleConnectText(hostAddress('oracle://a:x@db.acme.test/ORDERS?encrypt=false'), 5)).toContain('(PROTOCOL=tcp)(HOST=db.acme.test)(PORT=1521)')
})

test('a session of MySQL and of MariaDB has the same limits in the words of each, and begins a transaction that may only read', () => {
  const [mysql, mariadb] = [mysqlBegin('mysql', 1_500.4), mysqlBegin('mariadb', 1_500, { quotes: true, rows: 6 })]
  expect(mysql).toContain('max_execution_time = 1501')
  expect(mariadb).toContain('max_statement_time = 1.500')
  expect(mysql).not.toContain('ANSI_QUOTES')
  expect(mariadb).toContain('ANSI_QUOTES')
  expect(mariadb).toContain('sql_select_limit = 6')
  for (const begin of [mysql, mariadb]) {
    expect(begin).toEndWith('start transaction read only')
    expect(begin).not.toContain('NO_BACKSLASH_ESCAPES')
  }
  // 0 would mean no limit at all
  expect(mysqlBegin('mysql', 0.2)).toContain('max_execution_time = 1;')
})

test('which server answers, and whether it is new enough', () => {
  expect(mysqlVersion('8.4.3')).toEqual({ isMariaDb: false, version: '8.4.3', isOldEnough: true })
  expect(mysqlVersion('5.5.5-10.6.18-MariaDB-log')).toEqual({ isMariaDb: true, version: '10.6.18', isOldEnough: true })
  expect(wrongMysql('8.0.36-28-log', 'mysql')).toBeNull()
  expect(wrongMysql('11.4.2-MariaDB', 'mariadb')).toBeNull()
  expect(wrongMysql('5.7.44', 'mysql')).toBe('This connection needs MySQL 8.0 or later.')
  expect(wrongMysql('10.5.26-MariaDB', 'mariadb')).toBe('This connection needs MariaDB 10.6 or later.')
  expect(wrongMysql('10.6.18-MariaDB', 'mysql')).toStartWith('This database is MariaDB and not MySQL.')
  expect(wrongMysql('8.4.3', 'mariadb')).toStartWith('This database is MySQL and not MariaDB.')
})

test('an error of MySQL and of Oracle: the query, the time, or the connection', () => {
  const code = (error: Error) => (error instanceof SqlFailed ? error.code : error.constructor)
  const mysql = (more: object) => code(mysqlFailure(Object.assign(new Error('as the server says it'), more)))
  expect([mysql({ errno: 1142 }), mysql({ errno: 1317 }), mysql({ errno: 1927 }), mysql({ errno: -111, code: 'ECONNREFUSED' }), mysql({ code: 'PROTOCOL_CONNECTION_LOST' })]).toEqual(['1142', MYSQL_TIMEOUT, ConnectionLost, ConnectionLost, ConnectionLost])
  const oracle = (message: string, more: object = {}) => oracleFailure(Object.assign(new Error(message), more))
  expect(code(oracle('ORA-00942: table or view "A"."B" does not exist\nHelp: https://docs.example.test/', { code: 'ORA-00942' }))).toBe('ORA-00942')
  expect(oracle('ORA-00942: table or view "A"."B" does not exist\nHelp: https://docs.example.test/').message).toBe('table or view "A"."B" does not exist')
  expect(code(oracle('NJS-123: call timeout of 700 ms exceeded', { code: 'NJS-123' }))).toBe(ORACLE_TIMEOUT)
  expect(code(oracle('NJS-500: connection to Oracle Database was closed or broken\nORA-00028: your session has been killed', { code: 'NJS-500' }))).toBe(ConnectionLost)
  expect(code(oracle('getaddrinfo ENOTFOUND nothing.invalid'))).toBe(ConnectionLost)
})

test('the codes with which each system says that nobody may sign in', () => {
  const is = (code: string) => isNoLogin(new SqlFailed(code, 'x'))
  expect(['28P01', '28000', '18456', '1045', 'ORA-01017', 'ORA-28000', 'no_login'].map(is)).not.toContain(false)
  expect(['42501', '1142', '10453', '229', 'ORA-00942', '3024'].map(is)).not.toContain(true)
})
