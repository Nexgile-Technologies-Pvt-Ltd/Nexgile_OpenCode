/**
 * RUN-02 step 6: the rules infra/Dockerfile.runner must keep.
 *
 * - The `deps` stage copies every workspace manifest (packages/*, apps/*) and no manifest that does not exist:
 *   `bun install --frozen-lockfile` checks the whole workspace against bun.lock, and a missing manifest is
 *   what broke the old server image when packages came and went.
 * - No `chmod 777` (or `o+w`/`a+w`), no ENV or ARG whose name says TOKEN, KEY, SECRET or PASSWORD, a final USER
 *   with a non-zero numeric uid, and every FROM names its image by digest (a stage name, or `${ARG}` whose
 *   default is pinned).
 * - The folders the build stage empties are no workspace package the runner loads (its workspace dependencies,
 *   followed from apps/cloud-runner/package.json), so a future import cannot reach a deleted package.
 *
 * The rules are functions over the Dockerfile's text (the first two in infra/dockerfile-rules.ts, shared with
 * OPS-03's image rules), so the negative cases (a new package without a COPY line, a FROM without a digest, ...)
 * are tested here as well as checked once by hand.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { manifestProblems, packedFileProblems, parseDockerfile, safetyProblems, workspaceManifests, type Instruction } from '../dockerfile-rules.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const DOCKERFILE = join(ROOT, 'infra', 'Dockerfile.runner')

/** Folders the `build` stage empties (`find <folders> -mindepth 1 -maxdepth 1 ! -name package.json -exec rm`). */
export function emptiedFolders(instructions: Instruction[]): string[] {
  const out: string[] = []
  for (const ins of instructions.filter(i => i.stage === 'build' && i.keyword === 'RUN')) {
    for (const m of ins.args.matchAll(/\bfind\s+((?:(?:apps|packages)\/[\w.-]+\s+)+)-mindepth 1 -maxdepth 1 ! -name package\.json -exec rm/g)) {
      out.push(...m[1]!.trim().split(/\s+/))
    }
  }
  return out
}

/** The workspace folders the runner loads: apps/cloud-runner and its `workspace:` dependencies, transitively. */
export function runnerWorkspaceFolders(root: string): string[] {
  const byName = new Map<string, string>()
  for (const manifest of workspaceManifests(root)) {
    const pkg = JSON.parse(readFileSync(join(root, manifest), 'utf8')) as { name?: string }
    if (pkg.name) byName.set(pkg.name, manifest.replace(/\/package\.json$/, ''))
  }
  const seen = new Set<string>()
  const visit = (folder: string) => {
    if (seen.has(folder)) return
    seen.add(folder)
    const pkg = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
    for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
      const dep = byName.get(name)
      if (dep && spec.startsWith('workspace:')) visit(dep)
    }
  }
  visit('apps/cloud-runner')
  // The Pi agent server runs as the runner's subprocess (its built bundle).
  visit('packages/pi-agent-server')
  return [...seen].sort()
}

const text = readFileSync(DOCKERFILE, 'utf8')
const instructions = parseDockerfile(text)

describe('infra/Dockerfile.runner', () => {
  it('copies every workspace manifest in the deps stage, and only those', () => {
    expect(manifestProblems(instructions, workspaceManifests(ROOT))).toEqual([])
  })

  it('has no chmod 777, no secret-named ENV or ARG, a non-root USER and digests on every FROM', () => {
    expect(safetyProblems(instructions)).toEqual([])
  })

  it('never empties a folder the runner loads', () => {
    const emptied = emptiedFolders(instructions)
    expect(emptied.length).toBeGreaterThan(0)
    const loaded = runnerWorkspaceFolders(ROOT)
    expect(loaded).toContain('packages/server-core')
    expect(emptied.filter(folder => loaded.includes(folder))).toEqual([])
  })

  it('runs from apps/cloud-runner with tini and the bundled assets in dist', () => {
    const runtime = instructions.filter(i => i.stage === 'runtime')
    expect(runtime.filter(i => i.keyword === 'WORKDIR').pop()?.args).toBe('/app/apps/cloud-runner')
    expect(runtime.find(i => i.keyword === 'ENTRYPOINT')?.args).toBe('["/usr/bin/tini", "--", "bun", "run", "/app/apps/cloud-runner/src/index.ts"]')
    expect(runtime.find(i => i.keyword === 'CMD')?.args).toBe('[]')
    const env = runtime.filter(i => i.keyword === 'ENV').map(i => i.args).join(' ')
    for (const pair of ['NEXGILE_RUNNER_MODE=platform', 'NEXGILE_BUNDLED_ASSETS_ROOT=/app/apps/electron/dist', 'HOME=/data/home', 'NEXGILE_CONFIG_DIR=/data/config', 'NEXGILE_WORKSPACE_ROOT=/data/workspace', 'UV_CACHE_DIR=/data/home/.cache/uv']) {
      expect(env).toContain(pair)
    }
  })

  it('labels the image with the five OCI keys', () => {
    const labels = instructions.filter(i => i.keyword === 'LABEL').map(i => i.args).join(' ')
    for (const key of ['source', 'revision', 'version', 'licenses', 'title']) expect(labels).toContain(`org.opencontainers.image.${key}=`)
    expect(labels).toContain('org.opencontainers.image.revision="${GIT_SHA}"')
  })
})

describe('every image', () => {
  it.each(readdirSync(join(ROOT, 'infra')).filter(name => name.startsWith('Dockerfile.')))('infra/%s copies each packed file that its installs unpack', name => {
    expect(packedFileProblems(parseDockerfile(readFileSync(join(ROOT, 'infra', name), 'utf8')), ROOT)).toEqual([])
  })
})

describe('the rules themselves (the negative cases of the acceptance criteria)', () => {
  const manifests = workspaceManifests(ROOT)

  it('fails when a new packages/foo/package.json has no COPY line', () => {
    expect(manifestProblems(instructions, [...manifests, 'packages/foo/package.json'])).toEqual(['packages/foo/package.json exists but the deps stage does not copy it'])
  })

  it('fails when a copied manifest no longer exists, or is copied to another folder', () => {
    const extra = text.replace('COPY packages/ui/package.json packages/ui/', 'COPY packages/ui/package.json packages/ui/\nCOPY packages/gone/package.json packages/gone/\nCOPY packages/core/package.json packages/cor/')
    const problems = manifestProblems(parseDockerfile(extra), manifests)
    expect(problems.some(p => p.includes('packages/gone/package.json is copied but does not exist'))).toBe(true)
    expect(problems.some(p => p.includes('packages/core/package.json is copied twice'))).toBe(true)
    expect(problems.some(p => p.includes('is copied to packages/cor/'))).toBe(true)
  })

  it('fails when an install unpacks a file that the image has not copied', () => {
    const without = text.replace(/^COPY packages\/server-core\/vendor\/.*\n/m, '')
    expect(without).not.toBe(text)
    const problems = packedFileProblems(parseDockerfile(without), ROOT)
    expect(problems.length).toBeGreaterThan(0)
    for (const problem of problems) expect(problem).toMatch(/: bun install needs packages\/server-core\/vendor\/xlsx-[\d.]+\.tgz, which no COPY brings$/)
    const install = (words: string) => packedFileProblems(parseDockerfile(`FROM x AS deps\nRUN set -eu; bun install --frozen-lockfile ${words}; true\n`), ROOT)
    expect(install("--production --filter '@nexgile/platform-api'")).toHaveLength(1)
    expect(install("--production --filter '@nexgile/relay'")).toEqual([])
  })

  it('fails when a FROM line has no digest, directly or through its ARG', () => {
    const viaArg = text.replace(/(ARG BUN_IMAGE=oven\/bun:[0-9.]+-slim)@sha256:[0-9a-f]{64}/, '$1')
    expect(viaArg).not.toBe(text)
    // The stages `deps`, `containers`, `databases` and `runtime`
    expect(safetyProblems(parseDockerfile(viaArg)).filter(p => p.includes('not pinned by digest')).length).toBe(4)
    const direct = 'FROM debian:13 AS base\nUSER 10001:10001\n'
    expect(safetyProblems(parseDockerfile(direct))).toEqual(['line 1: FROM debian:13 is not pinned by digest (@sha256:<64 hex>)'])
    const pinned = `FROM debian:13@sha256:${'a'.repeat(64)} AS base\nFROM base AS next\nUSER 10001:10001\n`
    expect(safetyProblems(parseDockerfile(pinned))).toEqual([])
  })

  it('fails on chmod 777, o+w, secret-named ENV and ARG, and a root or missing USER', () => {
    const base = `FROM x@sha256:${'b'.repeat(64)}\n`
    expect(safetyProblems(parseDockerfile(`${base}RUN chmod -R 777 /home/x\nUSER 10001\n`))[0]).toContain('chmod 777')
    expect(safetyProblems(parseDockerfile(`${base}RUN chmod -R a+rwX /opt\nUSER 10001\n`))[0]).toContain('writable by everyone')
    expect(safetyProblems(parseDockerfile(`${base}RUN chmod -R go-w,a+rX /opt\nUSER 10001\n`))).toEqual([])
    expect(safetyProblems(parseDockerfile(`${base}ENV A=1 \\\n    GITHUB_TOKEN=x\nUSER 10001\n`))).toEqual(['line 2: ENV GITHUB_TOKEN looks like a secret (secrets reach the container at run time, never the image)'])
    expect(safetyProblems(parseDockerfile(`${base}ARG api_key\nUSER 10001\n`))).toEqual(['line 2: ARG api_key looks like a secret (secrets reach the container at run time, never the image)'])
    expect(safetyProblems(parseDockerfile(`${base}USER 0:0\n`))).toEqual(['line 2: USER 0:0 is root'])
    expect(safetyProblems(parseDockerfile(`${base}USER nexgile\n`))[0]).toContain('not a numeric uid')
    expect(safetyProblems(parseDockerfile(`${base}RUN true\n`))).toEqual(['the final stage has no USER line (the image would run as root)'])
  })

  it('fails when the build stage empties a package the runner loads', () => {
    const bad = text.replace('packages/app-ui packages/db', 'packages/app-ui packages/db packages/ui')
    expect(bad).not.toBe(text)
    const emptied = emptiedFolders(parseDockerfile(bad))
    expect(emptied.filter(folder => runnerWorkspaceFolders(ROOT).includes(folder))).toEqual(['packages/ui'])
  })
})
