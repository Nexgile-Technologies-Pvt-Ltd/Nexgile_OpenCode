/**
 * The settings of the hosted Runtimes for real work (RDY-6): `STUDIO_HOSTED_*`. docs/agents/hosted-runtime-operators.md has the steps to switch them on. They are apart from those of the trials
 * (`../settings.ts`), and nothing of one kind holds for the other.
 *
 * `STUDIO_HOSTED_REAL` says who may order one: `off` (also when it is not set), `all`, or the short names of organisations. An organisation needs its switch `studio.gaps.hst` too. While there are regions, those
 * that are there go on.
 *
 * `STUDIO_HOSTED_REGIONS` lists the regions, such as `eu,us`. Each one has settings of its own, `STUDIO_HOSTED_EU_…`: where its machines run (one of the platform's own providers, whose variables
 * `RUNNER_…` count here as `STUDIO_HOSTED_EU_RUNNER_…`), its address, its buckets and its logs. **Each store of a customer's data has to name its region** (`HOSTED_STORES`), and one that lies
 * outside of `STUDIO_HOSTED_EU_WITHIN` stops the program at its start.
 */
import { STUDIO_HOSTED_KEY_PROVIDERS, STUDIO_HOSTED_LIMITS as L, STUDIO_HOSTED_STORES, type StudioHostedKeyProvider, type StudioHostedStore } from '@nexgile/platform-client'
import type { NexgileEnv, RunnersConfig } from '../../../config.ts'
import { isOfTheSiteOf } from '../settings.ts'
import { isPlaceSetting, listIn, parseWatch, WATCH_SETTINGS, type WatchConfig } from '../watch/settings.ts'

export const HOSTED_PROVIDERS = ['made-up', 'fly-machines', 'kubernetes'] as const
export type HostedProvider = (typeof HOSTED_PROVIDERS)[number]

/** A service that speaks S3 and, for users and keys, the interface of IAM. */
export interface BucketsConfig {
  address: string
  region: string
  /** May make buckets, users and keys, and no more. */
  access: { accessKeyId: string; secretAccessKey: string }
  /** Where users and keys are made, when that is another address. */
  usersAddress: string
}

export interface HostedRegion {
  /** Such as `eu`: in addresses, settings and the database. */
  code: string
  /** As people read it, such as "EU, Frankfurt". */
  name: string
  /** Below it each Runtime has its own address: `https://<label>.eu.hosted.example.com`. */
  address: { protocol: 'http:' | 'https:'; host: string }
  provider: HostedProvider
  /** The settings of the platform's provider. Null with `made-up`. */
  runners: RunnersConfig | null
  /** Null: the files lie on the volume of the machine. Only with `made-up`. */
  buckets: BucketsConfig | null
  /** The second place of the region, where the copies of each Runtime lie (RDY-7). A folder of this computer, or null for no copies at all: only with `made-up`. */
  copies: { buckets: BucketsConfig } | { folder: string } | null
  /** The addresses from which all machines of the region call out. Empty: they are not fixed. */
  goesOutFrom: readonly string[]
  /** Runtimes at once. */
  most: number
  /** Only `made-up`: an administrator's login of a PostgreSQL of this computer, on which there are no copies. */
  database: string | null
  /** Only `made-up`: the folder with the programs of PostgreSQL. Then each Runtime has one of its own, as everywhere else. */
  postgres: string | null
  /** Only `made-up`: `host:port` of systems on this computer that a customer may allow. Everywhere else what lies inside is refused, whoever allows it. */
  reaches: readonly string[]
  /** The name that the place itself has for the region of each store. */
  stores: Readonly<Record<StudioHostedStore, string>>
}

/** The clouds in which a customer's own key can be, and this program's own login in each. */
export interface OwnKeysConfig {
  providers: readonly StudioHostedKeyProvider[]
  /** This login by the name under which a customer lets it use a key, such as the ARN of a role. */
  logins: Readonly<Partial<Record<StudioHostedKeyProvider, string>>>
  /** A stand-in on this computer. Null: the cloud's own address. */
  endpoint: string | null
  /** The login of a pod in Azure, by the variables that AKS sets. */
  azure: { tenantId: string; clientId: string; federatedTokenFile: string; authorityHost: string | null } | null
  gcpMetadataHost: string | null
}

export interface HostedConfig {
  /** `all`, or the short names of the organisations. */
  for: 'all' | readonly string[]
  /** What a new Runtime runs, by digest, and what those that are there are brought to. Empty with `made-up` alone, or a version for the made-up machines, such as `made-up:1.8.3`. */
  image: string
  /** The version of the Runtime in that image, as people read it. Empty: nobody said it. */
  version: string
  /** It closes a hole: those that are there get it sooner than their window. */
  isSecurity: boolean
  regions: readonly HostedRegion[]
  /** The regions whose addresses this program answers. A program near its machines answers for one of them alone. */
  doors: readonly string[]
  /** Certificates for the own names of customers. Null: there are no own names. */
  certificates: {
    directory: string
    contact: string | null
    port: number
    host: string
    /** What stands in front of that port says who the person is (the PROXY protocol). */
    isTold: boolean
    authority: string | null
  } | null
  /** Null: every key is ours. */
  ownKeys: OwnKeysConfig | null
  watch: WatchConfig
}

const PREFIX = 'STUDIO_HOSTED_'
/** `aws-kms`: `OWN_KEYS_AWS_KMS_LOGIN` */
const loginSetting = (provider: StudioHostedKeyProvider): string => `OWN_KEYS_${provider.toUpperCase().replaceAll('-', '_')}_LOGIN`
const KNOWN: readonly string[] = ['REAL', 'REGIONS', 'IMAGE', 'IMAGE_VERSION', 'IMAGE_SECURITY', 'DOORS', 'CERTIFICATES', 'CERTIFICATES_CONTACT', 'CERTIFICATES_PORT', 'CERTIFICATES_HOST', 'CERTIFICATES_PROXY_PROTOCOL', 'CERTIFICATES_AUTHORITY_FILE', 'OWN_KEYS', 'OWN_KEYS_ADDRESS',
  ...STUDIO_HOSTED_KEY_PROVIDERS.map((one) => loginSetting(one)), ...WATCH_SETTINGS]
const OF_REGION = [
  'NAME', 'ADDRESS', 'PROVIDER', 'WITHIN', 'MACHINES_REGION', 'LOGS_REGION', 'GOES_OUT_FROM', 'MOST', 'DATABASE', 'DATABASE_FILE', 'REACHES', 'BUCKETS_ADDRESS', 'BUCKETS_USERS_ADDRESS', 'BUCKETS_REGION', 'BUCKETS_KEY_ID',
  'BUCKETS_KEY', 'BUCKETS_KEY_FILE', 'COPIES_ADDRESS', 'COPIES_USERS_ADDRESS', 'COPIES_REGION', 'COPIES_KEY_ID', 'COPIES_KEY', 'COPIES_KEY_FILE', 'COPIES_FOLDER', 'POSTGRES',
] as const
const CODE = /^[a-z][a-z0-9]{1,15}$/
/** `1.8.3`, `1.8.3-rc.1` */
const VERSION = /^\d{1,5}(?:\.\d{1,5}){1,3}(?:[-+][\w.+-]{1,30})?$/
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/
/** Let's Encrypt, whose directory is a part of its documentation. */
export const USUAL_CERTIFICATES = 'https://acme-v02.api.letsencrypt.org/directory'

export interface HostedSource {
  env: Record<string, string | undefined>
  nexgileEnv: NexgileEnv
  publicOrigin: string
  /** Reads the variables of a provider as the platform reads its own. It throws with what is wrong. */
  runnersOf(env: Record<string, string | undefined>): RunnersConfig
  readFile(path: string): string
}

/** The variables of the platform's provider of machines for one region, as `config.ts` reads them for the workspaces. */
export function runnerVariablesOf(env: Record<string, string | undefined>, code: string): Record<string, string | undefined> {
  const prefix = `${PREFIX}${code.toUpperCase()}_`
  const own: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(env)) if (!name.startsWith('RUNNER_') && !name.startsWith('STUDIO_') && !name.startsWith('NEXGILE_DEV_SHARED')) own[name] = value
  for (const [name, value] of Object.entries(env)) if (name.startsWith(`${prefix}RUNNER_`)) own[name.slice(prefix.length)] = value
  return { ...own, RUNNER_PROVIDER: env[`${prefix}PROVIDER`], RUNNER_IMAGE: env[`${PREFIX}IMAGE`] }
}

/** Where the machines of a provider are kept apart: two kinds in the same place would each remove what the other one made. */
const placeOf = (provider: string | undefined, env: Record<string, string | undefined>): string | null =>
  provider === 'fly-machines' ? `fly:${env.RUNNER_FLY_APP ?? ''}` : provider === 'kubernetes' ? `k8s:${env.RUNNER_K8S_NAMESPACE ?? 'nexgile-runners'}` : null

export function parseHosted({ env, nexgileEnv, publicOrigin, runnersOf, readFile }: HostedSource, problems: string[]): HostedConfig | null {
  const isLocal = nexgileEnv === 'development' || nexgileEnv === 'test'
  const say = (name: string, message: string) => void problems.push(`${PREFIX}${name}: ${message}`)
  const value = (name: string): string => env[PREFIX + name]?.trim() ?? ''
  const codes = [...new Set(value('REGIONS').split(',').map((one) => one.trim()).filter((one) => one !== ''))]
  for (const name of Object.keys(env).filter((one) => one.startsWith(PREFIX)).sort()) {
    const rest = name.slice(PREFIX.length)
    const code = codes.find((one) => rest.startsWith(`${one.toUpperCase()}_`))
    const own = code && rest.slice(code.length + 1)
    if (!KNOWN.includes(rest) && !isPlaceSetting(rest, listIn(value('PLACES'))) && !(own && ((OF_REGION as readonly string[]).includes(own) || own.startsWith('RUNNER_')))) problems.push(`${name} is not a setting of the hosted Runtimes (check the name, and that its region stands in ${PREFIX}REGIONS)`)
  }
  const real = value('REAL')
  const isOff = real === '' || real === 'off'
  // with regions there can be Runtimes at work: then nobody orders one, and those that are there go on and are looked after
  if (isOff && codes.length === 0) return null
  const slugs = isOff ? [] : real === 'all' ? null : [...new Set(real.split(',').map((one) => one.trim()).filter((one) => one !== ''))]
  if (slugs?.some((one) => !SLUG.test(one))) say('REAL', 'must be off, all, or the short names of organisations, with a comma between them')
  if (codes.length === 0) say('REGIONS', 'is needed: the regions to choose from, such as eu,us')
  for (const code of codes) if (!CODE.test(code) || code === 'place' || KNOWN.some((one) => one.startsWith(`${code.toUpperCase()}_`) || one === code.toUpperCase())) say('REGIONS', `"${code.slice(0, 40)}" cannot be the name of a region: 2 to 16 small letters and digits, such as eu`)
  const usable = codes.filter((code) => CODE.test(code))
  const image = value('IMAGE')
  const regions = usable.map((code) => parseRegion(code))
  const isReal = regions.some(({ provider }) => provider === 'fly-machines' || provider === 'kubernetes')
  if (isReal && !/@sha256:[0-9a-f]{64}$/.test(image)) say('IMAGE', 'is needed: the image of infra/hosted, by its digest (…@sha256:<64 hex>)')
  const version = value('IMAGE_VERSION') || (/^made-up:(.+)$/.exec(image)?.[1] ?? '')
  if (isReal ? !VERSION.test(version) : version !== '' && !VERSION.test(version)) say('IMAGE_VERSION', 'is needed: the version of the Runtime in that image, such as 1.8.3. People read it on the page and in the notice of an update')
  const security = value('IMAGE_SECURITY')
  if (!['', '0', '1'].includes(security)) say('IMAGE_SECURITY', 'must be 1 when the image closes a hole and is to come sooner than the window of each customer, or 0')

  function parseRegion(code: string): HostedRegion {
    const own = (name: (typeof OF_REGION)[number]): string => value(`${code.toUpperCase()}_${name}`)
    const wrong = (name: (typeof OF_REGION)[number], message: string) => say(`${code.toUpperCase()}_${name}`, message)
    /** A secret can lie in a file, as every other one of the platform. */
    const secret = (name: 'BUCKETS_KEY' | 'COPIES_KEY' | 'DATABASE'): string => {
      const file = own(`${name}_FILE`)
      if (file === '') return own(name)
      if (own(name) !== '') wrong(name, `is given twice: here and in ${PREFIX}${code.toUpperCase()}_${name}_FILE`)
      try {
        return readFile(file).trim()
      } catch {
        wrong(`${name}_FILE`, 'cannot be read')
        return ''
      }
    }
    const provider = own('PROVIDER')
    const isKnown = (HOSTED_PROVIDERS as readonly string[]).includes(provider)
    if (!isKnown) wrong('PROVIDER', `is needed: one of ${HOSTED_PROVIDERS.join(', ')}`)
    else if (provider === 'made-up' && !isLocal) wrong('PROVIDER', `made-up is for development and tests, and is refused in ${nexgileEnv}`)
    if (own('NAME') === '' || own('NAME').length > 100) wrong('NAME', 'is needed: the region as people say it, such as EU, Frankfurt')

    const url = URL.parse(own('ADDRESS'))
    if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash) wrong('ADDRESS', 'is needed: an address such as https://eu.hosted.example.com, below which each Runtime has its own')
    else if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:' && /(?:^|\.)localhost$/.test(url.hostname))) wrong('ADDRESS', 'must begin with https:// (http:// only for localhost)')
    else if (url.hostname.length > 200 || /^[\d.]+$|^\[/.test(url.hostname)) wrong('ADDRESS', 'must have a name: each Runtime puts its own in front of it')
    else if (!isLocal && isOfTheSiteOf(publicOrigin, url)) wrong('ADDRESS', "must be on another domain than the platform's own (PLATFORM_PUBLIC_URL): below the same domain, a page of a Runtime could write and read cookies of ours")

    let runners: RunnersConfig | null = null
    const machines = runnerVariablesOf(env, code)
    if (provider === 'fly-machines' || provider === 'kubernetes') {
      try {
        if (/@sha256:[0-9a-f]{64}$/.test(image)) runners = runnersOf(machines)
      } catch (err) {
        for (const one of err instanceof Error && 'problems' in err ? (err.problems as string[]) : ['RUNNER_PROVIDER: its settings cannot be read']) if (one.startsWith('RUNNER_')) problems.push(`${PREFIX}${code.toUpperCase()}_${one}`)
      }
    }
    const database = secret('DATABASE') || null
    const postgres = own('POSTGRES') || null
    if (provider === 'made-up' && postgres === null && (database === null || !/^postgres(?:ql)?:\/\//.test(database))) wrong('DATABASE', "is needed with made-up: an administrator's address of a PostgreSQL on this computer")
    if (isKnown && provider !== 'made-up' && database !== null) wrong('DATABASE', 'is only for made-up: every other Runtime brings its own database')
    if (isKnown && provider !== 'made-up' && postgres !== null) wrong('POSTGRES', 'is only for made-up: every other Runtime brings its own database')
    if (postgres !== null && database !== null) wrong('POSTGRES', 'and DATABASE are two ways to a database. Name one of them')

    const reaches = own('REACHES').split(',').map((one) => one.trim()).filter((one) => one !== '')
    if (reaches.length > 0 && provider !== 'made-up') wrong('REACHES', 'is only for made-up: nothing that lies inside of the place is ever reached')
    for (const one of reaches) if (!/^[a-z0-9.-]+:\d{1,5}$/i.test(one)) wrong('REACHES', `"${one.slice(0, 60)}" is not host:port`)

    /** Of the files, or of their copies: `BUCKETS_…` and `COPIES_…`. Null: nobody named one. */
    const bucketsIn = (kind: 'BUCKETS' | 'COPIES'): BucketsConfig | null => {
      const [address, id, key] = [own(`${kind}_ADDRESS`), own(`${kind}_KEY_ID`), secret(`${kind}_KEY`)]
      if (address === '') return null
      for (const name of [`${kind}_ADDRESS`, `${kind}_USERS_ADDRESS`] as const) {
        if (own(name) === '') continue
        const read = URL.parse(own(name))
        if (!read || read.username || read.password || read.search || read.hash || !(read.protocol === 'https:' || (isLocal && read.protocol === 'http:'))) wrong(name, 'must be an https address')
      }
      if (id === '' || /\s/.test(id)) wrong(`${kind}_KEY_ID`, 'is needed: the name of a key that may make buckets, users and keys')
      if (key === '' || /\s/.test(key)) wrong(`${kind}_KEY`, 'is needed: the key itself')
      return { address: address.replace(/\/+$/, ''), region: own(`${kind}_REGION`), access: { accessKeyId: id, secretAccessKey: key }, usersAddress: (own(`${kind}_USERS_ADDRESS`) || address).replace(/\/+$/, '') }
    }
    const buckets = bucketsIn('BUCKETS')
    if (!buckets && isKnown && provider !== 'made-up') wrong('BUCKETS_ADDRESS', 'is needed: the service in this region that speaks S3, in which each Runtime gets a bucket')
    const second = bucketsIn('COPIES')
    const folder = own('COPIES_FOLDER')
    if (!second && isKnown && provider !== 'made-up') wrong('COPIES_ADDRESS', 'is needed: a second place in this region that speaks S3, in which the copies of each Runtime lie')
    // one place that breaks may not take both
    if (second && buckets && second.address === buckets.address && second.region === buckets.region) wrong('COPIES_ADDRESS', 'is the place of the files. The copies need a second one, with another address or another region of the same service')
    if (folder !== '' && (provider !== 'made-up' || second !== null)) wrong('COPIES_FOLDER', 'is only for made-up, and only without COPIES_ADDRESS')
    if ((second !== null || folder !== '') && provider === 'made-up' && postgres === null) wrong('POSTGRES', 'is needed for copies: only a PostgreSQL of its own can be copied')
    const copies: HostedRegion['copies'] = second ? { buckets: second } : folder !== '' ? { folder } : null

    const goesOutFrom = [...new Set(own('GOES_OUT_FROM').split(',').map((one) => one.trim()).filter((one) => one !== ''))]
    for (const one of goesOutFrom) if (!/^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?$|^[\da-f:]+(?:\/\d{1,3})?$/i.test(one)) wrong('GOES_OUT_FROM', `"${one.slice(0, 60)}" is not an address such as 203.0.113.14`)
    const most = own('MOST') === '' ? L.mostUsual : Number(own('MOST'))
    if (!Number.isInteger(most) || most < 1 || most > 100_000) wrong('MOST', 'must be a whole number from 1 to 100000')

    // where each store is, in the words of the place that has it. On Fly.io the region of a machine is a setting of its provider; a cluster does not say where it is, so its operator does
    const machinesRegion = provider === 'made-up' ? code : provider === 'fly-machines' ? (machines.RUNNER_FLY_REGION ?? '') : own('MACHINES_REGION')
    const stores = {
      machine: machinesRegion, volume: machinesRegion, database: machinesRegion,
      files: buckets ? buckets.region : machinesRegion, exports: buckets ? buckets.region : machinesRegion,
      copies: second ? second.region : machinesRegion, logs: provider === 'made-up' ? code : own('LOGS_REGION'),
    } satisfies Record<StudioHostedStore, string>
    const within = new Set([code, ...own('WITHIN').split(',').map((one) => one.trim()).filter((one) => one !== '')])
    const machinesFrom = provider === 'fly-machines' ? 'RUNNER_FLY_REGION' : 'MACHINES_REGION'
    const from: Record<StudioHostedStore, string> = { machine: machinesFrom, volume: machinesFrom, database: machinesFrom, files: 'BUCKETS_REGION', exports: 'BUCKETS_REGION', copies: 'COPIES_REGION', logs: 'LOGS_REGION' }
    const said = new Set<string>()
    // of a provider that there is not, nothing else can be said
    for (const store of isKnown ? STUDIO_HOSTED_STORES : []) {
      const at = stores[store]
      if (within.has(at) || said.has(at + from[store])) continue
      said.add(at + from[store])
      say(`${code.toUpperCase()}_${from[store]}`, at === '' ? `is needed: the region in which the ${store} of a customer lies` : `"${at.slice(0, 60)}" is no region of ${code}. When it is, name it in ${PREFIX}${code.toUpperCase()}_WITHIN`)
    }
    return { code, name: own('NAME'), address: { protocol: url?.protocol === 'http:' ? 'http:' : 'https:', host: url?.host ?? '' }, provider: provider as HostedProvider, runners, buckets, copies, goesOutFrom, most, database, postgres, reaches, stores }
  }

  // each of them removes the machines that it does not know
  const places = new Map<string, string>()
  const claim = (who: string, place: string | null) => {
    if (place === null) return
    const before = places.get(place)
    if (before) problems.push(`${PREFIX}${who}: is the place of ${before}. Each needs one of its own`)
    else places.set(place, who)
  }
  const others = [['the workspaces', env.RUNNER_PROVIDER, 'RUNNER_'], ['the trials', env.STUDIO_TRIALS_PROVIDER, 'STUDIO_TRIALS_RUNNER_']] as const
  for (const [who, provider, prefix] of others) {
    const place = placeOf(provider, { RUNNER_FLY_APP: env[`${prefix}FLY_APP`], RUNNER_K8S_NAMESPACE: env[`${prefix}K8S_NAMESPACE`] })
    if (place) places.set(place, who)
  }
  for (const { code, provider } of regions) claim(`${code.toUpperCase()}_RUNNER_${provider === 'fly-machines' ? 'FLY_APP' : 'K8S_NAMESPACE'}`, placeOf(provider, runnerVariablesOf(env, code)))
  const hosts = regions.map(({ address }) => address.host).filter((one) => one !== '')
  if (new Set(hosts).size < hosts.length) say('REGIONS', 'have the same address twice: each one needs its own')

  const doors = value('DOORS') === '' ? usable : value('DOORS').split(',').map((one) => one.trim()).filter((one) => one !== '')
  for (const one of doors) if (!usable.includes(one)) say('DOORS', `"${one.slice(0, 40)}" is no region`)
  let certificates: HostedConfig['certificates'] = null
  const directory = value('CERTIFICATES')
  if (directory !== '' && directory !== 'none') {
    const at = URL.parse(directory === 'usual' ? USUAL_CERTIFICATES : directory)
    if (!at || at.protocol !== 'https:') say('CERTIFICATES', 'must be none, usual (Let\'s Encrypt), or the https address of a directory as RFC 8555 describes it')
    const port = Number(value('CERTIFICATES_PORT') || '8443')
    if (!Number.isInteger(port) || port < 0 || port > 65_535 || (port === 0 && !isLocal)) say('CERTIFICATES_PORT', 'must be a port, at which this program answers the own names of customers')
    const contact = value('CERTIFICATES_CONTACT') || null
    if (contact !== null && !/^[^\s@]+@[^\s@]+$/.test(contact)) say('CERTIFICATES_CONTACT', 'is not an email address')
    const told = value('CERTIFICATES_PROXY_PROTOCOL')
    if (!['', '0', '1'].includes(told)) say('CERTIFICATES_PROXY_PROTOCOL', 'must be 1 when what stands in front of that port says by the PROXY protocol who the person is, or 0')
    let authority: string | null = null
    if (value('CERTIFICATES_AUTHORITY_FILE') !== '') {
      if (!isLocal) say('CERTIFICATES_AUTHORITY_FILE', 'is only for a made-up authority of a test')
      else {
        try {
          authority = readFile(value('CERTIFICATES_AUTHORITY_FILE'))
        } catch {
          say('CERTIFICATES_AUTHORITY_FILE', 'cannot be read')
        }
      }
    }
    certificates = { directory: at?.href ?? '', contact, port, host: value('CERTIFICATES_HOST') || '0.0.0.0', isTold: told === '1', authority }
  }
  return { for: slugs ?? 'all', image, version, isSecurity: security === '1', regions, doors, certificates, ownKeys: parseOwnKeys(), watch: parseWatch({ value, say, readFile }) }

  function parseOwnKeys(): OwnKeysConfig | null {
    const providers = [...new Set(value('OWN_KEYS').split(',').map((one) => one.trim()).filter((one) => one !== '' && one !== 'none'))]
    if (providers.length === 0) return null
    for (const one of providers) if (!(STUDIO_HOSTED_KEY_PROVIDERS as readonly string[]).includes(one)) say('OWN_KEYS', `"${one.slice(0, 40)}" is none of ${STUDIO_HOSTED_KEY_PROVIDERS.join(', ')}`)
    const logins: Partial<Record<StudioHostedKeyProvider, string>> = {}
    for (const one of STUDIO_HOSTED_KEY_PROVIDERS) {
      const login = value(loginSetting(one))
      if (login.length > 500 || /[\r\n]/.test(login)) say(loginSetting(one), 'must be one line of at most 500 characters')
      if (providers.includes(one) && login === '') say(loginSetting(one), 'is needed: the name of the login of this program there, such as the ARN of its role. Customers let it use their key')
      else if (login !== '') logins[one] = login
    }
    const { AZURE_TENANT_ID: tenantId = '', AZURE_CLIENT_ID: clientId = '', AZURE_FEDERATED_TOKEN_FILE: federatedTokenFile = '' } = env
    const hasAzure = tenantId !== '' && clientId !== '' && federatedTokenFile !== ''
    if (providers.includes('azure-key-vault') && !hasAzure) say('OWN_KEYS', 'azure-key-vault needs AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_FEDERATED_TOKEN_FILE, the login of this program in Azure')
    const endpoint = value('OWN_KEYS_ADDRESS') || null
    if (endpoint !== null && !(isLocal && URL.canParse(endpoint))) say('OWN_KEYS_ADDRESS', 'is only for a stand-in on this computer')
    return { providers: providers as StudioHostedKeyProvider[], logins, endpoint: endpoint?.replace(/\/+$/, '') ?? null, azure: hasAzure ? { tenantId, clientId, federatedTokenFile, authorityHost: env.AZURE_AUTHORITY_HOST ?? null } : null, gcpMetadataHost: env.GCE_METADATA_HOST ?? null }
  }
}

/** Whether an organisation with this short name can have one at all. */
export const isHostedFor = ({ for: whom }: Pick<HostedConfig, 'for'>, slug: string): boolean => whom === 'all' || whom.includes(slug)

export const regionOf = ({ regions }: Pick<HostedConfig, 'regions'>, code: string): HostedRegion | null => regions.find((one) => one.code === code) ?? null

/** The address of a Runtime below that of its region, without a slash at the end. */
/** Below the address of a Runtime: where the customer's sign-in service sends people back. */
export const SIGN_IN_BACK = '/sign-in/callback'
export const addressIn = ({ address }: Pick<HostedRegion, 'address'>, label: string): string => `${address.protocol}//${label}.${address.host}`

/** The label in a host of this region. Null: it is another host. An empty text: it is one of ours, and nobody can have it. */
export function labelIn({ address }: Pick<HostedRegion, 'address'>, host: string): string | null {
  if (!host.endsWith(`.${address.host}`)) return null
  const label = host.slice(0, -address.host.length - 1)
  return /^[a-z0-9]{20}$/.test(label) ? label : ''
}

/** Where people come to it: by its own name once somebody said so, else below its region. */
export const addressOfHosted = (region: Pick<HostedRegion, 'address'>, label: string, domain: { name: string; state: string } | null): string => (domain?.state === 'used' ? `https://${domain.name}` : addressIn(region, label))
