/**
 * What a person has to give as the secret of a connection, for each kind and each way to sign in (docs/agents/sign-ins.md). The page asks for these
 * parts, and the Runtime looks for the same ones. For most ways it is one word, which is the secret as it stands. Several parts are JSON with a
 * field for each.
 */
import { sitesWithSignIn } from './sites.ts'

export { mirrorSecret, siteSecretName, sitesWithSignIn } from './sites.ts'

export interface SecretPart {
  name: string
  isRequired: boolean
  /** Several lines, such as a certificate with its key. */
  isLong: boolean
}

/** The settings that say which parts there are. The kinds of connections without the new ways have the first field alone. */
export interface SignsIn {
  sign_in?: unknown
  client_certificate?: boolean | undefined
}

export type PartName = 'token' | 'key' | 'signing_key' | 'password' | 'secret' | 'key_password' | 'certificate' | 'certificate_key' | 'certificate_password' | 'access_key_id' | 'secret_access_key' | 'session_token' | 'organisation_key'
interface Part extends SecretPart {
  name: PartName
}

const need = (name: PartName, isLong = false): Part => ({ name, isRequired: true, isLong })
const may = (name: PartName, isLong = false): Part => ({ name, isRequired: false, isLong })
/** Where the certificate has the key beside it, no other key is needed. */
const signing = (as: unknown): Part[] => (as === undefined ? [need('key', true), may('key_password')] : [need('certificate', true), may('key', true), may('key_password')])

/** None: nothing, and the connection has no secret. */
export function partsFor({ sign_in: signIn, client_certificate: shows = false }: SignsIn): Part[] {
  const own = ofWay(signIn)
  if (!shows) return own
  // one certificate serves both: the line and the head of a token
  return [...own.filter(({ name }) => name !== 'certificate'), need('certificate', true), may('certificate_key', true), may('certificate_password')]
}

function ofWay(signIn: unknown): Part[] {
  if (signIn === 'none' || signIn === undefined) return []
  if (typeof signIn !== 'object' || signIn === null) return [need(signIn === 'key_as_user' ? 'key' : 'token')]
  const [[way, said] = ['', {}]] = Object.entries(signIn) as [string, unknown][]
  // a page asks before anybody has checked the settings
  const given = (typeof said === 'object' && said !== null ? said : {}) as Record<string, unknown>
  switch (way) {
    // a system that is asked with the key, and takes a signature with other words at some of its addresses
    case 'header': return 'signs' in signIn && signIn.signs !== undefined ? [need('key'), may('signing_key')] : [need('key')]
    case 'path': return [need('key')]
    case 'basic':
    case 'soap_header': return [need('password')]
    case 'signed_body': return [need('key')]
    case 'signed_token': return signing(given.certificate_as)
    case 'aws': return given.access === 'machine' ? [] : [need('access_key_id'), need('secret_access_key'), may('session_token')]
    case 'oauth': {
      const signed = given.signed as { as?: string; certificate_as?: string } | undefined
      // an MCP server gets what the key of the program itself has signed
      const secret = given.client_in === 'certificate' || given.client_in === 'signed' || (signed && given.client_in === undefined) ? [] : [need('secret')]
      return signed ? [...signing(signed.certificate_as), ...secret] : secret
    }
    // of a person, and what a later version brings
    default: return ['none', 'signed', 'certificate'].includes(String(given.client_in)) ? [] : [need('secret')]
  }
}

/** How an account signs in to a database when the settings do not name a way. */
export const usualWay = (system: unknown): string => ({ snowflake: 'key_pair', databricks: 'oauth', salesforce: 'oauth', dynamics: 'oauth', bigquery: 'machine', dynamodb: 'machine' })[String(system)] ?? 'password'

/** Where BigQuery answers when the settings name no host. */
export const HOST_OF_BIGQUERY = 'bigquery.googleapis.com'
/** Where DynamoDB answers in a region. China has a cloud of its own. */
export const hostOfDynamo = (region: string): string => `dynamodb.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}`

/** What says which database it is, who reads there, and how the line is protected. The others are its limits, and what stands before a name that has none. */
const WAY_OF_DATABASE = [
  'system', 'host', 'port', 'srv', 'replica_set', 'account', 'project', 'database', 'catalog', 'sign_in', 'user', 'auth_database', 'tenant', 'client_id', 'sign_in_url', 'service_name', 'token_url', 'scope', 'role', 'external_id', 'region', 'cluster', 'workgroup', 'credentials_url', 'sts_url', 'services', 'client', 'tls', 'ca',
  // the database hears for whom it reads, and it may show each person other rows
  'person_setting',
]
/** When one of these is another one, a secret that was given for the database does not go with it, and a second administrator has to agree. */
export function wayOfDatabase(settings: Readonly<Record<string, unknown>>): Array<[field: string, value: unknown]> {
  const { system } = settings
  const usual: Record<string, unknown> = { sign_in: usualWay(system), tls: 'verify', ...(system === 'bigquery' && { host: HOST_OF_BIGQUERY }), ...(system === 'dynamodb' && typeof settings.region === 'string' && { host: hostOfDynamo(settings.region) }) }
  return WAY_OF_DATABASE.map((field) => [field, settings[field] ?? usual[field] ?? null])
}

const ofDatabase = (way: string): SecretPart[] =>
  // the machine has a name or a ticket of its own, and nothing is stored
  way === 'machine' || way === 'kerberos'
    ? []
    : way === 'access_key'
    ? ofWay({ aws: {} })
    : way === 'key'
    ? [{ name: 'key', isRequired: true, isLong: true }]
    : way === 'password'
    ? [{ name: 'password', isRequired: true, isLong: false }]
    : way === 'oauth'
    ? [{ name: 'client_secret', isRequired: true, isLong: false }]
    : way === 'key_pair'
    ? [{ name: 'private_key', isRequired: true, isLong: true }, { name: 'private_key_password', isRequired: false, isLong: false }]
    : [{ name: way, isRequired: true, isLong: true }, { name: `${way}_password`, isRequired: false, isLong: false }, { name: 'password', isRequired: false, isLong: false }]

/** A certificate is the whole account there: it stands for a service principal, or for a user of its own. */
const CERTIFICATE_ALONE: readonly unknown[] = ['sqlserver', 'mongodb', 'dynamics']
const withCertificate = (isAlone: boolean): SecretPart[] => ofDatabase('certificate').filter(({ name }) => !isAlone || name !== 'password')

/** Of an index that a company has already: some are services over HTTP, others are databases. */
function ofIndex({ store, sign_in: signIn }: Readonly<Record<string, unknown>>): SecretPart[] {
  if (typeof signIn === 'object' && signIn !== null) return 'machine' in signIn ? [] : ofWay(signIn)
  // of a store at Google it is the whole file of a service account
  return signIn === 'key' ? [need('key', store === 'vertex-ai-search' || store === 'rag-engine')] : signIn === 'password' ? [need('password')] : signIn === 'certificate' ? withCertificate(store === 'mongodb-atlas') : []
}

/** What says which document system it is, and who reads there. Which of its sites may be read leads nowhere else: more of them is another matter (`allowsMore` of the Runtime). */
const WAY_OF_DOCUMENTS = ['system', 'tenant', 'client_id', 'url', 'email', 'sign_in', 'tls', 'ca']
/** Of a connection to a document system, the same as `wayOfDatabase`. */
export const wayOfDocuments = (settings: Readonly<Record<string, unknown>>): Array<[field: string, value: unknown]> => WAY_OF_DOCUMENTS.map((field) => [field, settings[field] ?? (field === 'tls' ? 'verify' : null)])

/** Of a document system: SharePoint, Google Drive, Confluence or Notion. */
function ofDocuments({ system, sign_in: signIn }: Readonly<Record<string, unknown>>): SecretPart[] {
  // the machine has an identity of its own in the cloud of Microsoft
  if (typeof signIn === 'object' && signIn !== null) return []
  if (signIn === 'certificate') return withCertificate(true)
  if (signIn === 'secret') return [need('secret')]
  // the whole file that Google makes for a service account
  if (signIn === 'key') return [need('key', true)]
  // the names of people whose address is hidden come from their organisation at Atlassian
  return signIn === 'token' ? [need('token'), ...(system === 'confluence' ? [may('organisation_key')] : [])] : []
}

/** With these, a database lets the password of before go on beside the new one: https://dev.mysql.com/doc/refman/8.4/en/password-management.html (dual passwords), and "gradual database password rollover" of Oracle. */
const TWO_PASSWORDS: readonly unknown[] = ['mysql', 'oracle']

/**
 * Whether the secret of before may go on beside a new one for a while. Keys, tokens, clients and certificates: many systems let two of them hold at
 * the same time. A password belongs to an account, which has one. Whoever tries the wrong one several times locks the account.
 */
export function mayOverlap(kind: string, settings: Readonly<Record<string, unknown>>): boolean {
  if (kind === 'worker' || partsOfKind(kind, settings).length === 0) return false
  // the key of its search. An account on a site has one password
  if (kind === 'web') return settings.search !== undefined
  const { sign_in: signIn } = settings
  // a line to a database stays open, and is opened with one secret
  if (kind === 'graph' || (kind === 'index' && (signIn === 'password' || signIn === 'certificate'))) return false
  if (kind === 'sftp') return signIn === 'key'
  if (kind === 'sql') return (signIn ?? usualWay(settings.system)) !== 'password' || TWO_PASSWORDS.includes(settings.system)
  return !(typeof signIn === 'object' && signIn !== null && ('basic' in signIn || 'soap_header' in signIn))
}

/** Every secret that a function of a worker needs, by the names that the functions have for them. */
export function secretsOfFunctions(functions: unknown): string[] {
  const all = typeof functions === 'object' && functions !== null ? Object.values(functions as Record<string, { secrets?: unknown }>) : []
  return [...new Set(all.flatMap(({ secrets }) => (Array.isArray(secrets) ? secrets.map(String) : [])))]
}

/**
 * The same for every kind of connection. Those of a worker are secrets of their own, one for each that its functions name, and so are the passwords
 * with which an agent signs in on sites of the web, by the names of the sites. Of a ready connection,
 * `settings` are those that its description makes of them (`openApp`): what it signs in with stands there.
 */
export function partsOfKind(kind: string, settings: Readonly<Record<string, unknown>>): SecretPart[] {
  if (kind === 'sql') {
    if (settings.sign_in === 'certificate') return withCertificate(CERTIFICATE_ALONE.includes(settings.system))
    return ofDatabase(typeof settings.sign_in === 'string' ? settings.sign_in : usualWay(settings.system))
  }
  // the same two forms as those of a database
  if (kind === 'sftp') return ofDatabase(settings.sign_in === 'key' ? 'key_pair' : 'password')
  if (kind === 'index') return ofIndex(settings)
  // the account of a Neo4j in which facts of a knowledge base lie
  if (kind === 'graph') return [need('password')]
  if (kind === 'document_system') return ofDocuments(settings)
  if (kind === 'worker') return secretsOfFunctions(settings.functions).map((name) => ({ name, isRequired: true, isLong: true }))
  // the key of the search, and the passwords of the sites where an agent signs in. A site has a dot in its name, so none is called like the key
  if (kind === 'web') return [...(settings.search === undefined ? [] : [need('key')]), ...sitesWithSignIn(settings).map((name) => ({ name, isRequired: true, isLong: false }))]
  // an access token when the settings say nothing. An app of GitHub signs with the private key that GitHub has made for it
  if (kind === 'git') return typeof settings.sign_in === 'object' && settings.sign_in !== null && 'app' in settings.sign_in ? [need('key', true)] : partsFor({ sign_in: settings.sign_in ?? 'token' })
  return partsFor(settings)
}
