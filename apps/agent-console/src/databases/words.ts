/**
 * The words for the fields of a database, for its ways to sign in and for the parts of its secret. What means the same as for a service over HTTP has its
 * words in `../http-services/words.ts`. A test holds them beside the schema of the settings (`scripts/__tests__/database-page.test.ts`).
 */
import type { TextKey } from '../i18n/index.ts'

interface Words {
  label: TextKey
  hint: TextKey | null
}
const words = (label: TextKey, hint: TextKey | null = null): Words => ({ label, hint })
interface OfSystem {
  fields?: Readonly<Record<string, Words>>
  ways?: Readonly<Record<string, Words>>
  parts?: Readonly<Record<string, Words>>
}

const EVERYWHERE: Required<OfSystem> = {
  fields: {
    host: words('database.field.host', 'database.field.host.hint'),
    port: words('database.field.port'),
    database: words('database.field.database'),
    schema: words('database.field.schema', 'database.field.schema.hint'),
    user: words('database.field.user', 'database.field.user.hint'),
    ca: words('connect.field.ca', 'database.field.ca.hint'),
    time_zone: words('database.field.time_zone', 'database.field.time_zone.hint'),
    at_once: words('database.field.at_once', 'database.field.at_once.hint'),
    person_setting: words('database.field.person_setting', 'database.field.person_setting.hint'),
    most_seconds: words('database.limit.seconds'),
    most_megabytes: words('database.limit.megabytes'),
    most_rows: words('database.limit.rows'),
    most_calls: words('database.limit.calls'),
  },
  ways: {
    password: words('database.way.password'),
    certificate: words('database.way.certificate', 'database.way.certificate.more'),
    wallet: words('database.way.wallet', 'database.way.wallet.more'),
    key_pair: words('database.way.key_pair', 'database.way.key_pair.more'),
    oauth: words('database.way.oauth', 'database.way.oauth.more'),
    machine: words('database.way.machine', 'database.way.machine.more'),
    key: words('database.way.key', 'database.way.key.more'),
    access_key: words('database.way.access_key', 'database.way.access_key.more'),
  },
  parts: {
    client_secret: words('connect.part.secret'),
    private_key: words('connect.part.private_key', 'database.part.private_key.hint'),
    private_key_password: words('connect.part.key_password', 'connect.part.onlyLocked'),
    wallet: words('database.part.wallet', 'database.part.wallet.hint'),
    wallet_password: words('database.part.wallet_password', 'connect.part.onlyLocked'),
    certificate: words('connect.part.certificate', 'database.part.certificate.hint'),
    key: words('database.part.key', 'database.part.key.hint'),
  },
}
const OF_SYSTEMS: Readonly<Record<string, OfSystem>> = {
  sqlserver: {
    fields: {
      client_id: words('connect.field.client_id', 'database.field.identity.hint'),
      sign_in_url: words('database.field.sign_in_url', 'database.field.sign_in_url.hint'),
      service_name: words('database.field.service_name', 'database.field.service_name.hint'),
    },
    ways: {
      machine: words('database.way.entra', 'database.way.entra.more'),
      oauth: words('database.way.entra.secret', 'database.way.entra.secret.more'),
      certificate: words('database.way.entra.certificate', 'database.way.entra.certificate.more'),
      kerberos: words('database.way.kerberos', 'database.way.kerberos.more'),
    },
  },
  oracle: { fields: { database: words('database.field.service', 'database.field.service.hint') } },
  snowflake: {
    fields: {
      host: words('database.field.account', 'database.field.account.hint'),
      account: words('database.field.account_name', 'database.field.account_name.hint'),
      warehouse: words('database.field.warehouse', 'database.field.warehouse.hint'),
      role: words('database.field.role', 'database.field.role.hint'),
      user: words('database.field.user', 'database.field.user.key.hint'),
    },
  },
  databricks: {
    fields: {
      host: words('database.field.workspace', 'database.field.workspace.hint'),
      warehouse_id: words('database.field.warehouse_id', 'database.field.warehouse_id.hint'),
      catalog: words('database.field.catalog'),
      client_id: words('database.field.principal', 'database.field.principal.hint'),
    },
    ways: { oauth: words('database.way.service', 'database.way.service.more') },
  },
  bigquery: {
    fields: {
      project: words('database.field.project', 'database.field.project.hint'),
      dataset: words('database.field.dataset', 'database.field.schema.hint'),
      location: words('database.field.location', 'database.field.location.hint'),
      host: words('database.field.host', 'database.field.host.private'),
    },
  },
  redshift: {
    fields: {
      host: words('database.field.cluster_at', 'database.field.cluster_at.hint'),
      region: words('connect.field.region', 'database.field.fromAddress'),
      cluster: words('database.field.cluster', 'database.field.fromAddress'),
      workgroup: words('database.field.workgroup', 'database.field.workgroup.hint'),
      credentials_url: words('database.field.credentials_url', 'connect.field.sts_url.hint'),
    },
    ways: { machine: words('database.way.role', 'database.way.role.more') },
  },
  mongodb: {
    fields: {
      host: words('database.field.host', 'database.field.host.cluster'),
      srv: words('database.field.srv', 'database.field.srv.hint'),
      replica_set: words('database.field.replica_set', 'database.field.replica_set.hint'),
      auth_database: words('database.field.auth_database', 'database.field.auth_database.hint'),
    },
    ways: { certificate: words('database.way.certificate', 'database.way.certificate.account') },
  },
  dynamodb: {
    fields: { host: words('database.field.host', 'database.field.host.private') },
    ways: { machine: words('database.way.role', 'database.way.role.signs'), access_key: words('database.way.access_key', 'database.way.access_key.signs') },
  },
  salesforce: {
    fields: {
      host: words('database.field.host', 'database.field.host.salesforce'),
      client_id: words('database.field.consumer_key', 'database.field.consumer_key.hint'),
      time_zone: words('database.field.time_zone', 'database.field.time_zone.days'),
    },
    ways: { oauth: words('database.way.app', 'database.way.app.salesforce') },
  },
  sap: {
    fields: {
      host: words('database.field.host', 'database.field.host.sap'),
      services: words('database.field.services', 'database.field.services.hint'),
      client: words('database.field.client', 'database.field.client.hint'),
      language: words('database.field.language', 'database.field.language.hint'),
      time_zone: words('database.field.time_zone', 'database.field.time_zone.days'),
    },
    ways: { password: words('database.way.password', 'database.way.password.sap') },
  },
  servicenow: {
    fields: {
      host: words('database.field.host', 'database.field.host.servicenow'),
      time_zone: words('database.field.time_zone', 'database.field.time_zone.days'),
    },
    ways: { oauth: words('database.way.oauth', 'database.way.app.servicenow') },
  },
  dynamics: {
    fields: {
      host: words('database.field.environment', 'database.field.environment.hint'),
      client_id: words('connect.field.application', 'database.field.principal.dynamics'),
      sign_in_url: words('database.field.sign_in_url', 'database.field.sign_in_url.hint'),
      time_zone: words('database.field.time_zone', 'database.field.time_zone.days'),
    },
    ways: {
      oauth: words('database.way.entra.secret', 'database.way.entra.secret.dynamics'),
      certificate: words('database.way.entra.certificate', 'database.way.entra.certificate.dynamics'),
    },
  },
}

const inSystem = (system: string, kind: keyof OfSystem, name: string): Words | null => {
  const [own, all] = [Object.hasOwn(OF_SYSTEMS, system) ? OF_SYSTEMS[system]![kind] : undefined, EVERYWHERE[kind]]
  return own && Object.hasOwn(own, name) ? own[name]! : Object.hasOwn(all, name) ? all[name]! : null
}
/** Null: it has the words that every connection has for it, or none. */
export const databaseField = (system: string, name: string): Words | null => inSystem(system, 'fields', name)
export const databaseWay = (system: string, way: string): Words | null => inSystem(system, 'ways', way)
export const databasePart = (system: string, name: string): Words | null => inSystem(system, 'parts', name)

/** The limits of one question. They stand together in one place of the form, each with its unit behind it. */
export const LIMITS: Readonly<Record<string, TextKey>> = { most_calls: 'database.limit.calls.unit', most_seconds: 'database.limit.seconds.unit', most_megabytes: 'database.limit.megabytes.unit', most_rows: 'database.limit.rows.unit' }
/** What nobody has tried with a real account yet: all ways of a system, or some of them. The page says so. */
const TRIED_WITH_MADE_UP: Readonly<Record<string, 'every way' | readonly string[]>> = { sqlserver: ['machine', 'oauth', 'certificate', 'kerberos'], snowflake: 'every way', databricks: 'every way', bigquery: 'every way', redshift: 'every way', dynamodb: 'every way', salesforce: 'every way', sap: 'every way', servicenow: 'every way', dynamics: 'every way' }
/** These are no databases: the test asks them what the account may do, and never tries to write. */
const SAYS_ITS_RIGHTS = ['salesforce', 'sap', 'servicenow', 'dynamics']
export const aboutTest = (system: string, isSaved: boolean): TextKey => (SAYS_ITS_RIGHTS.includes(system) ? (isSaved ? 'database.test.about.rights.saved' : 'database.test.about.rights') : isSaved ? 'database.test.about.saved' : 'database.test.about')
export function isTriedWithMadeUp(system: string, way: string): 'system' | 'way' | null {
  const ways = Object.hasOwn(TRIED_WITH_MADE_UP, system) ? TRIED_WITH_MADE_UP[system]! : []
  return ways === 'every way' ? 'system' : ways.includes(way) ? 'way' : null
}
/** What nobody has to fill in and most people want: it stands beside the needed fields. The others are behind "More". */
export const USUALLY_ASKED: Readonly<Record<string, readonly string[]>> = { snowflake: ['role'], databricks: ['schema'], bigquery: ['dataset'], redshift: ['schema'], mongodb: ['srv'], sap: ['client'] }
