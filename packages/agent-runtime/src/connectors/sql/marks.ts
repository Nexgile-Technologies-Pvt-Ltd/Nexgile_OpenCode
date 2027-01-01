/**
 * Whether two connections lead to the same database, for the list of sources of a company (CMP-3, docs/cloud/company-map-sources.md). Cowork and each Runtime say of
 * their connections only digests of system, machine and database, under a secret of the organisation. So nobody reads an address out of them, and nobody who
 * has them finds one by guessing.
 *
 * A mark says "the same words", so it is a proposal for a person and never a decision: a machine with two names has two marks, and two machines behind one
 * name have one.
 */
import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import type { SqlSettings } from './settings.ts'

export interface SourceMarks {
  /** The machine and the database, once for each name of the machine. */
  exact: string[]
  /** The same with the first part of the name alone, for who is called "erp01" in its own network and "erp01.corp.example.com" from elsewhere. */
  short: string[]
}
/** `sure`: the same name in full. `maybe`: a short name that fits the long one, or an address that each network has for itself. */
export type SameSource = 'sure' | 'maybe'

const PORTS: Readonly<Record<SqlSettings['system'], number>> = { postgresql: 5432, redshift: 5439, sqlserver: 1433, oracle: 1521, mysql: 3306, mariadb: 3306, mongodb: 27017, snowflake: 443, databricks: 443, bigquery: 443, dynamodb: 443, salesforce: 443, sap: 443, servicenow: 443, dynamics: 443 }
/** A program for the one is a program for the other, and people mix up the two words. */
const FAMILY: Readonly<Partial<Record<SqlSettings['system'], string>>> = { mariadb: 'mysql' }

/** Each machine calls itself so. Two of them say nothing about each other. */
const ITSELF = /^(?:localhost|.*\.localhost|ip6-localhost|host\.docker\.internal|127(?:\.\d+){3}|0\.0\.0\.0|::1?|(?:0+:){7}0*1|::ffff:127(?:\.\d+){3})$/
/** Addresses that every network gives out anew: https://www.rfc-editor.org/rfc/rfc1918, rfc6598, rfc3927 and rfc4193. */
const OWN_NETWORK = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/

const nameOf = (host: string): string => host.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '')

/** What stands behind the machine, and the names of the machine. Null: nothing here says which database it is. */
function placeOf(settings: SqlSettings, hosts: readonly string[]): { hosts: string[]; rest: Array<string | number> } | null {
  const at = (rest: Array<string | number>, named = hosts) => ({ hosts: [...new Set(named.map(nameOf))].filter((host) => host !== '' && !ITSELF.test(host)), rest })
  switch (settings.system) {
    // the account has the database, whatever line leads to it: https://docs.snowflake.com/en/user-guide/admin-account-identifier
    case 'snowflake': {
      const named = hosts.map(nameOf)
      const usual = named.filter((host) => host.endsWith('.snowflakecomputing.com') || host.endsWith('.snowflakecomputing.cn'))
      const own = settings.account === undefined ? [] : [`${settings.account.toLowerCase()}.snowflakecomputing.com`]
      return at([settings.database.toLowerCase()], (usual.length > 0 ? usual : own.length > 0 ? own : named).map((host) => host.replace(/\.privatelink(?=\.snowflakecomputing\.)/, '').replaceAll('_', '-')))
    }
    // the warehouse is who works, and the catalog is what is read
    case 'databricks': return at([settings.catalog.toLowerCase()])
    // one address for everybody: the project and the place say which one it is
    case 'bigquery': return { hosts: ['bigquery.googleapis.com'], rest: [settings.project.toLowerCase(), settings.location.toLowerCase()] }
    // whose tables they are stands only in the role
    case 'dynamodb': {
      const account = /^arn:[\w-]+:iam::(\d{12}):/.exec(settings.role ?? '')?.[1]
      return account === undefined ? null : { hosts: [`dynamodb.${settings.region.toLowerCase()}`], rest: [account] }
    }
    // the address is the one of the company alone
    case 'salesforce': case 'servicenow': case 'dynamics': return at([])
    case 'sap': return at([settings.port ?? PORTS.sap, settings.client ?? ''])
    // these two do not look at capitals here, and the others do
    case 'sqlserver': case 'redshift': case 'oracle': return at([settings.port ?? PORTS[settings.system], settings.database.toLowerCase()])
    default: return at([settings.port ?? PORTS[settings.system], settings.database])
  }
}

/** `hosts`: every name of the machine that is known, when there are more than the one of the settings, as of a system behind a relay. */
export function marksOf(settings: SqlSettings, secret: Uint8Array, hosts: readonly string[] = 'host' in settings && settings.host !== undefined ? [settings.host] : []): SourceMarks {
  const place = placeOf(settings, hosts)
  if (!place) return { exact: [], short: [] }
  const mark = (host: string): string => createHmac('sha256', secret).update(JSON.stringify(['source', FAMILY[settings.system] ?? settings.system, host, ...place.rest])).digest('base64url')
  const first = (host: string): string => host.slice(0, host.indexOf('.'))
  return { exact: place.hosts.map(mark), short: [...new Set(place.hosts.filter((host) => isIP(host) === 0 && host.includes('.')).map(first))].map(mark) }
}

/** Whether the name of the machine means the same one everywhere. Only the one who knows the name can say it, so it is told beside the marks. */
export const isOnlyHere = (hosts: readonly string[]): boolean => hosts.length > 0 && hosts.every((host) => OWN_NETWORK.test(nameOf(host)) || (!nameOf(host).includes('.') && isIP(nameOf(host)) === 0))

/** Two long names with the same beginning are two machines: `db.live.example.com` and `db.test.example.com`. */
export function sameSource(one: SourceMarks & { isOnlyHere?: boolean }, other: SourceMarks & { isOnlyHere?: boolean }): SameSource | null {
  const meets = (some: readonly string[], others: readonly string[]): boolean => some.some((mark) => others.includes(mark))
  if (meets(one.exact, other.exact)) return one.isOnlyHere || other.isOnlyHere ? 'maybe' : 'sure'
  return meets(one.exact, other.short) || meets(one.short, other.exact) ? 'maybe' : null
}
