/** What is the same for MySQL and MariaDB, and differs from the others. */
import { expect } from 'bun:test'
import type { OddCompany } from '../../testing/odd-company.ts'
import { readerTests } from './system-tests.ts'

export function mysqlReaderTests(system: 'mysql' | 'mariadb'): void {
  const isMariaDb = system === 'mariadb'
  const sessions = (company: OddCompany, more = '') => company.admin.run(`select id from information_schema.processlist where user = '${company.user('reads')}'${more}`)
  readerTests(system, {
    readOnly: '1792',
    noLogin: { code: 'no_login', message: expect.anything() },
    types: { name: 'varchar(80)', total: 'decimal(18,0)' },
    tooMuch: {
      writes: ['The account has the rights INSERT, DELETE on sales.*.', 'The account may run routines (EXECUTE), which can change something.'],
      admin: 'The account is an administrator of the server: it may read, change and delete everything, also in other databases.',
    },
    broken: {
      v_changed: { select: ({ t }) => `select id as customer_id, price from ${t('sales', 'prices_of_2019')}`, message: 'The database cannot read it: something that it uses is not there (1356).' },
      v_two: { select: ({ t }) => `select 1 as state, (select customer_no from ${t('sales', 'customers')}) as customer_no`, message: 'The database cannot read it: a value in it does not fit (1242).' },
    },
    working: async (company) => (await sessions(company, " and command in ('Query', 'Execute')")).length,
    async kill(company) {
      for (const row of await sessions(company)) await company.admin.run(`kill ${Number(Object.values(row)[0])}`)
    },
    hold: ({ t }) => `start transaction; update ${t('sales', 'companies')} set title = 'held'; select sleep(2); rollback`,
    other: isMariaDb
      ? { protocol: 'mysql', error: 'This database is MariaDB and not MySQL. Name it "mariadb": as the system in the settings of a connection, or at the begin of an address.' }
      : { protocol: 'mariadb', error: 'This database is MySQL and not MariaDB. Name it "mysql": as the system in the settings of a connection, or at the begin of an address.' },
    textTypes: ['varchar(12)', 'text', 'varchar(40) collate utf8mb4_bin', 'char(12)'],
  })
}
