#!/usr/bin/env bun
/**
 * The build-time values of one environment's web build (OPS-03 step 1): `infra/deploy/web-env/<env>.json` plus
 * `NEXGILE_WEB_PUBLIC_RELEASE` (the git SHA the build is of), for `bun run web:build`. Vite fixes every
 * `NEXGILE_WEB_PUBLIC_*` value into the bundle, which is why each environment has its own build.
 *
 *   bun scripts/deploy/web-env.ts staging --release <git sha> --github-env "$GITHUB_ENV"   (CI: adds them to the job)
 *   bun scripts/deploy/web-env.ts staging --release <git sha>                              (prints KEY=value lines)
 *
 * Rules on the file: an object of strings; keys are `NEXGILE_WEB_PUBLIC_*` (or `NEXGILE_FRAMES_APP_ORIGINS`, the
 * frames build of WEB-13); no key that names a secret (TOKEN, SECRET, PASSWORD, PRIVATE, KEY: a Sentry DSN is
 * public); no `NEXGILE_WEB_PUBLIC_RELEASE` (this script sets it); no line breaks. Two placeholders name OPS-02's
 * domains of the environment (`domain` and `frames_domain` of infra/tofu): `{domain}`, the app's (`app.{domain}`),
 * from `--domain` or `NEXGILE_<ENV>_DOMAIN`, and `{frames_domain}`, the separate site of WEB-13's frames
 * (`frames.{frames_domain}`), from `--frames-domain` or `NEXGILE_<ENV>_FRAMES_DOMAIN`. A pull request build that has
 * none uses `<env>.invalid` and `<env>-frames.invalid`, names that never resolve, and says so.
 *
 * `installation` is the build for installations of one customer: it has names that nobody has, and each installation puts its own in (infra/single-customer/names.ts).
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dir, '..', '..')
export const WEB_ENV_DIR = join(ROOT, 'infra', 'deploy', 'web-env')
export const ENVIRONMENTS = ['staging', 'production'] as const
export type Environment = (typeof ENVIRONMENTS)[number]
/** What the web app is built for: our environments, and once for every installation of one customer (CTL-10, infra/single-customer/names.ts). */
export const WEB_BUILDS = [...ENVIRONMENTS, 'installation'] as const
export const RELEASE_KEY = 'NEXGILE_WEB_PUBLIC_RELEASE'

const KEY = /^(NEXGILE_WEB_PUBLIC_[A-Z0-9_]+|NEXGILE_FRAMES_APP_ORIGINS)$/
const SECRET = /TOKEN|SECRET|PASSWORD|PRIVATE|(^|_)KEY(_|$)/
const HOST = /^[a-z0-9.-]+$/

/** The placeholders a value may hold: the option, the environment variable suffix and the never-resolving fallback. */
export const PLACEHOLDERS = [
  { name: 'domain', option: '--domain', variable: 'DOMAIN', fallback: (env: string) => `${env}.invalid` },
  { name: 'frames_domain', option: '--frames-domain', variable: 'FRAMES_DOMAIN', fallback: (env: string) => `${env}-frames.invalid` },
] as const
export type Placeholder = (typeof PLACEHOLDERS)[number]['name']

/** Reads and checks the file of one environment. */
export function readWebEnv(env: string, dir = WEB_ENV_DIR): Record<string, string> {
  if (!(WEB_BUILDS as readonly string[]).includes(env)) throw new Error(`unknown environment ${JSON.stringify(env)} (one of ${WEB_BUILDS.join(', ')})`)
  const path = join(dir, `${env}.json`)
  if (!existsSync(path)) throw new Error(`${path} not found`)
  let data: unknown
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error(`${path} is not JSON`)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${path} must hold an object`)
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (key === '$comment') continue
    if (!KEY.test(key)) throw new Error(`${path}: ${key} is not a NEXGILE_WEB_PUBLIC_* name (only those reach the bundle)`)
    if (key === RELEASE_KEY) throw new Error(`${path}: ${key} is set by this script from the git SHA, not by the file`)
    if (SECRET.test(key.replace(/^NEXGILE_WEB_PUBLIC_/, ''))) throw new Error(`${path}: ${key} names a secret, and every value here is public in the bundle`)
    if (typeof value !== 'string') throw new Error(`${path}: ${key} must be a string`)
    if (/[\r\n]/.test(value)) throw new Error(`${path}: ${key} has a line break`)
    out[key] = value
  }
  return out
}

export interface ResolveOptions {
  release: string
  domain?: string
  frames_domain?: string
}

/** The values with `{domain}` and `{frames_domain}` filled in and the release added. */
export function resolveWebEnv(values: Record<string, string>, options: ResolveOptions): Record<string, string> {
  if (!/^[0-9a-f]{40}$/.test(options.release)) throw new Error(`--release must be a full git sha (got ${JSON.stringify(options.release)})`)
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    let resolved = value
    for (const p of PLACEHOLDERS) {
      if (!resolved.includes(`{${p.name}}`)) continue
      const host = options[p.name]
      if (!host) throw new Error(`${key} uses {${p.name}}, but no ${p.name.replace('_', ' ')} was given (${p.option} or NEXGILE_<ENV>_${p.variable})`)
      resolved = resolved.replaceAll(`{${p.name}}`, host)
    }
    out[key] = resolved
  }
  out[RELEASE_KEY] = options.release
  return out
}

function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

export function main(argv: string[], env: Record<string, string | undefined> = process.env, dir = WEB_ENV_DIR): number {
  const [name, ...rest] = argv
  const release = argValue(rest, '--release')
  if (!name || !release) {
    console.error('usage: bun scripts/deploy/web-env.ts <staging|production|installation> --release <git sha> [--domain <domain>] [--frames-domain <domain>] [--github-env <file>]')
    return 2
  }
  try {
    const values = readWebEnv(name, dir)
    const hosts: Partial<Record<Placeholder, string>> = {}
    for (const p of PLACEHOLDERS) {
      const variable = `NEXGILE_${name.toUpperCase()}_${p.variable}`
      let host = argValue(rest, p.option) || env[variable] || undefined
      if (!host && Object.values(values).some((v) => v.includes(`{${p.name}}`))) {
        host = p.fallback(name)
        console.log(`note: no ${p.name.replace('_', ' ')} for ${name} (${variable} is not set); this build uses ${host}, which never resolves, and must not be deployed`)
      }
      if (host && !HOST.test(host)) throw new Error(`the ${p.name.replace('_', ' ')} ${JSON.stringify(host)} is not a host name`)
      if (host) hosts[p.name] = host
    }
    if (hosts.domain && hosts.frames_domain && (hosts.frames_domain === hosts.domain || hosts.frames_domain.endsWith(`.${hosts.domain}`))) {
      throw new Error(`the frames domain ${hosts.frames_domain} must be a separate site, not ${hosts.domain} or a name under it (WEB-13)`)
    }
    const resolved = resolveWebEnv(values, { release, ...hosts })
    const lines = Object.entries(resolved).map(([k, v]) => `${k}=${v}`)
    const githubEnv = argValue(rest, '--github-env')
    if (githubEnv) appendFileSync(githubEnv, `${lines.join('\n')}\n`)
    // Every value is public (it is in the bundle), so printing them is the record of what the build used.
    for (const line of lines) console.log(line)
    return 0
  } catch (err) {
    console.error(`error: ${(err as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
