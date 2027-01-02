/** What an account of Oracle can change, from what the lists of the database say about it. The lists of a real one: `bun run test:databases oracle`. */
import { expect, test } from 'bun:test'
import { rightsOf, SqlFailed, type SqlConnection } from '../index.ts'

type Rows = Record<string, unknown>[]
/** A database that answers with the list that a query names. A list that is not given does not exist there. */
const database = (lists: Record<string, Rows>): SqlConnection => ({
  async query(text) {
    const name = ['session_schema_privs', 'session_privs', 'user_tab_privs_recd', 'all_tab_privs', 'session_roles', 'user_tables', "oracle_maintained = 'Y'"].find((one) => text.includes(one))!
    if (!(name in lists)) throw new SqlFailed('ORA-00942', 'table or view does not exist')
    return lists[name]!
  },
})
const LISTS: Record<string, Rows> = { session_privs: [{ right: 'CREATE SESSION' }], user_tab_privs_recd: [], all_tab_privs: [], session_roles: [], user_tables: [{ tables: 0 }], "oracle_maintained = 'Y'": [{ name: 'SYS' }] }

test('an account that can only read has nothing on it, also on a version without rights for a schema', async () => {
  expect(await rightsOf(database(LISTS))).toEqual({ isAdministrator: false, everywhere: [], onTables: [], owns: 0, canExecute: false })
  expect(await rightsOf(database({ ...LISTS, session_schema_privs: [{ right: 'SELECT ANY TABLE', schema: 'SALES' }], session_privs: [{ right: 'CREATE SESSION' }, { right: 'READ ANY TABLE' }] }))).toMatchObject({ everywhere: [], canExecute: false })
})

test('a right that changes something is found: in the database, in a schema, at a table, of everybody, and what the account owns', async () => {
  const found = await rightsOf(database({
    ...LISTS,
    session_privs: [{ right: 'CREATE TABLE' }],
    session_schema_privs: [{ right: 'INSERT ANY TABLE', schema: 'SALES' }],
    user_tab_privs_recd: [{ right: 'UPDATE', schema: 'SALES', name: 'ORDERS' }, { right: 'EXECUTE', schema: 'SALES', name: 'CLOSE_ORDER' }],
    all_tab_privs: [{ right: 'DELETE', schema: 'SALES', name: 'LOG' }],
    user_tables: [{ tables: 2 }],
  }))
  expect(found).toEqual({
    isAdministrator: false,
    everywhere: [{ right: 'CREATE TABLE' }, { right: 'INSERT ANY TABLE', onSchema: 'SALES' }],
    onTables: [{ right: 'UPDATE', schema: 'SALES', name: 'ORDERS' }, { right: 'DELETE', schema: 'SALES', name: 'LOG' }],
    owns: 2,
    canExecute: true,
  })
})

test('a right at a package of Oracle itself is none, and an administrator is known by the role', async () => {
  expect(await rightsOf(database({ ...LISTS, user_tab_privs_recd: [{ right: 'EXECUTE', schema: 'SYS', name: 'DBMS_LOCK' }] }))).toMatchObject({ onTables: [], canExecute: false })
  for (const role of ['DBA', 'PDB_DBA']) expect((await rightsOf(database({ ...LISTS, session_roles: [{ role }] }))).isAdministrator).toBe(true)
})

test('any other error of the database is no answer', async () => {
  const connection: SqlConnection = { query: async () => { throw new SqlFailed('ORA-01013', 'ended') } }
  await expect(rightsOf(connection)).rejects.toThrow('ended')
})
