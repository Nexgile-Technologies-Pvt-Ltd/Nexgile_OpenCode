/**
 * MCH-9 (#2334): what the administrator of a machine says, in one file (JSON) that nobody else writes: `/etc/nexgile-machine/settings.json`. docs/cloud/own-machines.md
 * explains each part. `pair` makes the file when there is none; everything in it but `server` may be left out.
 *
 * The platform cannot change it, and what it says only makes narrower what the organisation allows. What is wrong with it is said with the place in it, and never
 * with a value: the address of a proxy may hold a password.
 */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { rootCertificates } from 'node:tls'
import { GraphicsCardKind, MACHINE_LIMITS, MachineLabel, MachineName } from '@nexgile/platform-client/schemas/own-machines'
import type { MachineSystem } from '@nexgile/platform-client/schemas/workspaces'
import { z } from 'zod'
import { parseAllowEntry, readMachineNetworks } from '../../cloud-runner/src/egress-allow-list.ts'
import { PLACES, systemHere } from './native/system.ts'
import { goesDirect } from './way.ts'

export const { settings: SETTINGS_FILE, folder: FOLDER } = PLACES[systemHere()]
/** Longer, and the path of a workspace's socket below it is more than Linux takes. */
const FOLDER_CHARS = 45

/** Something is wrong with the settings or with this machine, in words for its administrator. */
export class Problem extends Error {
  override readonly name = 'Problem'
}

const isHere = (host: string) => host === 'localhost' || /^127(?:\.\d{1,3}){3}$/.test(host)
const Server = z
  .string()
  .max(500)
  .refine((v) => {
    const url = URL.parse(v)
    return url !== null && (url.protocol === 'https:' || (url.protocol === 'http:' && isHere(url.hostname))) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
  }, 'is not an address that begins with https://, without a path')
  .transform((v) => new URL(v).origin)
const Proxy = z.string().max(1_000).refine((v) => URL.parse(v)?.protocol === 'http:', 'is not a proxy such as http://proxy.example.test:3128')
const Path = z.string().max(1_000).refine(isAbsolute, 'is not a path from the root')
const Host = z.string().max(260).refine((v) => !('problem' in parseAllowEntry(v)), 'is not a host, *.domain or host:port')
const Network = z.string().max(60).refine((v) => readMachineNetworks([v]).problems.length === 0, 'is not a private network such as 10.20.0.0/16')
const Clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'is not a time such as 02:30')
/** An Ed25519 key, base64url. */
const Key = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'is not a key of a release')

const Image = z.string().max(512).regex(/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]*$/, 'is not the name of an image')
/** As CDI has it: maker/kind=name. */
const Device = z.string().max(200).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*=[a-zA-Z0-9][a-zA-Z0-9._:-]*$/, 'is not the name of a device such as nvidia.com/gpu=0')
const CardName = GraphicsCardKind.shape.name.pipe(z.string().min(1))

const SettingsFile = z.strictObject({
  /** Nexgile, as people open it. */
  server: Server,
  /** MCH-11: where the program keeps what it knows, and the workspaces, when that is not the usual place: on a second disk. On Linux the service has its folder. */
  folder: z.string().optional(),
  /** For the first pairing. Afterwards its name is what the page says. */
  name: MachineName.optional(),
  labels: z.array(MachineLabel).max(MACHINE_LIMITS.labels).default([]),
  /** The company's proxy; without it that of the environment (`HTTPS_PROXY`). */
  proxy: Proxy.optional(),
  /** What is reached without the proxy, as `NO_PROXY` has it. */
  noProxy: z.string().max(10_000).optional(),
  /** A PEM file with the company's own certificates, for this program and for the workspaces. */
  certificates: Path.optional(),
  /** `microvm`: each workspace in a small virtual machine of its own, by the `runtime` of Docker that does it. */
  isolation: z.enum(['container', 'microvm']).default('container'),
  runtime: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/, 'is not the name of a runtime of Docker').default('io.containerd.kata.v2'),
  /** How much of the machine all workspaces together get, for one that also does something else. Without it all of it. */
  limits: z.strictObject({ processors: z.number().int().min(1).max(65_536).optional(), memoryGiB: z.number().int().min(2).max(1_048_576).optional() }).prefault({}),
  network: z
    .strictObject({
      /** Of what the organisation allows, a workspace here reaches these hosts only. */
      only: z.array(Host).max(1_000).optional(),
      /** The parts of the company's network that a host which the organisation allows may stand in. */
      reach: z.array(Network).max(100).default([]),
      /** MCH-11: what Windows itself still reaches, and with it every program that asks for a shared folder: network drives, a disk in the network, the domain. */
      windows: z.array(Network).max(100).default([]),
      /** The same for macOS, which closes only the folders that other computers share. */
      macos: z.array(Network).max(100).default([]),
    })
    .prefault({}),
  updates: z
    .strictObject({
      automatic: z.boolean().default(true),
      /** By the clock of this machine. */
      from: Clock.default('02:00'),
      to: Clock.default('05:00'),
      /** More keys whose releases count, for a company that signs its own. */
      releaseKeys: z.array(Key).max(10).default([]),
    })
    .prefault({}),
  /** The company's own image for the runners, made from ours. Without it NEXGILE_MACHINE_IMAGE of the environment, and without that the one of the release. */
  image: Image.optional(),
  /** MCH-10: the graphics cards, one for each workspace of that size (./graphics.ts). Without anything here: every one that Docker knows. */
  graphics: z
    .strictObject({
      /** Docker's names for those that workspaces get; none in the list: no workspace gets any. */
      devices: z.array(z.union([Device, z.strictObject({ device: Device, name: CardName.optional(), memoryGiB: z.number().int().min(1).max(16_384).optional() })], { error: 'is not the name of a device such as nvidia.com/gpu=0' })).max(MACHINE_LIMITS.graphicsCards).optional(),
      /** More libraries than those of the driver, from an image: what it has in `folder` lies in each workspace with a card. */
      libraries: z.strictObject({ image: Image, folder: Path.refine((v) => !/[,:\s]/.test(v) && v !== '/', 'is not a folder of an image') }).optional(),
    })
    .prefault({}),
  /** MCH-8: workspaces from the size `large` on may use the virtualisation of the processor (`/dev/kvm`), without which no phone starts in them. */
  phones: z.boolean().default(false),
}).refine((s) => !s.phones || s.isolation === 'container', { path: ['phones'], error: 'is only for "isolation": "container": a small virtual machine does not pass the virtualisation of the processor on' })
type SettingsFile = z.output<typeof SettingsFile>

export interface Settings extends SettingsFile {
  /** Where the program keeps what it knows: its key, its versions, the workspaces' sockets, the snapshots. */
  folder: string
  file: string
  system: MachineSystem
}

/** MCH-11: these speak of containers. */
const ONLY_LINUX = ['isolation', 'runtime', 'graphics', 'phones'] as const

function mustBeFolder(folder: string, system: MachineSystem): string {
  const isPath = system === 'windows' ? /^[a-z]:\\[^\\]/i.test(folder) : isAbsolute(folder) && folder !== '/'
  if (!isPath || folder.length > FOLDER_CHARS || /[,\s]/.test(folder)) throw new Problem(`The folder has to be a path from the root${system === 'windows' ? ' of a disk, such as D:\\Nexgile,' : ''} of at most ${FOLDER_CHARS} letters, without commas and spaces.`)
  return folder
}

/** The problems of a file, one line each, with the place and without the value. */
function linesOf(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const at = issue.path.join('.') || 'the file'
    if (issue.code === 'unrecognized_keys') return issue.keys.map((k) => `"${[...issue.path, k].join('.')}" is not a setting`).join('; ')
    if (issue.code === 'invalid_type') return `"${at}" ${issue.message.includes('received undefined') ? 'is missing' : `has to be ${issue.expected === 'array' ? 'a list' : `a ${issue.expected}`}`}`
    return `"${at}" ${issue.message}`
  })
}

/** `folder`: as the command says; null: that of the file, or the usual one. */
export function readSettings(file: string, folder: string | null, system: MachineSystem = systemHere()): Settings {
  if (folder !== null) mustBeFolder(folder, system)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT') throw new Problem(`There is no ${file} yet. "nexgile-machine pair" makes it.`)
    if (code === 'EACCES' || code === 'EPERM') throw new Problem(`Only an administrator of this machine can read ${file}. ${system === 'windows' ? 'Open the terminal with "Run as administrator".' : 'Start the command with sudo.'}`)
    throw new Problem(`${file} cannot be read (${code}).`)
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Problem(`${file} is not JSON.`)
  }
  const read = SettingsFile.safeParse(value)
  if (!read.success) throw new Problem(`${file}: ${linesOf(read.error).join('; ')}.`)
  const odd = system === 'linux' ? undefined : ONLY_LINUX.find((name) => name in (value as object))
  if (odd) throw new Problem(`${file}: "${odd}" is only for machines with Linux.`)
  if (system !== 'windows' && read.data.network.windows.length > 0) throw new Problem(`${file}: "network.windows" is only for machines with Windows.`)
  if (system !== 'macos' && read.data.network.macos.length > 0) throw new Problem(`${file}: "network.macos" is only for machines with macOS.`)
  if (system === 'linux' && read.data.folder) throw new Problem(`${file}: "folder" is only for machines with Windows and macOS.`)
  // the image that came with the program, where somebody put both in place together (infra/single-customer/compose.yaml)
  const brought = system === 'linux' ? process.env.NEXGILE_MACHINE_IMAGE?.trim() : undefined
  if (brought && !Image.safeParse(brought).success) throw new Problem(`NEXGILE_MACHINE_IMAGE is not the name of an image: ${brought.slice(0, 100)}`)
  return { ...read.data, ...(!read.data.image && brought && { image: brought }), folder: folder ?? (read.data.folder ? mustBeFolder(read.data.folder, system) : PLACES[system].folder), file, system }
}

/** The folder of the program of this machine, for a command that needs nothing else of the settings. */
export function folderOf(file: string, system: MachineSystem = systemHere()): string {
  return system !== 'linux' && existsSync(file) ? readSettings(file, null, system).folder : PLACES[system].folder
}

/** What to trust, PEM: the well-known certificates and the company's. Null: the well-known ones, as every program has them. */
export function certificatesOf({ certificates }: Pick<Settings, 'certificates'>): readonly string[] | null {
  if (!certificates) return null
  let text: string
  try {
    text = readFileSync(certificates, 'utf8')
  } catch (err) {
    throw new Problem(`${certificates} ("certificates" in the settings) cannot be read (${(err as NodeJS.ErrnoException).code}).`)
  }
  const own = text.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g)
  if (!own) throw new Problem(`${certificates} ("certificates" in the settings) holds no certificate in PEM.`)
  return [...rootCertificates, ...own.map((pem) => `${pem}\n`)]
}

/** The company's proxy, and what is reached without it. */
export interface CompanyProxy {
  url: string
  noProxy: string
}

const PROXY_NAMES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']

/** That of the settings, else of the environment. It is taken out of the environment: Bun would send requests to the runners of this machine there, too. */
export function takeProxy(settings: Pick<Settings, 'proxy' | 'noProxy'>, env: NodeJS.ProcessEnv = process.env): CompanyProxy | null {
  const given = env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy
  for (const name of PROXY_NAMES) delete env[name]
  const url = settings.proxy ?? given
  if (!url) return null
  const read = Proxy.safeParse(url.includes('://') ? url : `http://${url}`)
  if (!read.success) throw new Problem('The proxy (HTTPS_PROXY) has to be one that is called with http://, such as http://proxy.example.test:3128.')
  return { url: read.data, noProxy: settings.noProxy ?? env.NO_PROXY ?? env.no_proxy ?? '' }
}

export const proxyFor = (server: string, proxy: CompanyProxy | null): string | null => (proxy && !goesDirect(server, proxy.noProxy) ? proxy.url : null)

/** A copy of the platform on this computer, for development: its Git server and its model are on it, too. */
export const isLocal = ({ server }: Pick<Settings, 'server'>): boolean => isHere(new URL(server).hostname)

/** Whether `now` is in the time that the company set, by the clock of this machine, and when it next begins. */
export function updateWindow({ updates: { from, to } }: Pick<Settings, 'updates'>, now: Date): { isOpen: boolean; next: Date } {
  const at = (clock: string, days: number) => {
    const [h, m] = clock.split(':').map(Number) as [number, number]
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, h, m)
  }
  // it may go over midnight; the same time twice is the whole day
  const length = from < to ? 0 : 1
  const isOpen = [-1, 0].some((day) => at(from, day) <= now && now < at(to, day + length))
  return { isOpen, next: at(from, 0) > now ? at(from, 0) : at(from, 1) }
}

export const doorsIn = (folder: string): string => join(folder, 'doors')
