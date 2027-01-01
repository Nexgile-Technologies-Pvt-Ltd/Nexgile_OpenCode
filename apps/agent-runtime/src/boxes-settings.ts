/**
 * The settings of the service that makes sealed boxes (SBX-1): a file of its own, `/etc/nexgile-agents/boxes.yaml`. It is another program than
 * the Runtime, so that nothing which reaches a Docker Engine or a cluster stands beside the cases and the secrets of the areas.
 * docs/agents/sealed-box.md explains each field.
 */
import { dirname, resolve } from 'node:path'
import { BENCH_IMAGES, type BenchImage, type BoxLimits, SITE } from '@nexgile/agent-runtime/box'
import { networkSettings, type NetworkSettings } from '@nexgile/agent-runtime/http'
import { z } from 'zod'
import { listenAt, readGroups, secretsFrom, serviceKey, SettingsError, type SettingsSource, settingsText } from './settings.ts'

export const BOXES_SETTINGS = '/etc/nexgile-agents/boxes.yaml'
export const BOXES_PORT = 4160
const MB = 1024 * 1024

export type BoxMakerSettings =
  /** `gvisor`: the name of its runtime in Docker. Null: containers without rights, for code of the company's own people. */
  | { kind: 'docker'; address: string; gvisor: string | null }
  | { kind: 'kubernetes'; namespace: string | null; runtimeClass: string; nodeSelector: Record<string, string>; tolerations: Array<Record<string, unknown>>; pullSecrets: string[]; requests: { memory: number; processors: number } | null }

/** Of the boxes with a browser (CNX-10): they are made as the others are, from an image of their own. */
export interface BrowserSettings {
  image: string
  most: number
  /** Beside `most`: so many websites are read in a browser at the same time, for knowledge bases (KNW-3). 0: none. */
  readers: number
  warm: number
  processors: number
  limits: BoxLimits
}

/** Computers that agents work on (SBX-4): boxes with the same browser that stay open for the time of a step. */
export type ComputersSettings = Omit<BrowserSettings, 'image' | 'warm' | 'readers'>

/** Workbenches (TOL-4): boxes with a shell that stay open for the time of a step. Each kind of tools has an image of its own. */
export interface WorkbenchesSettings {
  images: Partial<Record<BenchImage, string>>
  most: number
  processors: number
  limits: BoxLimits
}

export interface BoxesSettings {
  listen: { host: string; port: number }
  /** The Runtime sends it with each request. */
  key: string
  /** The one before, which counts as well while the programs of the Runtime get the new one. Null: there is none. */
  oldKey: string | null
  image: string
  maker: BoxMakerSettings
  /** Of two services on one machine, each has its own, and takes away its own boxes only. */
  name: string
  most: number
  warm: number
  waitMs: number
  processors: number
  limits: BoxLimits
  /** Hosts in the company's own network that a box may reach when a call names them. */
  sitesInside: string[]
  /** Null: no agent opens a page in a browser here. */
  browser: BrowserSettings | null
  /** Null: no agent works on a computer of its own here. */
  computers: ComputersSettings | null
  /** Null: no agent works with a shell here. */
  workbenches: WorkbenchesSettings | null
  /** The company's proxy and its certificate authorities, for the lines to the sites that a call names. */
  network: NetworkSettings
  /** Where relative paths begin. */
  folder: string
  /** What no box may reach, and what the trial at each start tries beside the internet. */
  unreachable: Array<{ what: string; host: string; port: number }>
  /** It stops when its standard input ends. For whoever starts it from another program, so that none is left over when that one is killed. */
  endsWithInput: boolean
}

/** An image that somebody else can put under the same name is another image tomorrow. One that was built here has no digest. */
const IMAGE = /^[a-z0-9][a-z0-9._:/-]*(?:@sha256:[0-9a-f]{64}|:[A-Za-z0-9_][A-Za-z0-9._-]*)$/
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/
const HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|[0-9a-fA-F:]+)$/

export function schemas(source: SettingsSource) {
  const secret = secretsFrom(source)
  const count = (least: number, most: number, usual: number) => z.int().min(least).max(most).default(usual)
  const words = z.string().min(1).max(253)
  const image = z.string().max(500).regex(IMAGE, 'is not the name of an image, such as registry.example.com/nexgile/agent-box@sha256:…')
  const processors = (usual: number) => z.number().min(0.1).max(64).default(usual)
  const limits = (usual: Record<'seconds' | 'memoryMb' | 'processes' | 'diskMb' | 'outputKb' | 'files', number>, longest = 3600) =>
    z
      .strictObject({ seconds: count(1, longest, usual.seconds), memoryMb: count(64, 65_536, usual.memoryMb), processes: count(1, 4096, usual.processes), diskMb: count(1, 10_240, usual.diskMb), outputKb: count(1, 65_536, usual.outputKb), files: count(1, 10_000, usual.files) })
      .prefault({})
      .transform((v): BoxLimits => ({ seconds: v.seconds, memory: v.memoryMb * MB, processes: v.processes, disk: v.diskMb * MB, output: v.outputKb * 1024, files: v.files }))
  return {
    listen: listenAt(BOXES_PORT),
    key: serviceKey(secret),
    oldKey: serviceKey(secret).optional().transform((v) => v ?? null),
    image,
    docker: z
      .strictObject({
        address: z.string().regex(/^(?:unix:\/\/\/\S+|http:\/\/[A-Za-z0-9.-]+:\d{1,5})$/, 'is not where a Docker Engine is, such as unix:///var/run/docker.sock').default('unix:///var/run/docker.sock'),
        gvisor: z.union([z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/), z.literal(false)], { error: 'is the name of the runtime in Docker, such as runsc, or false' }).default('runsc'),
      })
      .transform((v): BoxMakerSettings => ({ kind: 'docker', address: v.address, gvisor: v.gvisor === false ? null : v.gvisor }))
      .optional(),
    kubernetes: z
      .strictObject({
        namespace: words.regex(NAME, 'is not the name of a name space').optional(),
        runtimeClass: words.default('gvisor'),
        nodeSelector: z.record(z.string(), z.string()).default({}),
        tolerations: z.array(z.record(z.string(), z.unknown())).max(50).default([]),
        pullSecrets: z.array(words).max(20).default([]),
        requests: z.strictObject({ memoryMb: z.int().min(1).max(1_000_000), processors: z.number().positive().max(256) }).optional(),
      })
      .transform((v): BoxMakerSettings => ({ kind: 'kubernetes', namespace: v.namespace ?? null, runtimeClass: v.runtimeClass, nodeSelector: v.nodeSelector, tolerations: v.tolerations, pullSecrets: v.pullSecrets, requests: v.requests ? { memory: v.requests.memoryMb * MB, processors: v.requests.processors } : null }))
      .optional(),
    name: z.string().regex(NAME, 'is not a name: small letters, digits and "-", at most 63').default(source.env.NEXGILE_AGENTS_POD_NAME || 'agents'),
    most: count(1, 1000, 10),
    warm: count(0, 100, 2),
    waitSeconds: count(0, 600, 60),
    processors: processors(1),
    limits: limits({ seconds: 60, memoryMb: 512, processes: 64, diskMb: 100, outputKb: 1024, files: 100 }),
    // a page may need as much as a few programs, and has a program for each of its parts
    browser: z
      .strictObject({ image, most: count(1, 1000, 4), readers: count(0, 100, 2), warm: count(0, 100, 1), processors: processors(2), limits: limits({ seconds: 80, memoryMb: 1536, processes: 400, diskMb: 300, outputKb: 256, files: 50 }) })
      .nullish()
      .transform((v): BrowserSettings | null => v ?? null),
    // it is open while its agent thinks and while a person looks. After its time another one goes on from where it was
    computers: z
      .strictObject({ most: count(1, 1000, 4), processors: processors(2), limits: limits({ seconds: 5400, memoryMb: 1536, processes: 400, diskMb: 300, outputKb: 256, files: 50 }, 86_400) })
      .nullish()
      .transform((v): ComputersSettings | null => v ?? null),
    // everything that the commands of a step need and write lies in the memory of its box. A step may ask for less
    workbenches: z
      .strictObject({
        images: z.partialRecord(z.enum(BENCH_IMAGES), image).refine((one) => Object.keys(one).length > 0, `needs at least one of ${BENCH_IMAGES.join(', ')}`),
        most: count(1, 1000, 4), processors: processors(2), limits: limits({ seconds: 86_400, memoryMb: 4096, processes: 1024, diskMb: 4096, outputKb: 256, files: 50 }, 604_800),
      })
      .nullish()
      .transform((v): WorkbenchesSettings | null => v ?? null),
    network: networkSettings.omit({ insideHosts: true }).nullish().transform((v): NetworkSettings => ({ ...networkSettings.parse({}), ...v })),
    sitesInside: z.array(z.string().max(300).regex(SITE, 'is not a site, such as prices.example.com or *.example.com')).max(100).default([]),
    endsWithInput: z.boolean().default(false),
    unreachable: z.array(z.strictObject({ name: z.string().trim().min(1).max(100), host: z.string().max(253).regex(HOST, 'is not a host'), port: z.int().min(1).max(65_535) }).transform(({ name, ...v }) => ({ what: name, ...v }))).max(20).default([]),
  }
}

/** Throws a `SettingsError` with everything that is wrong. */
export function parseBoxesSettings(text: string, source: SettingsSource): BoxesSettings {
  const { given, found, problems, problem } = readGroups(text, schemas(source))
  if (('docker' in given) === ('kubernetes' in given)) problem(['docker' in given ? 'docker' : 'the file'], 'needs "docker" or "kubernetes", and not both: what makes the boxes')
  if (found.computers && !found.browser) problem(['computers'], 'needs "browser", because a computer is made from its image')
  if (problems.length > 0) throw new SettingsError(problems)
  const { docker, kubernetes, waitSeconds, ...rest } = found as Omit<BoxesSettings, 'maker' | 'waitMs' | 'folder'> & { docker?: BoxMakerSettings; kubernetes?: BoxMakerSettings; waitSeconds: number }
  return { ...rest, folder: source.folder, maker: (docker ?? kubernetes)!, waitMs: waitSeconds * 1000 }
}

export function readBoxesSettings(path: string, env: Record<string, string | undefined>): BoxesSettings {
  return parseBoxesSettings(settingsText(path), { file: resolve(path), folder: dirname(resolve(path)), env })
}
