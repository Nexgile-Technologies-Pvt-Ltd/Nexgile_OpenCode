/** The database that a variable of the shell names: `--from-sql ORDERS_DATABASE_URL`. */
import { ADDRESSES, ConnectionLost, DATABASES, isNoLogin, SqlFailed, WrongAddress } from '@nexgile/agent-ontology/from-sql'
import { openDatabase, type OpenedDatabase } from '../map/database.ts'
import type { Surroundings } from './command.ts'
import { CommandError, EXIT, wrongUse } from './exit.ts'
import { nameOf } from './map-source.ts'

export interface NamedDatabase {
  /** What it is called in the sources of the entries. */
  name: string
  /** Opens it for this work and closes it afterwards. What it refuses becomes an error of the command. */
  use<T>(work: (database: OpenedDatabase) => Promise<T>): Promise<T>
}

/** `name` is what the person calls it. Without it, it has the name of the database. */
export function databaseFrom(variable: string, name: string | undefined, { env }: Surroundings): NamedDatabase {
  // an address in the history of a shell is a password in the history of a shell. So what was given is not repeated here
  if (!/^[a-z_]\w*$/i.test(variable)) throw wrongUse('--from-sql takes the name of a variable, such as --from-sql ORDERS_DATABASE_URL. The address itself would stay in the history of the shell, with its password: put it into the variable.')
  const url = env[variable]?.trim()
  if (!url) throw wrongUse(`The variable ${variable} is empty or not set. It has the address of the database: ${ADDRESSES}.`)
  if (!URL.canParse(url)) throw wrongUse(`The variable ${variable} holds no address, such as ${ADDRESSES}.`)
  const called = nameOf(name ?? (databaseIn(url) || 'database'))
  return {
    name: called,
    async use(work) {
      let opened
      try {
        opened = await openDatabase(url, called)
      } catch (err) {
        throw wrongUse(`${variable}: ${err instanceof WrongAddress ? err.message : 'this address cannot be read.'}`)
      }
      if (!opened) throw wrongUse(`${variable} is the address of something else. This command reads ${DATABASES}: ${ADDRESSES}.`)
      try {
        return await work(opened)
      } catch (err) {
        // that it is another system than the address says is only seen when it answers
        if (err instanceof WrongAddress) throw wrongUse(`${variable}: ${err.message}`)
        // what a database says can name the account, and never the password or the address
        if (err instanceof ConnectionLost) throw new CommandError(EXIT.notReachable, 'not_reachable', `${err.message} Nothing was written.`)
        if (err instanceof SqlFailed) throw new CommandError(isNoLogin(err) ? EXIT.notAllowed : EXIT.problem, 'database', `The database says: ${err.message} (${err.code}). Nothing was written.`)
        throw err
      } finally {
        await opened.close().catch(() => {})
      }
    },
  }
}

/** One database as always, or several with their names: `--from-sql crm=CRM_URL --from-sql erp=ERP_URL`. */
export function databasesFrom(variables: readonly string[], name: string | undefined, around: Surroundings): NamedDatabase[] {
  // an address has a "=" too, and never in front of its first sign
  const all = variables.map((word) => { const [, called, variable] = /^([\w.-]+)=(.*)$/s.exec(word) ?? []; return called === undefined ? { called: name, variable: word } : { called, variable: variable! } })
  if (name !== undefined && (all.length > 1 || all.some(({ called }) => called !== name))) throw wrongUse('--name is for one database. Write the name in front of each variable: --from-sql crm=CRM_URL.')
  if (all.length > 1 && all.some(({ called }) => called === undefined)) throw wrongUse('Of several databases, each one needs the name that the entries have for it: --from-sql crm=CRM_URL --from-sql erp=ERP_URL.')
  const found = all.map(({ called, variable }) => databaseFrom(variable, called, around))
  const twice = found.find((one, index) => found.findIndex((other) => other.name === one.name) !== index)
  if (twice) throw wrongUse(`"${twice.name}" stands there twice. Each database has a name of its own.`)
  return found
}

/** What a person should know about the account, or nothing when it can only read. */
export async function aboutAccount({ reader }: OpenedDatabase): Promise<string[]> {
  const { name, tooMuch } = await reader.account()
  return tooMuch.length === 0 ? [] : [`The account "${name}" may do more than read. Nothing was changed, but an account that can only read is safer: ${tooMuch.join(' ')}`]
}

function databaseIn(url: string): string {
  const written = new URL(url).pathname.slice(1)
  try {
    return decodeURIComponent(written)
  } catch {
    return written
  }
}
