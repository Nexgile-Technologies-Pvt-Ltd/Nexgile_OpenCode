/**
 * Release rules for the images of infra/images.json (OPS-03 step 2), checked by infra/tests/image-rules.test.ts:
 *
 * - on the Dockerfile (always): every workspace manifest copied, digests on every FROM, a numeric non-root USER,
 *   no secret-named ENV or ARG, no chmod 777 (infra/dockerfile-rules.ts), a HEALTHCHECK in the final stage, and
 *   the OCI `source`, `revision` (from `ARG GIT_SHA`) and `licenses` labels;
 * - on the built image (NEXGILE_IMAGE_TESTS=1): not root, a HEALTHCHECK, the three labels with a real commit as the
 *   revision (the one CI built, when NEXGILE_IMAGE_REVISION is set), and no larger than its budget.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, posix, relative, resolve, sep } from 'node:path'
import { manifestProblems, parseDockerfile, safetyProblems, workspaceManifests, type Instruction } from './dockerfile-rules.ts'
import { compareSize, formatBytes, readRecord } from './runner/check-image-size.ts'

export const ROOT = resolve(import.meta.dir, '..')
export const IMAGES_PATH = join(ROOT, 'infra', 'images.json')
export const SOURCE_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'
const LABEL = 'org.opencontainers.image.'

export interface ImageEntry {
  /** Short name: the matrix key in cloud-ci.yml and the SBOM file name (`sbom-<name>.cdx.json`). */
  name: string
  /** Repository-relative Dockerfile. */
  dockerfile: string
  /** Build arguments that make this image of a Dockerfile more than one image is built from. */
  buildArgs?: Record<string, string>
  /** Environment variable naming the image to test, and its default. */
  imageEnv: string
  defaultImage: string
  /** False: it has no package of this repository in it, so nothing is installed for one (the sealed box, SBX-1). */
  workspace?: false
  /** Budget in bytes (uncompressed, sum of the layers), or a RUN-02 style size record with its growth budget. */
  maxBytes?: number
  sizeRecord?: string
}

/** Reads and checks infra/images.json. */
export function readImageList(path = IMAGES_PATH, root = ROOT): ImageEntry[] {
  const data = JSON.parse(readFileSync(path, 'utf8')) as { images?: unknown }
  if (!Array.isArray(data.images) || data.images.length === 0) throw new Error(`${path}: needs a non-empty "images" array`)
  const names = new Set<string>()
  for (const raw of data.images as ImageEntry[]) {
    const where = `${path}: ${raw?.name ?? '(no name)'}`
    if (typeof raw.name !== 'string' || !/^[a-z][a-z0-9-]*$/.test(raw.name)) throw new Error(`${where}: "name" must be lower case letters, digits and dashes`)
    if (names.has(raw.name)) throw new Error(`${where}: listed twice`)
    names.add(raw.name)
    if (typeof raw.dockerfile !== 'string' || !existsSync(join(root, raw.dockerfile))) throw new Error(`${where}: "dockerfile" ${raw.dockerfile} does not exist`)
    if (raw.buildArgs !== undefined && !Object.entries(raw.buildArgs).every(([key, value]) => /^[A-Z][A-Z0-9_]*$/.test(key) && typeof value === 'string' && value !== '')) throw new Error(`${where}: "buildArgs" must be names in capitals with text values`)
    if (typeof raw.imageEnv !== 'string' || !/^NEXGILE_IMAGE_[A-Z0-9_]+$/.test(raw.imageEnv)) throw new Error(`${where}: "imageEnv" must be NEXGILE_IMAGE_<NAME>`)
    if (typeof raw.defaultImage !== 'string' || !raw.defaultImage.includes(':')) throw new Error(`${where}: "defaultImage" must be <repository>:<tag>`)
    if (raw.workspace !== undefined && raw.workspace !== false) throw new Error(`${where}: "workspace" can only be false`)
    const hasMax = raw.maxBytes !== undefined
    const hasRecord = raw.sizeRecord !== undefined
    if (hasMax === hasRecord) throw new Error(`${where}: give exactly one of "maxBytes" and "sizeRecord"`)
    if (hasMax && (!Number.isInteger(raw.maxBytes) || raw.maxBytes! <= 0)) throw new Error(`${where}: "maxBytes" must be a positive whole number`)
    if (hasRecord && !existsSync(join(root, raw.sizeRecord!))) throw new Error(`${where}: "sizeRecord" ${raw.sizeRecord} does not exist`)
  }
  return data.images as ImageEntry[]
}

function finalStage(instructions: Instruction[]): Instruction[] {
  const last = instructions.filter((i) => i.keyword === 'FROM').pop()
  return last ? instructions.filter((i) => i.stage === last.stage && i.line >= last.line) : []
}

/** `LABEL a="b" c=d` pairs (quotes removed). */
export function labelPairs(args: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of args.matchAll(/([A-Za-z0-9_.-]+)=("((?:[^"\\]|\\.)*)"|(\S*))/g)) out.set(m[1]!, m[3] ?? m[4] ?? '')
  return out
}

/**
 * `a; b` gives the exit status of `b`. So an install that failed made an image without its packages, and the layer stayed in the cache. What
 * stands inside of an `if` before the first command only sets a variable, or nothing.
 */
function hidesFailure(args: string): boolean {
  const script = args.replace(/^(?:--\S+\s+)+/, '')
  return !/^(?:set -[a-z]*e|\[)/.test(script) && /;\s*\S/.test(script.replace(/^if [^;]*; then [^;]*; fi;/, ''))
}

/** The Dockerfile rules of one image. `manifests` is null for one without a package of this repository. */
export function dockerfileProblems(text: string, manifests: string[] | null): string[] {
  const instructions = parseDockerfile(text)
  const problems = [...(manifests === null ? [] : manifestProblems(instructions, manifests)), ...safetyProblems(instructions)]
  for (const { keyword, args, line } of instructions) if (keyword === 'RUN' && hidesFailure(args)) problems.push(`line ${line}: a command of this RUN can fail and the build goes on: begin it with "set -eu;"`)
  const final = finalStage(instructions)
  const health = final.filter((i) => i.keyword === 'HEALTHCHECK').pop()
  if (!health) problems.push('the final stage has no HEALTHCHECK')
  else if (/^NONE$/i.test(health.args.trim())) problems.push(`line ${health.line}: HEALTHCHECK NONE turns the health check off`)
  const labels = new Map<string, string>()
  for (const ins of final.filter((i) => i.keyword === 'LABEL')) for (const [k, v] of labelPairs(ins.args)) labels.set(k, v)
  const source = labels.get(`${LABEL}source`)
  if (source === undefined) problems.push(`the final stage has no ${LABEL}source label`)
  else if (source !== SOURCE_URL) problems.push(`${LABEL}source is ${source}, not ${SOURCE_URL}`)
  const revision = labels.get(`${LABEL}revision`)
  if (revision === undefined) problems.push(`the final stage has no ${LABEL}revision label`)
  else if (!/^\$\{?GIT_SHA\}?$/.test(revision)) problems.push(`${LABEL}revision is "${revision}", not "\${GIT_SHA}" (the build argument CI sets to the commit)`)
  else {
    const declared = final.some((i) => i.keyword === 'ARG' && /^GIT_SHA(=|$)/.test(i.args))
    if (!declared) problems.push(`the final stage uses \${GIT_SHA} but has no ARG GIT_SHA after its FROM, so the label would be empty`)
  }
  if (!labels.get(`${LABEL}licenses`)) problems.push(`the final stage has no ${LABEL}licenses label`)
  return problems
}

/**
 * Workspace folders `folder` loads: itself and its `workspace:` dependencies, transitively, and the workspace packages
 * that the root package.json's `overrides` install in place of an npm package (DSK-14: packages/curry for bash-parser),
 * which any npm dependency may load (sorted).
 */
export function workspaceFoldersLoadedBy(folder: string, root = ROOT): string[] {
  const byName = new Map<string, string>()
  for (const manifest of workspaceManifests(root)) {
    const pkg = JSON.parse(readFileSync(join(root, manifest), 'utf8')) as { name?: string }
    if (pkg.name) byName.set(pkg.name, manifest.replace(/\/package\.json$/, ''))
  }
  const seen = new Set<string>()
  const visit = (current: string) => {
    if (seen.has(current)) return
    seen.add(current)
    const pkg = JSON.parse(readFileSync(join(root, current, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
    for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
      const dep = byName.get(name)
      if (dep && spec.startsWith('workspace:')) visit(dep)
    }
  }
  visit(folder)
  const rootManifest = join(root, 'package.json')
  const overrides = existsSync(rootManifest) ? ((JSON.parse(readFileSync(rootManifest, 'utf8')) as { overrides?: Record<string, string> }).overrides ?? {}) : {}
  for (const [name, spec] of Object.entries(overrides)) {
    const dep = byName.get(name)
    if (dep && typeof spec === 'string' && spec.startsWith('workspace:')) visit(dep)
  }
  return [...seen].sort()
}

/** The files of a package that its `main` and `exports` name, by the top-level folder they are in (`src`, `resources`, ...). */
function entriesByFolder(folder: string, root: string): Map<string, string[]> {
  const pkg = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as { main?: string; exports?: unknown }
  const targets: string[] = []
  const collect = (value: unknown) => {
    if (typeof value === 'string') targets.push(value)
    else if (value && typeof value === 'object') for (const v of Object.values(value)) collect(v)
  }
  collect(pkg.main)
  collect(pkg.exports)
  const out = new Map<string, string[]>()
  for (const target of targets) {
    const path = target.replace(/^\.\//, '')
    const first = path.split('/')[0]
    if (first && !first.includes('*') && !first.includes('.')) out.set(first, [...(out.get(first) ?? []), path])
  }
  return out
}

/** The top-level folders of a package that its `main` and `exports` point into (`src`, `resources`, ...). */
export function entryFolders(folder: string, root = ROOT): string[] {
  return [...entriesByFolder(folder, root).keys()].sort()
}

/** What a `.dockerignore` leaves out of the build: the last pattern that names the file, or a folder it is in, decides, as BuildKit reads it. */
export function leftOutBy(ignore: string): (path: string) => boolean {
  const rules = ignore
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map((l) => {
      const pattern = l.replace(/^!/, '').replace(/^\/+|\/+$/g, '')
      const source = pattern.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (m) => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : m === '*' ? '[^/]*' : m === '?' ? '[^/]' : `\\${m}`))
      return { isBack: l.startsWith('!'), names: new RegExp(`^${source}(?:/|$)`) }
    })
  return (path) => {
    const rule = rules.findLast(({ names }) => names.test(path))
    return rule !== undefined && !rule.isBack
  }
}

/** Files that a program of the image imports and that the `.dockerignore` leaves out: it stops at its first import then. */
export function importsLeftOut(folders: readonly string[], ignore: string, root = ROOT): string[] {
  const isOut = leftOutBy(ignore)
  const [ts, tsx] = [new Bun.Transpiler({ loader: 'ts' }), new Bun.Transpiler({ loader: 'tsx' })]
  const missing = new Set<string>()
  for (const folder of folders) {
    for (const found of new Bun.Glob(`${folder}/src/**/*.{ts,tsx}`).scanSync({ cwd: root, onlyFiles: true })) {
      const file = found.replaceAll(sep, '/')
      if (isOut(file)) continue
      for (const { path } of (file.endsWith('x') ? tsx : ts).scanImports(readFileSync(join(root, file), 'utf8').replace(/^#!.*/, ''))) {
        if (!path.startsWith('.')) continue
        const target = posix.join(posix.dirname(file), path)
        if (existsSync(join(root, target)) && isOut(target)) missing.add(`${file} imports ${target}, which .dockerignore leaves out`)
      }
    }
  }
  return [...missing].sort()
}

/**
 * For an image that copies sources one package at a time (the API image): every folder an entry point of a package
 * it loads lives in must be copied into the final stage, or the service fails at its first import of that package. Where
 * the package names a few files of a folder, it is enough to copy each of them (`released/versions.json` without the
 * released versions themselves).
 */
export function sourceCopyProblems(text: string, app: string, root = ROOT): string[] {
  const instructions = parseDockerfile(text)
  const copied = new Set<string>()
  for (const ins of finalStage(instructions).filter((i) => i.keyword === 'COPY' && !/--from=/.test(i.args))) {
    const parts = ins.args.split(' ').filter((p) => !p.startsWith('--'))
    parts.pop()
    for (const source of parts) copied.add(source.replace(/\/$/, ''))
  }
  const problems: string[] = []
  for (const folder of workspaceFoldersLoadedBy(app, root)) {
    for (const [entry, files] of [...entriesByFolder(folder, root)].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const isCopied = copied.has(`${folder}/${entry}`) || files.every((file) => copied.has(`${folder}/${file}`))
      if (!isCopied) problems.push(`${app} loads ${folder}, but the final stage does not copy ${folder}/${entry}`)
    }
  }
  return problems
}

/**
 * For a stage that builds pages out of sources: the files that `entry` leads to, one import after the other, and that the stage does not copy. The build of
 * the image stops at the first of them. A type alone is no import.
 */
export function pageSourceProblems(text: string, stage: string, entry: string, root = ROOT): string[] {
  const from = parseDockerfile(text).find((i) => i.keyword === 'FROM' && i.args.endsWith(` AS ${stage}`))
  const copied = parseDockerfile(text).filter((i) => i.keyword === 'COPY' && i.stage === from?.stage).flatMap((i) => i.args.split(' ').filter((p) => !p.startsWith('--')).slice(0, -1)).map((p) => p.replace(/\/$/, ''))
  const [ts, tsx] = [new Bun.Transpiler({ loader: 'ts' }), new Bun.Transpiler({ loader: 'tsx' })]
  const seen = new Set([entry])
  for (const file of seen) {
    if (!/\.tsx?$/.test(file)) continue
    for (const { path } of (file.endsWith('x') ? tsx : ts).scanImports(readFileSync(join(root, file), 'utf8'))) {
      if (!path.startsWith('.') && !path.startsWith('@nexgile/')) continue
      seen.add(relative(root, Bun.resolveSync(path.replace(/\?.*/, ''), join(root, posix.dirname(file)))).replaceAll(sep, '/'))
    }
  }
  return [...seen].filter((file) => !copied.some((folder) => file.startsWith(`${folder}/`))).sort()
}

/** The parts of `docker image inspect` the rules read. */
export interface InspectedImage {
  Os?: string
  Architecture?: string
  Variant?: string
  Config?: { User?: string; Healthcheck?: { Test?: string[] } | null; Labels?: Record<string, string> | null }
}

export interface InspectOptions {
  /** The commit CI built (NEXGILE_IMAGE_REVISION); when set, the revision label must equal it. */
  expectedRevision?: string
  /** Resolves a user name to its uid inside the image (`docker run --rm --entrypoint id <image> -u`). */
  uidOf?(user: string): number | undefined
}

/** The rules on a built image's configuration. */
export function inspectProblems(image: InspectedImage, options: InspectOptions = {}): string[] {
  const problems: string[] = []
  const user = (image.Config?.User ?? '').trim()
  const name = user.split(':')[0]!
  if (name === '' || name === 'root' || name === '0') problems.push(`runs as root (User is ${user === '' ? 'not set' : `"${user}"`})`)
  else if (!/^\d+$/.test(name)) {
    const uid = options.uidOf?.(name)
    if (uid === undefined) problems.push(`runs as "${user}", whose uid could not be read`)
    else if (uid === 0) problems.push(`runs as "${user}", which is uid 0 (root)`)
  }
  const test = image.Config?.Healthcheck?.Test ?? []
  if (test.length === 0 || test[0] === 'NONE') problems.push('has no HEALTHCHECK')
  const labels = image.Config?.Labels ?? {}
  if (labels[`${LABEL}source`] !== SOURCE_URL) problems.push(`label ${LABEL}source is ${JSON.stringify(labels[`${LABEL}source`] ?? null)}, not ${SOURCE_URL}`)
  const revision = labels[`${LABEL}revision`] ?? ''
  if (!/^[0-9a-f]{40}$/.test(revision)) problems.push(`label ${LABEL}revision is ${JSON.stringify(revision)}, not a full git sha (build with --build-arg GIT_SHA=$(git rev-parse HEAD))`)
  else if (options.expectedRevision && revision !== options.expectedRevision) problems.push(`label ${LABEL}revision is ${revision}, but this build is of ${options.expectedRevision}`)
  if (!labels[`${LABEL}licenses`]) problems.push(`label ${LABEL}licenses is missing`)
  return problems
}

export function platformOf(image: InspectedImage): string {
  return `${image.Os ?? 'linux'}/${image.Architecture ?? 'unknown'}${image.Variant ? `/${image.Variant}` : ''}`
}

/** Whether `bytes` fits the image's budget on `platform`, with the line to print. */
export function checkBudget(entry: ImageEntry, platform: string, bytes: number, root = ROOT): { ok: boolean; message: string } {
  if (entry.maxBytes !== undefined) {
    const ok = bytes <= entry.maxBytes
    return {
      ok,
      message: `${entry.name} ${platform}: ${formatBytes(bytes)} (${bytes} bytes), budget ${formatBytes(entry.maxBytes)}${ok ? '' : `: ${bytes - entry.maxBytes} bytes over; make the image smaller, or raise "maxBytes" in infra/images.json and say why in the commit`}`,
    }
  }
  const result = compareSize(readRecord(join(root, entry.sizeRecord!)), platform, bytes)
  return { ok: result.ok, message: `${entry.name} ${result.message}` }
}
