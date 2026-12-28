/** The proof of a Windows account by Kerberos, from the ticket that the machine of the Runtime has. The Runtime sees no password and keeps nothing. */
import { join } from 'node:path'
import { type OwnProcess, ownProcess } from '../../../own-process/index.ts'
import { NoProof } from '../failure.ts'
import type { KerberosSaid } from './child.ts'

/** The machine that gives the tickets can be away, and the library asks each one that it knows for a while. */
const MOST_MS = 15_000
const MOST_MEMORY = 400 * 1024 * 1024
/** What the library looks for in its environment. Nothing else of the program goes there. */
const OF_KERBEROS = ['KRB5_CONFIG', 'KRB5CCNAME', 'KRB5_CLIENT_KTNAME'] as const

const TICKET = 'Whoever runs the Runtime gives the machine a ticket with "kinit", or a file of keys in KRB5_CLIENT_KTNAME, from which it gets a new one by itself.'
const NO_TICKET = `This machine has no ticket of Kerberos. ${TICKET}`
const NO_SETTINGS = 'The settings of Kerberos on this machine (/etc/krb5.conf) are missing or name no realm.'
const NO_KEY = 'The file of keys that KRB5_CLIENT_KTNAME names cannot be used for this account: its password was changed, or the account has ended or is locked.'
/** By the numbers of the library, from `krb5_err.et` and `k5e1_err.et` of its sources. Its own words hold names of accounts. */
const WHY: Readonly<Record<number, string>> = {
  [-1765328352]: `The ticket of Kerberos on this machine has ended. ${TICKET}`,
  [-1765328243]: NO_TICKET, [-1765328189]: NO_TICKET, [-1765328181]: NO_TICKET, [-1765328203]: NO_TICKET, [-1765328317]: NO_TICKET,
  [-1765328190]: 'The Runtime may not read the ticket of Kerberos on this machine. The file belongs to another account.',
  [-1765328160]: NO_SETTINGS, [-1765328249]: NO_SETTINGS, [-1765328248]: NO_SETTINGS,
  [-1765328347]: 'The clock of this machine is more than five minutes away from the one of the domain, so Kerberos takes no word from it.',
  [-1765328378]: NO_KEY, [-1765328360]: NO_KEY, [-1765328366]: NO_KEY, [-1765328383]: NO_KEY, [-1765328361]: NO_KEY,
  [-1765328370]: 'The domain and this machine have no way to encrypt in common. The account of the database, or this machine, allows only an old one.',
}
/** Another moment can have another answer: the machine that gives the tickets is not reached. */
const AWAY = new Set([-1765328228, -1765328230, -1765328164, -1765328355, -1765328363])
const NO_SUCH_SERVICE = -1765328377

let asking: OwnProcess | null = null

/** `service`: such as `MSSQLSvc/sql1.corp.example.com:1433`. Rejects with `NoProof`. */
export async function kerberosProof(service: string, signal: AbortSignal, env: Record<string, string | undefined> = process.env): Promise<Buffer> {
  asking ??= ownProcess({ child: join(import.meta.dirname, 'child.ts'), atOnce: 4, mostMs: MOST_MS, mostMemory: MOST_MEMORY })
  const given = Object.fromEntries(OF_KERBEROS.flatMap((name) => (env[name] ? [[name, env[name]]] : [])))
  const answer = await asking.run(new TextEncoder().encode(service), { signal, env: given })
  const away = (words: string) => new NoProof('not_sent', 'sign_in_not_possible', words, true)
  if (!answer.ok) throw away(answer.why === 'too_much' ? `Kerberos gave no answer within ${MOST_MS / 1000} seconds.` : 'The program that asks Kerberos for a proof has ended before it had one.')
  const said = JSON.parse(answer.said) as KerberosSaid
  if ('token' in said) return Buffer.from(said.token, 'base64')
  const no = (words: string) => new NoProof('refused', 'no_login', words)
  if (said.no === 'no_library') throw no('This machine has no Kerberos: its library "libgssapi_krb5.so.2" is missing. On Debian it is in the package libgssapi-krb5-2.')
  if (AWAY.has(said.minor)) throw away('The machine that gives the tickets of Kerberos does not answer.')
  if (said.minor === NO_SUCH_SERVICE) throw no(`Kerberos does not know the service "${service}". An administrator of the domain writes this name to the account that runs the database (setspn), or it has another one: then write it into "service_name".`)
  throw no(WHY[said.minor] ?? `Kerberos on this machine gives no proof for "${service}" (${said.major}, ${said.minor}).`)
}
