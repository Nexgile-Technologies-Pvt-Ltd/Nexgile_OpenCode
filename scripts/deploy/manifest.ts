#!/usr/bin/env bun
/**
 * The release manifest (OPS-03 step 1): what one build of `main` deploys, so staging, the promotion to production and
 * a rollback all name the same bytes. cloud-deploy.yml writes it as `deploy/manifests/<sha>.json`, keeps it as a
 * workflow artefact and in the `ops` bucket, and records it with the GitHub deployment.
 *
 *   bun scripts/deploy/manifest.ts build --sha <git sha> --image platform-api=<ref@sha256:…> --image cloud-runner=<ref@sha256:…>
 *       --image backup=<ref@sha256:…>
 *       --web-staging <dist> --web-staging-env <file> --web-production <dist> --web-production-env <file>
 *       [--frames-staging <dist-frames> --frames-production <dist-frames>]
 *       [--migrations-dir <dir>] [--sbom platform-api=<file> …] --out <file>
 *   bun scripts/deploy/manifest.ts check <file>
 *
 * Images are always named by digest (`<registry>/<repository>@sha256:<64 hex>`), never by tag. Each web build is
 * recorded with its prefix in the `web-static` bucket (`web/<sha>/<env>/`), the SHA-256 of its `index.html` and the
 * `NEXGILE_WEB_PUBLIC_*` values it was built with (the KEY=value lines web-env.ts printed for it, --web-<env>-env); the frames
 * build likewise under `frames/<sha>/<env>/` with its `frame.html`. `migrations` lists the migration files the build
 * holds, by name without `.sql`, in order.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ENVIRONMENTS, type Environment } from './web-env.ts'

export const ROOT = resolve(import.meta.dir, '..', '..')
export const MIGRATIONS_DIR = join(ROOT, 'packages', 'db', 'migrations')
/**
 * The images every manifest names (infra/images.json); later issues add theirs there and here. `backup` (OPS-06) is
 * the dump job's and the drill check's: the deploy verifies and promotes it with the others, and each environment's
 * `backups.image` (OpenTofu) is set to its digest, as docs/cloud/backups.md says.
 */
export const IMAGES = ['platform-api', 'cloud-runner', 'backup'] as const
export type ImageName = (typeof IMAGES)[number]

export const SHA = /^[0-9a-f]{40}$/
export const DIGEST_REF = /^[a-z0-9][a-z0-9./:_-]*@sha256:[0-9a-f]{64}$/
const MIGRATION_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/

export interface WebBuild {
  /** Key prefix in the web-static (or web-frames) bucket, ending in `/`. */
  prefix: string
  /** SHA-256 of the build's entry document (`index.html`, or `frame.html` for the frames). */
  indexSha256: string
  /** The `NEXGILE_WEB_PUBLIC_*` values fixed into this build. */
  publicEnv: Record<string, string>
}

export interface ReleaseManifest {
  sha: string
  createdAt: string
  images: Record<ImageName, string>
  web: Record<Environment, WebBuild>
  frames?: Record<Environment, WebBuild>
  migrations: string[]
  sbom: Record<ImageName, string>
}

export class ManifestError extends Error {
  override readonly name = 'ManifestError'
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/** The migration names a build holds (`0001_init`, …), in order; a file outside the naming rule is refused. */
export function migrationNames(dir = MIGRATIONS_DIR): string[] {
  const names = readdirSync(dir).filter(name => name.endsWith('.sql')).sort()
  for (const name of names) if (!MIGRATION_FILE.test(name)) throw new ManifestError(`${join(dir, name)} is not NNNN_name.sql`)
  return names.map(name => name.slice(0, -'.sql'.length))
}

/**
 * The `NEXGILE_WEB_PUBLIC_*` values a web build was made with: the KEY=value lines web-env.ts printed for it (the
 * workflow keeps them in a file). Only the public prefix is kept; every value is in the bundle anyway.
 */
export function readPublicEnv(file: string): Record<string, string> {
  if (!existsSync(file)) throw new ManifestError(`${file} not found`)
  const out: Record<string, string> = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const at = line.indexOf('=')
    if (at < 1) continue
    const key = line.slice(0, at)
    if (key.startsWith('NEXGILE_WEB_PUBLIC_')) out[key] = line.slice(at + 1)
  }
  return out
}

export function webBuild(dist: string, prefix: string, entry: 'index.html' | 'frame.html', publicEnv: Record<string, string>): WebBuild {
  const index = join(dist, entry)
  if (!existsSync(index)) throw new ManifestError(`${index} not found: build the web app first`)
  return { prefix, indexSha256: sha256File(index), publicEnv }
}

export interface BuildInput {
  sha: string
  createdAt?: Date
  images: Partial<Record<string, string>>
  web: Record<Environment, { dist: string; publicEnv: Record<string, string> }>
  frames?: Record<Environment, { dist: string }>
  migrationsDir?: string
  sbom?: Partial<Record<string, string>>
}

export function buildManifest(input: BuildInput): ReleaseManifest {
  const web = {} as Record<Environment, WebBuild>
  for (const env of ENVIRONMENTS) {
    const build = input.web[env]
    web[env] = webBuild(build.dist, `web/${input.sha}/${env}/`, 'index.html', build.publicEnv)
  }
  let frames: Record<Environment, WebBuild> | undefined
  if (input.frames) {
    frames = {} as Record<Environment, WebBuild>
    for (const env of ENVIRONMENTS) frames[env] = webBuild(input.frames[env].dist, `frames/${input.sha}/${env}/`, 'frame.html', {})
  }
  const manifest: ReleaseManifest = {
    sha: input.sha,
    createdAt: (input.createdAt ?? new Date()).toISOString(),
    images: Object.fromEntries(IMAGES.map(name => [name, input.images[name] ?? ''])) as Record<ImageName, string>,
    web,
    ...(frames ? { frames } : {}),
    migrations: migrationNames(input.migrationsDir),
    sbom: Object.fromEntries(IMAGES.map(name => [name, input.sbom?.[name] ?? `sbom-${name}.cdx.json`])) as Record<ImageName, string>,
  }
  const problems = manifestProblems(manifest)
  if (problems.length) throw new ManifestError(problems.join('\n'))
  return manifest
}

/** Every rule the manifest breaks; empty when it is fine. */
export function manifestProblems(value: unknown): string[] {
  const problems: string[] = []
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['the manifest must be an object']
  const m = value as Partial<ReleaseManifest>
  if (typeof m.sha !== 'string' || !SHA.test(m.sha)) problems.push('sha must be a full 40-character git SHA')
  if (typeof m.createdAt !== 'string' || Number.isNaN(Date.parse(m.createdAt))) problems.push('createdAt must be an ISO time')
  for (const name of IMAGES) {
    const ref = (m.images as Record<string, unknown> | undefined)?.[name]
    if (typeof ref !== 'string' || !DIGEST_REF.test(ref)) problems.push(`images.${name} must be pinned by digest: <registry>/<repository>@sha256:<64 hex> (got ${JSON.stringify(ref ?? null)})`)
  }
  const extra = Object.keys(m.images ?? {}).filter(name => !(IMAGES as readonly string[]).includes(name))
  if (extra.length) problems.push(`images names unknown images: ${extra.join(', ')} (add them to infra/images.json and IMAGES)`)
  for (const [kind, entry] of [['web', 'index.html'], ['frames', 'frame.html']] as const) {
    const builds = m[kind] as Record<string, Partial<WebBuild>> | undefined
    if (!builds) {
      if (kind === 'web') problems.push('web must list the staging and production builds')
      continue
    }
    for (const env of ENVIRONMENTS) {
      const build = builds[env]
      const where = `${kind}.${env}`
      if (!build) {
        problems.push(`${where} is missing`)
        continue
      }
      const prefix = `${kind}/${m.sha}/${env}/`
      if (build.prefix !== prefix) problems.push(`${where}.prefix must be ${prefix}`)
      if (typeof build.indexSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(build.indexSha256)) problems.push(`${where}.indexSha256 must be the SHA-256 of its ${entry}`)
      if (!build.publicEnv || typeof build.publicEnv !== 'object') problems.push(`${where}.publicEnv must be an object`)
      else if (kind === 'web' && build.publicEnv.NEXGILE_WEB_PUBLIC_RELEASE !== m.sha) {
        // The build reports its release with crash and CSP events (WEB-01 step 8): it must be this commit
        problems.push(`${where}.publicEnv.NEXGILE_WEB_PUBLIC_RELEASE must be the manifest's sha (got ${JSON.stringify(build.publicEnv.NEXGILE_WEB_PUBLIC_RELEASE ?? null)})`)
      }
    }
  }
  if (!Array.isArray(m.migrations) || m.migrations.some(name => typeof name !== 'string' || !/^\d{4}_[a-z0-9_]+$/.test(name))) {
    problems.push('migrations must list NNNN_name entries')
  } else if ([...m.migrations].sort().join() !== m.migrations.join()) {
    problems.push('migrations must be in order')
  }
  for (const name of IMAGES) {
    const sbom = (m.sbom as Record<string, unknown> | undefined)?.[name]
    if (typeof sbom !== 'string' || sbom.trim() === '') problems.push(`sbom.${name} must name the image's SBOM file`)
  }
  return problems
}

export function readManifest(file: string): ReleaseManifest {
  if (!existsSync(file)) throw new ManifestError(`${file} not found`)
  let data: unknown
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new ManifestError(`${file} is not JSON`)
  }
  const problems = manifestProblems(data)
  if (problems.length) throw new ManifestError(`${file}:\n  ${problems.join('\n  ')}`)
  return data as ReleaseManifest
}

/** The image digest of a ref: `sha256:<64 hex>`. */
export function digestOf(ref: string): string {
  const at = ref.lastIndexOf('@')
  return ref.slice(at + 1)
}

/** What must match between a manifest staging ran and the one being promoted: the images' digests and the builds. */
export function sameRelease(a: ReleaseManifest, b: ReleaseManifest): string[] {
  const differences: string[] = []
  if (a.sha !== b.sha) differences.push(`sha ${a.sha} != ${b.sha}`)
  for (const name of IMAGES) if (digestOf(a.images[name]) !== digestOf(b.images[name])) differences.push(`images.${name}: ${digestOf(a.images[name])} != ${digestOf(b.images[name])}`)
  for (const env of ENVIRONMENTS) {
    if (a.web[env].indexSha256 !== b.web[env].indexSha256) differences.push(`web.${env}.indexSha256 differs`)
    if (a.frames && b.frames && a.frames[env].indexSha256 !== b.frames[env].indexSha256) differences.push(`frames.${env}.indexSha256 differs`)
  }
  if (a.migrations.join() !== b.migrations.join()) differences.push('migrations differ')
  return differences
}

function parsePairs(values: string[], flag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const value of values) {
    const at = value.indexOf('=')
    if (at < 1) throw new ManifestError(`${flag} takes <name>=<value> (got ${value})`)
    out[value.slice(0, at)] = value.slice(at + 1)
  }
  return out
}

export function main(argv: string[], out: (line: string) => void = console.log, now = () => new Date()): number {
  const [command, ...rest] = argv
  try {
    if (command === 'check') {
      const file = rest[0]
      if (!file || rest.length !== 1) throw new ManifestError('usage: manifest.ts check <file>')
      const manifest = readManifest(file)
      out(`${file}: release ${manifest.sha}, ${IMAGES.map(name => `${name} ${digestOf(manifest.images[name]).slice(0, 19)}…`).join(', ')}, ${manifest.migrations.length} migrations`)
      return 0
    }
    if (command !== 'build') throw new ManifestError(`usage: manifest.ts build … | check <file> (got ${command ?? 'nothing'})`)
    const flags: Record<string, string[]> = {}
    for (let i = 0; i < rest.length; i += 2) {
      const flag = rest[i]!
      const value = rest[i + 1]
      if (!flag.startsWith('--') || value === undefined) throw new ManifestError(`${flag} needs a value`)
      ;(flags[flag.slice(2)] ??= []).push(value)
    }
    const one = (name: string, required = true): string | undefined => {
      const values = flags[name]
      if (!values?.length) {
        if (required) throw new ManifestError(`--${name} is required`)
        return undefined
      }
      if (values.length > 1) throw new ManifestError(`--${name} given twice`)
      return values[0]
    }
    const sha = one('sha')!
    const framesStaging = one('frames-staging', false)
    const framesProduction = one('frames-production', false)
    if (!!framesStaging !== !!framesProduction) throw new ManifestError('--frames-staging and --frames-production go together')
    const manifest = buildManifest({
      sha,
      createdAt: now(),
      images: parsePairs(flags.image ?? [], '--image'),
      web: {
        staging: { dist: one('web-staging')!, publicEnv: readPublicEnv(one('web-staging-env')!) },
        production: { dist: one('web-production')!, publicEnv: readPublicEnv(one('web-production-env')!) },
      },
      ...(framesStaging ? { frames: { staging: { dist: framesStaging }, production: { dist: framesProduction! } } } : {}),
      migrationsDir: one('migrations-dir', false),
      sbom: parsePairs(flags.sbom ?? [], '--sbom'),
    })
    const file = one('out')!
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
    out(`${file}: release ${manifest.sha} with ${manifest.migrations.length} migrations`)
    return 0
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 2
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
