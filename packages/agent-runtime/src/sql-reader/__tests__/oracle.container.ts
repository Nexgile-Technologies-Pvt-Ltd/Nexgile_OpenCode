/** The reader and the drafts on a real Oracle: `bun run test:databases oracle`. */
import { expect } from 'bun:test'
import type { OddCompany } from '../../testing/odd-company.ts'
import { readerTests } from './system-tests.ts'

const sessions = (company: OddCompany, more = '') => company.admin.run(`select sid || ',' || serial# as s from v$session where username = '${company.user('reads')}'${more}`)
readerTests('oracle', {
  readOnly: 'ORA-01456',
  noLogin: { code: 'no_login', message: expect.anything() },
  types: { name: 'VARCHAR2(80)', total: 'NUMBER(18)' },
  tooMuch: {
    writes: ['The account has the rights DELETE, INSERT on SALES.COMPANIES.', 'The account has the right INSERT on SALES.ORDER.', 'The account may run procedures (EXECUTE), which can change something.'],
    admin: 'The account is an administrator of the database: it may read, change and delete everything.',
  },
  broken: {
    v_changed: { select: ({ t }) => `select id as customer_id, price from ${t('sales', 'prices_of_2019')}`, message: 'The database cannot read it: something that it uses is not there, or has errors itself (ORA-04063).' },
    v_text: { select: ({ t }) => `select cast(customer_no as number) as customer_no from ${t('sales', 'customers')}`, message: 'The database cannot read it: a value in it does not fit (ORA-01722).' },
    v_zero: { select: ({ t }) => `select id / (id - id) as id, 1 as state from ${t('sales', 'customers')}`, message: 'The database cannot read it: it divides by zero (ORA-01476).' },
  },
  working: async (company) => (await sessions(company, " and status = 'ACTIVE'")).length,
  async kill(company) {
    // of a session that works, Oracle says "marked for kill" as an error, and the driver takes that for the end of the one that asked
    for (const { S } of await sessions(company)) {
      const killer = await company.another()
      await killer.run(`alter system kill session '${String(S)}' immediate`).catch((error: Error) => { if (!error.message.includes('ORA-00031')) throw error })
      await killer.close().catch(() => {})
    }
  },
  hold: ({ t }) => `begin update ${t('sales', 'companies')} set title = 'held'; dbms_session.sleep(2); rollback; end;`,
  other: { protocol: 'mysql', error: expect.anything() as unknown as string },
  textTypes: ['varchar2(12)', 'text', 'nvarchar2(40)', 'char(12)'],
})
