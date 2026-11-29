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
 * The rules are functions over the Dockerfile's text, so the negative cases (a new package without a COPY
 * line, a FROM without a digest, ...) are tested here as well as checked once by hand.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const DOCKERFILE = join(ROOT, 'infra', 'Dockerfile.runner')

export interface Instruction {
  /** Upper-case keyword (FROM, COPY, ...). */
  keyword: string
  /** The rest of the instruction, continuation lines joined with a space. */
  args: string
  /** 1-based line of the keyword. */
  line: number
  /** Stage name (`AS <name>`) or index of the stage the instruction is in; '' before the first FROM. */
  stage: string
}

/** Splits a Dockerfile into instructions (comments and blank lines dropped, `\` continuations joined). */
export function parseDockerfile(text: string): Instruction[] {
  const out: Instruction[] = []
  const lines = text.split(/\r?\n/)
  let stage = ''
  let stageIndex = -1
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!
    if (/^\s*(#|$)/.test(raw)) continue
    const start = i
    let body = raw
    while (/\\\s*$/.test(body) && i + 1 < lines.length) {
      body = body.replace(/\\\s*$/, ' ')
      i++
      const next = lines[i]!
      if (/^\s*#/.test(next)) continue
      body += next
    }
    const match = /^\s*([A-Za-z]+)\s+([\s\S]*)$/.exec(body)
    if (!match) continue
    const keyword = match[1]!.toUpperCase()
    const args = match[2]!.replace(/\s+/g, ' ').trim()
    if (keyword === 'FROM') {
      stageIndex++
      const as = /\s+AS\s+(\S+)\s*$/i.exec(args)
      stage = as ? as[1]!.toLowerCase() : String(stageIndex)
    }
    out.push({ keyword, args, line: start + 1, stage })
  }
  return out
}

/** `packages/*\/package.json` and `apps/*\/package.json` on disk, repository-relative. */
export function workspaceManifests(root: string): string[] {
  const found: string[] = []
  for (const group of ['apps', 'packages']) {
    const dir = join(root, group)
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(dir, entry.name, 'package.json'))) found.push(`${group}/${entry.name}/package.json`)
    }
  }
  return found.sort()
}

/** Problems with the `deps` stage's manifest COPY lines against the manifests on disk. */
export function manifestProblems(instructions: Instruction[], manifests: string[]): string[] {
  const problems: string[] = []
  const deps = instructions.filter(i => i.stage === 'deps')
  if (!deps.some(i => i.keyword === 'FROM')) return ['no stage named deps']
  const copied = new Map<string, number>()
  let root = false
  for (const copy of deps.filter(i => i.keyword === 'COPY')) {
    const parts = copy.args.split(' ').filter(p => !p.startsWith('--'))
    const dest = parts.pop() ?? ''
    for (const source of parts) {
      if (source === 'package.json') root = true
      const m = /^(apps|packages)\/([^/]+)\/package\.json$/.exec(source)
      if (!m) continue
      if (copied.has(source)) problems.push(`line ${copy.line}: ${source} is copied twice`)
      copied.set(source, copy.line)
      if (dest.replace(/\/$/, '') !== `${m[1]}/${m[2]}`) problems.push(`line ${copy.line}: ${source} is copied to ${dest}, not ${m[1]}/${m[2]}/`)
    }
  }
  if (!root) problems.push('the root package.json is not copied in the deps stage')
  for (const file of ['bun.lock', 'bunfig.toml']) {
    if (!deps.some(i => i.keyword === 'COPY' && i.args.split(' ').includes(file))) problems.push(`${file} is not copied in the deps stage`)
  }
  for (const manifest of manifests) {
    if (!copied.has(manifest)) problems.push(`${manifest} exists but the deps stage does not copy it`)
  }
  for (const [source, line] of copied) {
    if (!manifests.includes(source)) problems.push(`line ${line}: ${source} is copied but does not exist`)
  }
  return problems
}

const SECRET_NAME = /TOKEN|KEY|SECRET|PASSWORD/i
const DIGEST = /@sha256:[0-9a-f]{64}$/

/** The safety rules: chmod, secret-named ENV/ARG, the final USER and FROM digests. */
export function safetyProblems(instructions: Instruction[]): string[] {
  const problems: string[] = []
  const globalArgs = new Map<string, string>()
  const stages = new Set<string>()
  let seenFrom = false

  for (const ins of instructions) {
    if (ins.keyword === 'RUN' && /\bchmod\b[^;&|]*(\b0?777\b|(^|[\s,])[ugoa]*[oa][ugoa]*\+[rxst]*w)/.test(ins.args)) {
      problems.push(`line ${ins.line}: RUN makes files writable by everyone (chmod 777, o+w or a+w)`)
    }
    if (ins.keyword === 'ARG' || ins.keyword === 'ENV') {
      for (const name of declaredNames(ins)) {
        if (SECRET_NAME.test(name)) problems.push(`line ${ins.line}: ${ins.keyword} ${name} looks like a secret (secrets reach the runner at run time, never in the image)`)
      }
    }
    if (ins.keyword === 'ARG' && !seenFrom) {
      for (const [name, value] of argDefaults(ins.args)) globalArgs.set(name, value)
    }
    if (ins.keyword === 'FROM') {
      seenFrom = true
      const words = ins.args.split(' ').filter(w => !w.startsWith('--'))
      const image = words[0] ?? ''
      const named = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(image)
      if (stages.has(image.toLowerCase())) {
        // an earlier stage
      } else if (named) {
        const value = globalArgs.get(named[1]!)
        if (value === undefined) problems.push(`line ${ins.line}: FROM ${image} names an ARG with no default before the first FROM`)
        else if (!DIGEST.test(value)) problems.push(`line ${ins.line}: FROM ${image} (${value}) is not pinned by digest (@sha256:<64 hex>)`)
      } else if (!DIGEST.test(image)) {
        problems.push(`line ${ins.line}: FROM ${image} is not pinned by digest (@sha256:<64 hex>)`)
      }
      if (ins.stage && !/^\d+$/.test(ins.stage)) stages.add(ins.stage)
    }
  }

  const users = instructions.filter(i => i.keyword === 'USER')
  const lastStage = instructions.filter(i => i.keyword === 'FROM').pop()?.stage
  const finalUser = users.filter(u => u.stage === lastStage).pop()
  if (!finalUser) problems.push('the final stage has no USER line (the image would run as root)')
  else {
    const uid = /^(\d+)(:\d+)?$/.exec(finalUser.args)
    if (!uid) problems.push(`line ${finalUser.line}: USER ${finalUser.args} is not a numeric uid (Kubernetes runAsNonRoot needs one)`)
    else if (Number(uid[1]) === 0) problems.push(`line ${finalUser.line}: USER ${finalUser.args} is root`)
  }
  return problems
}

/** Names an ARG or ENV instruction declares (`ARG A=1`, `ENV A=1 B=2`, `ENV A 1`). */
function declaredNames(ins: Instruction): string[] {
  if (ins.keyword === 'ARG') return [...argDefaults(ins.args).keys()]
  if (!ins.args.includes('=')) return [ins.args.split(' ')[0] ?? '']
  return [...ins.args.matchAll(/(?:^|\s)([A-Za-z_][A-Za-z0-9_]*)=/g)].map(m => m[1]!)
}

function argDefaults(args: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const word of args.split(' ')) {
    const [name, ...rest] = word.split('=')
    if (name) out.set(name, rest.join('='))
  }
  return out
}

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

  it('fails when a FROM line has no digest, directly or through its ARG', () => {
    const viaArg = text.replace(/(ARG BUN_IMAGE=oven\/bun:1\.3\.10-slim)@sha256:[0-9a-f]{64}/, '$1')
    expect(viaArg).not.toBe(text)
    expect(safetyProblems(parseDockerfile(viaArg)).filter(p => p.includes('not pinned by digest')).length).toBe(2)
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
    expect(safetyProblems(parseDockerfile(`${base}ENV A=1 \\\n    GITHUB_TOKEN=x\nUSER 10001\n`))).toEqual(['line 2: ENV GITHUB_TOKEN looks like a secret (secrets reach the runner at run time, never in the image)'])
    expect(safetyProblems(parseDockerfile(`${base}ARG api_key\nUSER 10001\n`))).toEqual(['line 2: ARG api_key looks like a secret (secrets reach the runner at run time, never in the image)'])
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
