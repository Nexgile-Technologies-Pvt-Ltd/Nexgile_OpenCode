/**
 * An Oracle whose `VARCHAR2` are not kept in Unicode, as many older systems are. The image for tests has Unicode, so a database beside the others of the same server gets another alphabet before
 * anything stands in it. Needs the password of the administrator for the server itself (`SYS`), which the containers of `startDatabase` have.
 */
import { randomBytes } from 'node:crypto'
import type { TestDatabase } from './databases.ts'

/** `alphabet`: as Oracle calls it, such as `WE8MSWIN1252`. To be stopped before its server. */
export async function oldOracle(server: TestDatabase, alphabet: string): Promise<TestDatabase> {
  const { default: oracledb } = await import('oracledb')
  const service = `OLD_${randomBytes(3).toString('hex').toUpperCase()}`
  const run = async (place: string, ...statements: string[]): Promise<void> => {
    const connection = await oracledb.getConnection({ user: 'sys', password: server.password, privilege: oracledb.SYSDBA, connectString: `${server.host}:${server.port}/${place}` })
    try {
      for (const statement of statements) await connection.execute(statement).catch((error: Error) => { throw new Error(`${statement.replace(server.password, '…')}: ${error.message}`) })
    } finally {
      await connection.close()
    }
  }
  await run(
    'FREE', `create pluggable database ${service} admin user old_admin identified by "${server.password}" file_name_convert = ('/pdbseed/', '/${service}/')`,
    `alter pluggable database ${service} open restricted`, `alter session set container = ${service}`, `alter database character set internal_use ${alphabet}`,
  )
  await run('FREE', `alter pluggable database ${service} close immediate`, `alter pluggable database ${service} open`)
  await run(service, `create tablespace users datafile '/opt/oracle/oradata/FREE/${service}/users01.dbf' size 20m autoextend on`, 'alter database default tablespace users')
  // it is more than a gigabyte
  return { ...server, service, stop: () => run('FREE', `alter pluggable database ${service} close immediate`, `drop pluggable database ${service} including datafiles`) }
}
