/**
 * Dockerfile rules shared by RUN-02's infra/__tests__/dockerfile-manifests.test.ts (the runner image) and OPS-03's
 * infra/tests/image-rules.test.ts (every image of infra/images.json). Functions over the Dockerfile's text, so the
 * negative cases are tested on fixtures.
 *
 * - The `deps` stage copies every workspace manifest (packages/*, apps/*) and no manifest that does not exist:
 *   `bun install --frozen-lockfile` checks the whole workspace against bun.lock.
 * - An image that installs a package with a packed file (`file:./vendor/….tgz`) copies that file first. On a developer's
 *   machine Bun has it in its cache, so only a build without one shows that it is missing.
 * - No `chmod 777` (or `o+w`/`a+w`), no ENV or ARG whose name says TOKEN, KEY, SECRET or PASSWORD, a final USER
 *   with a non-zero numeric uid, and every FROM names its image by digest (a stage name, or `${ARG}` whose
 *   default is pinned).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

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

interface Manifest {
  name?: string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

/** The packed files that an image's installs unpack and that it has not copied: of each package it names with `--filter`, and of the workspace packages that one needs. */
export function packedFileProblems(instructions: Instruction[], root: string): string[] {
  const folders = new Map<string, { folder: string; manifest: Manifest }>()
  for (const path of ['package.json', ...workspaceManifests(root)]) {
    const manifest = JSON.parse(readFileSync(join(root, path), 'utf8')) as Manifest
    if (manifest.name) folders.set(manifest.name, { folder: path.replace(/\/?package\.json$/, ''), manifest })
  }
  const copied = instructions.filter(i => i.keyword === 'COPY').flatMap(i => i.args.split(' ').filter(p => !p.startsWith('--')).slice(0, -1))
  const problems = new Set<string>()
  for (const run of instructions.filter(i => i.keyword === 'RUN')) {
    for (const [, words = ''] of run.args.matchAll(/\bbun install\b([^;&|]*)/g)) {
      const named = [...words.matchAll(/--filter[ =]['"]?([^\s'"]+)/g)].map(m => m[1]!)
      const seen = new Set<string>()
      const visit = (name: string, isNamed: boolean): void => {
        const one = folders.get(name)
        if (!one || seen.has(name)) return
        seen.add(name)
        const needs = { ...one.manifest.dependencies, ...(isNamed && !words.includes('--production') ? one.manifest.devDependencies : {}) }
        for (const [needed, spec] of Object.entries(needs)) {
          if (spec.startsWith('workspace:')) visit(needed, false)
          if (!spec.startsWith('file:')) continue
          const file = join(one.folder, spec.slice('file:'.length)).replaceAll('\\', '/')
          if (!copied.some(source => file === source || file.startsWith(`${source.replace(/\/$/, '')}/`))) problems.add(`line ${run.line}: bun install needs ${file}, which no COPY brings`)
        }
      }
      for (const name of named.length > 0 ? named : folders.keys()) visit(name, true)
    }
  }
  return [...problems]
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
        if (SECRET_NAME.test(name)) problems.push(`line ${ins.line}: ${ins.keyword} ${name} looks like a secret (secrets reach the container at run time, never the image)`)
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
