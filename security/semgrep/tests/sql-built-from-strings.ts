declare const conn: { unsafe(text: string, params?: unknown[]): Promise<unknown>; query(text: string): Promise<unknown> }
declare const tx: { sql: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown> }
declare const orgId: string
declare const column: string
declare const BOOTSTRAP: string

// ruleid: sql-built-from-strings
await conn.unsafe(`select * from projects where org_id = '${orgId}'`)

// ruleid: sql-built-from-strings
await conn.unsafe('select * from projects order by ' + column)

// ruleid: sql-built-from-strings
await conn.query(`delete from members where id = ${orgId}`)

const text = `select * from runs where org_id = '${orgId}'`
// ruleid: sql-built-from-strings
await conn.unsafe(text)

let built = 'select * from runs where '
built += column + ' = 1'
// ruleid: sql-built-from-strings
await conn.unsafe(built)

// ok: sql-built-from-strings
await tx.sql`select * from projects where org_id = ${orgId}`

// ok: sql-built-from-strings
await conn.unsafe(BOOTSTRAP)

// ok: sql-built-from-strings
await conn.unsafe('select 1')

// ok: sql-built-from-strings
await conn.unsafe('select * from projects where org_id = $1', [orgId])

// ok: sql-built-from-strings
// nosemgrep: sql-built-from-strings
await conn.unsafe(`create database "${column}"`)
