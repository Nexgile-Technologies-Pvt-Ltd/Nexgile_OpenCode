/**
 * The settings of a Runtime that Nexgile runs for a customer's real work (RDY-6, docs/agents/hosted-runtime.md). They have two parts:
 *
 * - **The place** (`OURS`): the address, the database, the files, the keys and the way to the sign-in service. The platform sends them, and nobody else says them.
 * - **The customer's own part**: areas, roles, models, mail and whatever else a settings file has, as docs/agents/runtime.md describes it. It is checked here, by the same program that uses
 *   it. A secret in it is a name (`{ env: ERP_KEY }`) whose value the customer gave beside it. It reads no file and no other variable of this machine: those are the place's.
 */
import { isMap, isNode, parseDocument, stringify } from 'yaml'
import { z } from 'zod'
import { parseSettings, type Settings, SettingsError, type SettingsProblem } from '../settings.ts'
import { CHECK_KEY } from './check-release.ts'

/** The names of variables that only this program sets, for itself. */
export const ENV = { database: 'NEXGILE_HOSTED_DATABASE_URL', owner: 'NEXGILE_HOSTED_DATABASE_OWNER_URL', client: 'NEXGILE_HOSTED_SIGN_IN_SECRET', bucketId: 'NEXGILE_HOSTED_BUCKET_ID', bucketKey: 'NEXGILE_HOSTED_BUCKET_KEY', key: 'NEXGILE_HOSTED_KEY_' } as const
/** What the customer's part never says. */
export const OURS = ['address', 'listen', 'clientCertificateHeader', 'database', 'objects', 'encryptionKeys', 'development', 'signIn', 'releases', 'network', 'boxes', 'office', 'grpc'] as const
/** Of the connection with Studio, the customer says what it may tell and be told. */
const STUDIO_OURS = ['address', 'testDatabase'] as const
/** Of a secret of the customer. */
export const SECRET_NAME = /^(?!NEXGILE_)[A-Z][A-Z0-9_]{0,63}$/
/** The area in which it is looked whether the Runtime works. It is ours, and the customer's part names none like it. */
export const CHECK_AREA = 'nexgile-check'
/** Below it lie the files of the Runtime in its bucket. What the platform keeps there of an export lies beside it. */
export const OBJECTS_PREFIX = 'runtime/'

const Name = z.string().min(1).max(200)
const Secret = z.string().min(1).max(20_000)

export const SignIn = z.object({
  issuer: z.string().min(1).max(500),
  clientId: Name,
  /** Null: the client proves itself by PKCE alone. */
  clientSecret: Secret.nullable(),
  groupsClaim: Name,
  scopes: z.array(Name).max(30),
  /** An address counts although the service does not say that it is verified, as Microsoft Entra ID never says it. */
  trustAddresses: z.boolean().default(false),
  /** The services of before, of which the customer said that their people are the same: who comes is found once more by the address that the service of today calls verified (docs/agents/change-sign-in.md).
   *  None: they are other people. Null: there was no other service, or nobody was asked. */
  formerly: z.array(z.object({ issuer: z.string().min(1).max(500), until: z.iso.date() })).max(10).nullable().default(null),
})
const written = ({ clientSecret: _, trustAddresses, formerly, ...rest }: z.infer<typeof SignIn>) => ({
  ...rest, ...(trustAddresses && { trustAddresses }), ...(formerly && { formerly: formerly.map(({ issuer, until }) => ({ issuer, people: 'address', until })) }),
})

const BucketAt = z.object({ endpoint: z.string().max(500), region: Name, name: Name, accessKeyId: Name, secretAccessKey: Secret })

/** Where the copies of this Runtime lie, and the keys that open them (RDY-7). The first one seals what is new. */
export const Copies = z.object({
  /** A folder: only on a computer for development. */
  place: z.union([z.object({ bucket: BucketAt }), z.object({ folder: z.string().min(1).max(1_000) })]),
  keys: z.array(z.object({ id: z.string().min(1).max(63), key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/) })).min(1).max(50),
})

/** What lies on the volume when the machine begins with it (RDY-7). */
export const Begin = z.discriminatedUnion('kind', [
  /** Nothing: the database is made. */
  z.object({ kind: z.literal('new') }),
  /** The database of before. When it is not there, nothing is made, and the platform hears of it. */
  z.object({ kind: z.literal('there') }),
  /** Nothing, or what this very restore has brought there already. */
  z.object({
    kind: z.literal('copy'),
    /** Of this restore. */
    id: z.uuid(),
    /** The whole copy from which it begins, and the one whose point it is when that is a later one. */
    base: z.uuid(),
    point: z.uuid(),
    /** `point`: the moment of `point`. `end`: as far as the log goes. */
    to: z.union([z.object({ kind: z.literal('point') }), z.object({ kind: z.literal('end') }), z.object({ kind: z.literal('at'), at: z.iso.datetime() })]),
  }),
])

/**
 * What the machine is for (RDY-7). `work`: the Runtime itself. The others stand beside it, with a database that was brought back from the copies:
 * `look`: people look into it. Nothing in it works, and nothing can be changed. `try`: the platform sees whether everything is there and the Runtime works with it.
 */
export const USES = ['work', 'look', 'try'] as const

/** Everything that the platform sends to the machine (`HostedSpec` of apps/platform-api/src/studio/hosted/real/spec.ts). What a machine of before does not know, it leaves out: the platform can be newer. */
export const Spec = z.object({
  /** Counts up with every change. */
  generation: z.int().min(1),
  /** The Runtime does not run, and nothing in it changes: before the last export, for one. */
  isPaused: z.boolean(),
  /** Where people open it, without a slash at the end. */
  address: z.string().min(1).max(500),
  /** The logins of the database are worked out from it, so that no file on the volume has one. */
  seed: z.string().regex(/^[\w-]{43}$/),
  /** The first one encrypts what is new. */
  encryptionKeys: z.array(z.object({ id: z.string().min(1).max(63), key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/) })).min(1).max(20),
  /** Null: the files lie in a folder of the volume. Only on a computer for development. */
  bucket: BucketAt.nullable(),
  /** Null: the customer did not say yet how their people sign in. Then the machine waits, and nobody comes in. */
  signIn: SignIn.nullable(),
  studio: z.object({
    address: z.string().min(1).max(500),
    /** Connects the Runtime with Studio, once. Null: it is connected. */
    code: z.string().min(1).max(200).nullable(),
    /** Of the organisation: whose releases are taken. */
    keys: z.array(z.object({ name: Name, publicKey: z.string().min(1).max(2_000) })).max(100),
  }),
  /** The customer's own part, as YAML. */
  settings: z.string().max(1_000_000),
  /** Its secrets, by name. */
  secrets: z.record(z.string().regex(SECRET_NAME), Secret).refine((all) => Object.keys(all).length <= 200, 'has more than 200'),
  /** Null: there are none. Only on a computer for development. */
  copies: Copies.nullable().default(null),
  begin: Begin.default({ kind: 'new' }),
  use: z.enum(USES).default('work'),
  /** Where the sign-in service sends people back, when it does not know this address. */
  signInBack: z.string().min(1).max(600).nullable().default(null),
})
export type Spec = z.infer<typeof Spec>

/** What this machine adds. */
export interface Here {
  /** For relative paths. Nothing of the customer's part leads there. */
  folder: string
  port: number
  databaseUrl: string
  ownerUrl: string
  /** Where the files lie when the spec has no bucket. */
  objectsFolder: string
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The customer's part as it was written, or everything that no Runtime of ours takes from there. */
function readOwnPart(text: string, secrets: Readonly<Record<string, string>>): Record<string, unknown> {
  const doc = parseDocument(text, { prettyErrors: false })
  let value: unknown
  // the parser's own message can quote the text
  if (doc.errors.length > 0) throw new SettingsError(doc.errors.slice(0, 20).map(({ code }) => ({ field: 'the file', message: code === 'DUPLICATE_KEY' ? 'has the same setting twice' : `is not valid YAML (${code.toLowerCase().replaceAll('_', ' ')})` })))
  try {
    value = doc.toJS({ maxAliasCount: 100 })
  } catch {
    throw new SettingsError([{ field: 'the file', message: 'is not valid YAML (its aliases do not end)' }])
  }
  if (!isGroup(value)) throw new SettingsError([{ field: 'the file', message: 'has no settings' }])
  const problems: SettingsProblem[] = []
  for (const name of OURS) if (name in value) problems.push({ field: name, message: 'is set by Nexgile for a hosted Runtime. Take it out of here' })
  if (isGroup(value.areas) && CHECK_AREA in value.areas) problems.push({ field: `areas.${CHECK_AREA}`, message: 'is the area in which Nexgile looks whether the Runtime works. Give yours another name' })
  if (isGroup(value.studio)) for (const name of STUDIO_OURS) if (name in value.studio) problems.push({ field: `studio.${name}`, message: 'is set by Nexgile for a hosted Runtime. Take it out of here' })
  const look = (at: unknown, path: string): void => {
    if (Array.isArray(at)) return at.forEach((one, i) => look(one, `${path}.${i}`))
    if (!isGroup(at)) return
    const names = Object.keys(at)
    if (names.length === 1 && names[0] === 'file') problems.push({ field: path, message: 'names a file, and a hosted Runtime reads none. Give the value as a secret of this page, and name it here as { env: NAME }' })
    else if (names.length === 1 && names[0] === 'env' && typeof at.env === 'string' && !Object.hasOwn(secrets, at.env)) problems.push({ field: path, message: 'names a secret that this page does not have. Add it there first' })
    else {
      for (const name of names) {
        const place = path === '' ? name : `${path}.${name}`
        if (/folder$/i.test(name) && typeof at[name] === 'string') problems.push({ field: place, message: 'names a folder, and a hosted Runtime reads none' })
        else look(at[name], place)
      }
    }
  }
  look(Object.fromEntries(Object.entries(value).filter(([name]) => !(OURS as readonly string[]).includes(name))), '')
  if (problems.length > 0) throw new SettingsError(problems)
  return value
}

/** The settings of the Runtime, and the environment in which they are read. Throws a `SettingsError` with everything that is wrong in the customer's part. */
export function hostedSettings(spec: Spec, here: Here): { settings: Settings; env: Record<string, string>; text: string } {
  const own = readOwnPart(spec.settings, spec.secrets)
  const env: Record<string, string> = {
    ...spec.secrets,
    [ENV.database]: here.databaseUrl, [ENV.owner]: here.ownerUrl,
    ...Object.fromEntries(spec.encryptionKeys.map(({ key }, i) => [`${ENV.key}${i}`, key])),
    ...(spec.signIn?.clientSecret && { [ENV.client]: spec.signIn.clientSecret }),
    ...(spec.bucket && { [ENV.bucketId]: spec.bucket.accessKeyId, [ENV.bucketKey]: spec.bucket.secretAccessKey }),
  }
  const textWith = (areas: unknown) => JSON.stringify({
    ...own, areas,
    address: spec.address,
    listen: `127.0.0.1:${here.port}`,
    database: { url: { env: ENV.database }, ownerUrl: { env: ENV.owner } },
    // a machine beside the Runtime writes into its own folder, and reads the bucket (copies/files.ts)
    objects: spec.bucket && spec.use === 'work'
      ? { s3: { bucket: spec.bucket.name, region: spec.bucket.region, endpoint: spec.bucket.endpoint, prefix: OBJECTS_PREFIX, accessKeyId: { env: ENV.bucketId }, secretAccessKey: { env: ENV.bucketKey } } }
      : { folder: here.objectsFolder },
    encryptionKeys: spec.encryptionKeys.map(({ id }, i) => ({ id, key: { env: `${ENV.key}${i}` } })),
    signIn: signInOf(spec),
    studio: { ...(isGroup(own.studio) && own.studio), address: spec.studio.address },
    releases: { keys: [...spec.studio.keys, { name: CHECK_KEY_NAME, publicKey: CHECK_KEY }] },
    // a machine beside the Runtime calls nobody. How people sign in there does not go this way (machine.ts)
    ...(spec.use !== 'work' && { network: { only: [] } }),
  }, null, 2)
  const at = { folder: here.folder, env }
  // what is wrong in the customer's part is said of that part alone
  const holders = administratorsOf(parseSettings(textWith(own.areas), at))
  const text = textWith({ ...(own.areas as object), [CHECK_AREA]: { ...CHECK_SETTINGS, ...(holders.groups.length + holders.people.length > 0 && { roles: { administrator: holders, operator: holders } }) } })
  return { settings: parseSettings(text, at), env, text }
}

const CHECK_KEY_NAME = 'Nexgile: does this Runtime work?'
/** A day is enough to look at what it did. It is for tests, so nobody takes what lies there for work. */
const CHECK_SETTINGS = { name: 'Does this Runtime work? (Nexgile)', timeZone: 'UTC', forTests: true, recordDays: 1, observationDays: 1, features: ['flows', 'runs'] }

/** Before the customer says how their people sign in, the settings are read as if somebody had: only then is everything else in them checked. */
const NO_SIGN_IN = { issuer: 'https://sign-in.invalid', clientId: 'nobody' }
function signInOf({ signIn }: Spec): object {
  if (!signIn) return NO_SIGN_IN
  return { ...written(signIn), ...(signIn.clientSecret !== null && { clientSecret: { env: ENV.client } }) }
}

/** Who is administrator in some area: these groups of the sign-in service, and these people. */
export function administratorsOf({ areas }: Pick<Settings, 'areas'>): { groups: string[]; people: string[] } {
  const holders = areas.flatMap(({ roles }) => (roles.administrator ? [roles.administrator] : []))
  return { groups: [...new Set(holders.flatMap(({ groups }) => groups))], people: [...new Set(holders.flatMap(({ people }) => people.map((one) => one.toLowerCase())))] }
}

/** The name under which a Runtime of the customer's own finds the secret of its sign-in. */
const SIGN_IN_SECRET = 'SIGN_IN_SECRET'
/**
 * For a Runtime of the customer's own: their part as they wrote it, with their comments, and what stays the same there: Studio, whose signature counts, and how people sign in. Where it is, its database, its
 * files and its keys they write themselves. `secrets`: the names of those that it needs.
 */
export function settingsToTake({ settings, secrets, signIn, studio }: Pick<Spec, 'settings' | 'secrets' | 'signIn' | 'studio'>): { text: string; secrets: string[] } {
  const clientSecret = signIn?.clientSecret ?? null
  const ours = {
    ...(signIn && { signIn: { ...written(signIn), ...(clientSecret !== null && { clientSecret: { env: SIGN_IN_SECRET } }) } }),
    releases: { keys: studio.keys },
  }
  const { text, isIn } = withAddress(settings.endsWith('\n') || settings === '' ? settings : `${settings}\n`, studio.address)
  return {
    text: `${text}\n# What was the same for the Runtime at Nexgile\n${stringify({ ...(!isIn && { studio: { address: studio.address } }), ...ours }, { lineWidth: 0 })}`,
    secrets: [...Object.keys(secrets), ...(clientSecret === null ? [] : [SIGN_IN_SECRET])].sort(),
  }
}

/** Their own group `studio` gets the address as its first line, and nothing else of the text changes. */
function withAddress(text: string, address: string): { text: string; isIn: boolean } {
  const group: unknown = parseDocument(text).get('studio', true)
  if (!isNode(group) || !group.range) return { text, isIn: false }
  const at = group.range[0]
  const line = `address: ${JSON.stringify(address)}`
  // a group with nothing in it yet
  if (!isMap(group)) return { text: `${text.slice(0, at)}\n  ${line}${text.slice(at)}`, isIn: true }
  if (group.flow) return { text: `${text.slice(0, at + 1)} ${line}${group.items.length > 0 ? ',' : ' '}${text.slice(at + 1)}`, isIn: true }
  const indent = ' '.repeat(at - (text.lastIndexOf('\n', at - 1) + 1))
  return { text: `${text.slice(0, at)}${line}\n${indent}${text.slice(at)}`, isIn: true }
}
