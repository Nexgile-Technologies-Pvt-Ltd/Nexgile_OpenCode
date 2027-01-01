/** How the made-up tables of `hidden-tests.ts` are hidden in each system, and the account from which they are hidden. */
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { randomBytes } from 'node:crypto'
import { columnIn } from '../../testing/figures.ts'
import { MASKED, type HidingPlace } from './hidden-tests.ts'
import { placeOn, placeOnSqlServer } from './meanings-servers.ts'

const PASSWORD = 'Zz9made_up!'
const account = (): string => `reads_${randomBytes(4).toString('hex')}`
export const urlFor = (url: string, name: string): string => url.replace(/\/\/[^@]*@/, `//${name}:${encodeURIComponent(PASSWORD)}@`)

export async function hiddenOnSqlServer(): Promise<HidingPlace> {
  const place = await placeOnSqlServer()
  const name = account()
  return {
    ...place,
    hide: async (of) => {
      for (const column of MASKED.sales) await place.run(`alter table ${of('sales')} alter column [${column}] add masked with (function = ${column === 'email' ? "'email()'" : "'default()'"})`)
      await place.run(`create login ${name} with password = '${PASSWORD}'; create user ${name} for login ${name}; grant select on schema::dbo to ${name}; create role sees_all`)
      await place.run(`exec('create schema rules')`)
      await place.run(`exec('create function rules.north(@branch varchar(10)) returns table with schemabinding as return select 1 as fits where @branch = ''north'' or is_rolemember(''sees_all'') = 1 or is_srvrolemember(''sysadmin'') = 1')`)
      await place.run(`create security policy rules.calls add filter predicate rules.north(branch) on ${of('calls')} with (state = on)`)
      return urlFor(place.url as string, name)
    },
    open: () => place.run(`grant unmask to ${name}; alter role sees_all add member ${name}`),
    close: async () => {
      await place.run(`drop user ${name}; drop login ${name}`)
      await place.close()
    },
  }
}

export async function hiddenOnOracle(): Promise<HidingPlace> {
  const place = await placeOn('oracle')
  const [name, schema] = [account(), place.schema]
  return {
    ...place,
    hide: async (of) => {
      await place.run(`create user ${name} identified by "${PASSWORD}"`)
      await place.run(`grant create session to ${name}`)
      for (const table of ['sales', 'calls', 'stock', 'v_sales', 'v_calls']) await place.run(`grant select on ${of(table)} to ${name}`)
      for (const [at, column] of MASKED.sales.entries()) {
        const about = `object_schema => '${schema}', object_name => '${columnIn('oracle', 'sales')}', policy_name => 'hides', column_name => '${columnIn('oracle', column)}', function_type => dbms_redact.full`
        await place.run(at === 0 ? `begin dbms_redact.add_policy(${about}, expression => '1=1'); end;` : `begin dbms_redact.alter_policy(${about}, action => dbms_redact.add_column); end;`)
      }
      await place.run(`create function "${schema}"."ONLY_NORTH"(s varchar2, t varchar2) return varchar2 as begin return 'branch = ''north'''; end;`)
      await place.run(`begin dbms_rls.add_policy('${schema}', '${columnIn('oracle', 'calls')}', 'north', '${schema}', 'ONLY_NORTH', 'select'); end;`)
      return urlFor(place.url as string, name)
    },
    open: () => place.run(`grant exempt access policy, exempt redaction policy to ${name}`),
    close: async () => {
      await place.run(`drop user ${name} cascade`)
      await place.close()
    },
  }
}

export async function hiddenOnPostgres(): Promise<HidingPlace> {
  const database = await createTestDatabase({ migrate: false, report: false })
  const admin = new SQL(database.url, { max: 1 })
  const name = account()
  return {
    url: database.url, schema: 'public', run: (statement) => admin.unsafe(statement),
    hide: async (of) => {
      await admin.unsafe(`create role ${name} login password '${PASSWORD}'; grant usage on schema public to ${name}; grant select on all tables in schema public to ${name}`)
      await admin.unsafe(`alter table ${of('calls')} enable row level security; create policy north on ${of('calls')} for select using (branch = 'north')`)
      return urlFor(database.url, name)
    },
    open: () => admin.unsafe(`alter role ${name} bypassrls`),
    close: async () => {
      await admin.unsafe(`drop owned by ${name}; drop role ${name}`)
      await admin.close()
      await database.drop()
    },
  }
}
