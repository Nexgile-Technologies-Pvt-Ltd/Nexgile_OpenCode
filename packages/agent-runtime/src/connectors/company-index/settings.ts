/**
 * The settings of a connection of the kind `index` (KBS-7, docs/agents/company-index.md): where the parts of a knowledge base are searched when they
 * do not lie in the database of the Runtime. Either a company has an index already, and the Runtime only reads it. Or the base writes the vectors of
 * its own documents into an index that the Runtime makes there for itself. The secret is no part of them.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { AwsSignInSchema, HttpTokenServiceSchema } from '../http/sign-ins/settings.ts'
import { addressSchema, AuthoritySchema, encryptionProblem, line, problemIn, signInAddresses, TlsSchema } from '../settings.ts'

/** How the Runtime speaks with a store, and what it can show there. The first way is the usual one. */
interface AboutStore {
  title: string
  over: 'http' | 'sql' | 'commands'
  ways: readonly Way[]
  /** An address as its owner finds it. */
  example: string
  /** For whom a token of the machine is, when the settings do not say it. */
  audience?: string
  /** The name of the service with which AWS signs for it, where there is one that nearly everybody has. */
  signsAs?: string
  /** Its maker offers no program that a test could start, so it was tried with a made-up service that follows the documents. Until somebody has done it with an account (#1960). */
  isOnlyMadeUp?: true
}
export const WAYS = ['key', 'password', 'certificate', 'machine', 'oauth', 'aws', 'none'] as const
export type Way = (typeof WAYS)[number]

export const STORES = {
  pgvector: { title: 'PostgreSQL with pgvector', over: 'sql', ways: ['password', 'certificate', 'machine'], example: 'documents-db.example.com', audience: 'https://ossrdbms-aad.database.windows.net' },
  'azure-ai-search': { title: 'Azure AI Search', over: 'http', ways: ['machine', 'key', 'oauth'], example: 'https://example.search.windows.net', audience: 'https://search.azure.com', isOnlyMadeUp: true },
  opensearch: { title: 'OpenSearch', over: 'http', ways: ['aws', 'password', 'none'], example: 'https://search.example.com:9200', signsAs: 'es' },
  elasticsearch: { title: 'Elasticsearch', over: 'http', ways: ['key', 'password', 'none'], example: 'https://search.example.com:9200' },
  qdrant: { title: 'Qdrant', over: 'http', ways: ['key', 'none'], example: 'https://vectors.example.com:6333' },
  weaviate: { title: 'Weaviate', over: 'http', ways: ['key', 'oauth', 'none'], example: 'https://vectors.example.com' },
  milvus: { title: 'Milvus', over: 'http', ways: ['password', 'key', 'none'], example: 'https://vectors.example.com:19530' },
  pinecone: { title: 'Pinecone', over: 'http', ways: ['key'], example: 'https://handbook-abc123.svc.example.com' },
  'mongodb-atlas': { title: 'MongoDB Atlas', over: 'commands', ways: ['password', 'machine'], example: 'cluster0.example.com' },
  neptune: { title: 'Neptune Database', over: 'http', ways: ['aws', 'none'], example: 'https://facts.example.com:8182', signsAs: 'neptune-db', isOnlyMadeUp: true },
  'neptune-analytics': { title: 'Neptune Analytics', over: 'http', ways: ['aws'], example: 'https://g-0123456789.eu-central-1.neptune-graph.example.com', signsAs: 'neptune-graph', isOnlyMadeUp: true },
} as const satisfies Record<string, AboutStore>
export type StoreName = keyof typeof STORES
export const STORE_NAMES = Object.keys(STORES) as [StoreName, ...StoreName[]]
export const aboutStore = (name: StoreName): AboutStore => STORES[name]

const fieldName = z.string().min(1).max(256).regex(/^[^\p{Cc}]+$/u, 'Write the name of the field as the index has it.')
const machineName = z.string().min(1).max(255).regex(/^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/i, 'Write only the name or the address of the machine, without "//" and without a port.')

/** Which field of the index holds what. */
export const IndexFieldsSchema = z.strictObject({
  text: fieldName,
  vector: fieldName.optional(),
  title: fieldName.optional(),
  /** Where a person reads the whole of it. */
  address: fieldName.optional(),
  rights: fieldName.optional(),
  date: fieldName.optional(),
})

const Identity = z.strictObject({
  /** The client id, when the machine has several identities. */
  identity: line.optional(),
  /** For whom the token is. Only for a store that has no usual one. */
  audience: line.optional(),
})
const SignInSchema = z.union(
  [z.enum(['key', 'password', 'certificate', 'machine', 'none']), z.strictObject({ machine: Identity }), z.strictObject({ oauth: HttpTokenServiceSchema }), z.strictObject({ aws: AwsSignInSchema })],
  { error: 'Say how the Runtime signs in: key, password, certificate, machine, none, { machine: { identity: … } }, { oauth: { token_url: …, client_id: … } } or { aws: { service: …, region: … } }.' },
)
export const wayOf = (signIn: z.infer<typeof SignInSchema>): Way => (typeof signIn === 'string' ? signIn : (Object.keys(signIn)[0] as Way))

/** What the field of the rights holds: a group of the sign-in of the company, a role of the area, or the address of a person. */
export const RIGHTS = ['groups', 'emails', 'roles'] as const

export const LEAST_REASON = 10
const Settings = z.strictObject({
  /** The knowledge base whose parts are found there. */
  base: z.string().min(1).max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Write the id of the knowledge base, such as "company-handbook".'),
  /** `read`: the company has it already, and nothing is ever written there. `write`: an index of our own, made by the Runtime. */
  use: z.enum(['read', 'write'], { error: 'Write "read" for an index that is there already, or "write" for one that the Runtime makes for itself.' }),
  store: z.enum(STORE_NAMES, { error: `Write one of: ${STORE_NAMES.join(', ')}.` }),
  /** Of a store that speaks HTTP. */
  url: addressSchema('https://search.example.com').refine((value) => !value.includes('?'), 'Leave out "?" and what comes after it.').optional(),
  /** Of a database. */
  host: machineName.optional(),
  port: z.int().min(1).max(65_535).optional(),
  database: z.string().min(1).max(128).regex(/^[^\p{Cc}]*$/u, 'Write one line.').optional(),
  user: line.optional(),
  sign_in: SignInSchema,
  tls: TlsSchema.optional(),
  ca: AuthoritySchema.optional(),
  /** Only of one that is there already. */
  index: z.string().min(1).max(512).regex(/^[^\p{Cc}]+$/u, 'Write the name of the index in one line.').optional(),
  fields: IndexFieldsSchema.optional(),
  rights: z.enum(RIGHTS).optional(),
  /** What stands in the field of the rights when everybody may see the part. */
  everybody: line.optional(),
  /** Without a field for the rights: an administrator says that everybody who may search in the base may see all of it, and why. */
  open_to_all: z.strictObject({ reason: z.string().trim().min(LEAST_REASON, `Say in at least ${LEAST_REASON} letters why everybody may see all of it.`).max(500) }).optional(),
  /** The model that made the vectors, as the settings of the models name it. Without it, the one of the area. */
  model: z.strictObject({ connection: line, model: line, known_as: line.optional(), dimensions: z.int().min(1).max(20_000).optional() }).optional(),
  at_once: z.int().min(1).max(200).optional(),
  per_second: z.int().min(1).max(1000).optional(),
})

const OF_READ = ['index', 'fields', 'rights', 'everybody', 'open_to_all', 'model'] as const
const OF_DATABASE = ['host', 'port', 'database'] as const

export const CompanyIndexSchema = Settings.superRefine((settings, ctx) => {
  const { store, use, url, sign_in: signIn, tls, fields } = settings
  const say = (path: string[], message: string) => ctx.addIssue({ code: 'custom', path, message })
  const about = aboutStore(store)
  const way = wayOf(signIn)
  if (!about.ways.includes(way)) say(['sign_in'], `${about.title} is not signed in to in this way. Write one of: ${about.ways.join(', ')}.`)
  if (about.over === 'http') {
    if (url === undefined) say(['url'], `Write the address, such as "${about.example}".`)
    for (const name of OF_DATABASE) if (settings[name] !== undefined) say([name], `${about.title} is found at its address: "url". Leave this out.`)
    if ((way === 'password') !== (settings.user !== undefined)) say(['user'], way === 'password' ? 'Write the name of the account whose password is the secret.' : 'Only a sign-in with a password has a name.')
    if (way === 'password' && store !== 'milvus' && settings.user?.includes(':')) say(['user'], 'A name with ":" cannot be sent.')
    for (const [path, address] of [...(url === undefined ? [] : [[['url'], url] as [string[], string]]), ...signInAddresses(signIn)]) {
      const problem = encryptionProblem(address, tls)
      if (problem !== null) say(path, problem)
    }
  } else {
    if (url !== undefined) say(['url'], `${about.title} is a database: write "host" and "database" in place of an address.`)
    if (settings.host === undefined) say(['host'], `Write the machine, such as "${about.example}".`)
    if (settings.database === undefined && (store === 'pgvector' || use === 'write')) say(['database'], 'Write the name of the database.')
    if (settings.user === undefined && !(store === 'mongodb-atlas' && way === 'machine')) say(['user'], 'Write the name of the account.')
  }
  if (way === 'machine' && about.audience === undefined && (typeof signIn === 'string' || !('machine' in signIn) || signIn.machine.audience === undefined)) say(['sign_in'], `Write for whom the token of the machine is: { machine: { audience: … } }, as ${about.title} has it in its own settings.`)

  if (use === 'write') {
    if (store === 'neptune' || store === 'neptune-analytics') say(['use'], `The Runtime does not write into ${about.title}: what is in a graph is more than parts of documents.`)
    for (const name of OF_READ) if (settings[name] !== undefined) say([name], 'Leave this out: the Runtime makes the index, and knows what is in it.')
    return
  }
  if (settings.index === undefined) say(['index'], 'Write the name of the index.')
  if (fields === undefined) return say(['fields'], 'Say which field holds the text: { text: … }.')
  const names = Object.entries(fields).filter(([what]) => what !== 'rights' && what !== 'date')
  for (const [at, [what, name]] of names.entries()) if (what === 'vector' && names.some(([, other], place) => place !== at && other === name)) say(['fields', 'vector'], 'One field cannot hold the vector and something else.')
  if (fields.rights === undefined) {
    if (settings.open_to_all === undefined) say(['fields', 'rights'], 'Say which field holds who may see a part. When the index has none, say why everybody who may search in the knowledge base may see all of it: { open_to_all: { reason: … } }.')
    for (const name of ['rights', 'everybody'] as const) if (settings[name] !== undefined) say([name], 'This says what stands in the field of the rights, and "fields" names none.')
  } else {
    if (settings.open_to_all !== undefined) say(['open_to_all'], 'There is a field that says who may see a part, so nobody has to open it to all.')
    if (settings.rights === undefined) say(['rights'], 'Say what stands in the field of the rights: groups, emails or roles.')
  }
})
export type CompanyIndexSettings = z.infer<typeof CompanyIndexSchema>

export const companyIndexProblem = (settings: unknown): string | null => problemIn(CompanyIndexSchema, settings)

/** Under which name a page keeps the connection of a base. One base has one. */
export const connectionOfBase = (base: string): string => {
  const whole = `index-${base}`
  // the id of a base can be longer than what is left of the 63 letters of a name
  return whole.length <= 63 ? whole : `${whole.slice(0, 52).replace(/-+$/, '')}-${createHash('sha256').update(base).digest('hex').slice(0, 10)}`
}

/** What makes it another index, or signs in to it in another way. */
export const WAY_OF_INDEX = ['store', 'url', 'host', 'port', 'database', 'user', 'tls', 'ca'] as const
