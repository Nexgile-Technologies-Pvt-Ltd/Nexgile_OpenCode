/**
 * `#docs <library>`: look up a library's documentation and add it to the prompt.
 *
 * Where it looks, in order:
 * 1. The copy installed in the session's project: `node_modules/<name>` (walking up from the
 *    working directory) or a Python virtualenv's `site-packages/<name>-*.dist-info/METADATA`.
 *    That is the version the code actually uses, and it works offline.
 * 2. The package registries: npm, then PyPI (PyPI first in a Python-only project).
 *
 * Spec: `react`, `react@18`, `@scope/pkg`, `npm:left-pad`, `pypi:requests`, `py:requests==2.31.0`.
 * Registry URLs can point at a mirror with NEXGILE_DOCS_NPM_REGISTRY / NEXGILE_DOCS_PYPI_URL.
 */

import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, parse as parsePath } from 'node:path'
import type { ResolvedChatContext } from '@nexgile/shared/protocol'
import { capText, isDirectory, readTextFile } from './files'

const MAX_DOC_CHARS = 60_000
const FETCH_TIMEOUT_MS = 20_000
const MAX_REGISTRY_BYTES = 40 * 1024 * 1024

export type DocsEcosystem = 'npm' | 'pypi'

export interface DocsSpec {
  name: string
  version?: string
  /** Set when the user named the ecosystem (`npm:` / `pypi:`) */
  ecosystem?: DocsEcosystem
}

export interface DocsContextOptions {
  npmRegistry?: string
  pypiUrl?: string
  fetchImpl?: typeof fetch
  maxChars?: number
}

interface FoundDocs {
  name: string
  version?: string
  source: 'installed' | 'npm' | 'pypi'
  summary?: string
  homepage?: string
  text: string
  /** Where it came from (file path or URL) */
  location: string
}

/** Parse `#docs` arguments. Exported for tests. */
export function parseDocsSpec(raw: string): DocsSpec {
  let spec = raw.trim()
  let ecosystem: DocsEcosystem | undefined
  const prefix = /^(npm|pypi|py|pip):/i.exec(spec)
  if (prefix) {
    ecosystem = prefix[1]!.toLowerCase() === 'npm' ? 'npm' : 'pypi'
    spec = spec.slice(prefix[0].length)
  }
  let name = spec
  let version: string | undefined
  const pyPin = /^([^=<>~!\s]+)\s*==\s*([^\s]+)$/.exec(spec)
  if (pyPin) {
    name = pyPin[1]!
    version = pyPin[2]
  } else {
    // `@scope/pkg@1.2`: the version `@` is the last one after position 0.
    const at = spec.lastIndexOf('@')
    if (at > 0) {
      name = spec.slice(0, at)
      version = spec.slice(at + 1) || undefined
    }
  }
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) {
    throw new Error(`Not a library name: ${raw.trim()}`)
  }
  return { name, ...(version ? { version } : {}), ...(ecosystem ? { ecosystem } : {}) }
}

export async function resolveDocsContext(
  argument: string | undefined,
  workingDirectory: string | undefined,
  options: DocsContextOptions = {},
): Promise<ResolvedChatContext> {
  if (!argument?.trim()) throw new Error('Add a library after #docs, for example #docs react or #docs pypi:requests')
  const spec = parseDocsSpec(argument)
  const npmRegistry = (options.npmRegistry ?? process.env.NEXGILE_DOCS_NPM_REGISTRY ?? 'https://registry.npmjs.org').replace(/\/+$/, '')
  const pypiUrl = (options.pypiUrl ?? process.env.NEXGILE_DOCS_PYPI_URL ?? 'https://pypi.org').replace(/\/+$/, '')
  const doFetch = options.fetchImpl ?? fetch
  const tried: string[] = []
  const errors: string[] = []

  const attempts: Array<() => Promise<FoundDocs | null>> = []
  const dir = workingDirectory && (await isDirectory(workingDirectory)) ? workingDirectory : undefined
  if (dir && spec.ecosystem !== 'pypi') {
    attempts.push(() => { tried.push('node_modules'); return findInstalledNpm(dir, spec) })
  }
  if (dir && spec.ecosystem !== 'npm') {
    attempts.push(() => { tried.push('Python virtualenv'); return findInstalledPython(dir, spec) })
  }
  const npm = () => { tried.push('npm'); return fetchNpm(npmRegistry, spec, doFetch) }
  const pypi = () => { tried.push('PyPI'); return fetchPypi(pypiUrl, spec, doFetch) }
  if (spec.ecosystem === 'npm') attempts.push(npm)
  else if (spec.ecosystem === 'pypi') attempts.push(pypi)
  else if (dir && (await looksLikePythonProject(dir))) attempts.push(pypi, npm)
  else attempts.push(npm, pypi)

  for (const attempt of attempts) {
    try {
      const found = await attempt()
      if (found) return toContext(found, options.maxChars ?? MAX_DOC_CHARS)
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  const where = tried.join(', ')
  throw new Error(`No documentation found for ${spec.name}${spec.version ? `@${spec.version}` : ''} (looked in ${where})${errors.length ? `: ${errors[errors.length - 1]}` : ''}`)
}

function toContext(found: FoundDocs, maxChars: number): ResolvedChatContext {
  const header = [
    `Library: ${found.name}${found.version ? ` ${found.version}` : ''}`,
    `Source: ${found.source === 'installed' ? `installed copy (${found.location})` : found.location}`,
    ...(found.summary ? [`Summary: ${found.summary}`] : []),
    ...(found.homepage ? [`Homepage: ${found.homepage}`] : []),
  ]
  return {
    label: `${found.name}${found.version ? ` ${found.version}` : ''} docs`,
    body: `${header.join('\n')}\n\n${capText(found.text.trim(), maxChars, 'documentation')}`,
    attrs: {
      library: found.name,
      ...(found.version ? { version: found.version } : {}),
      source: found.source,
    },
  }
}

// ---------------------------------------------------------------------------
// Installed copies
// ---------------------------------------------------------------------------

async function findInstalledNpm(startDir: string, spec: DocsSpec): Promise<FoundDocs | null> {
  let dir = startDir
  const root = parsePath(dir).root
  for (let depth = 0; depth < 30; depth++) {
    const pkgDir = join(dir, 'node_modules', ...spec.name.split('/'))
    const manifest = await readJson(join(pkgDir, 'package.json'))
    if (manifest) {
      const version = typeof manifest.version === 'string' ? manifest.version : undefined
      // A pinned version that doesn't match what's installed: let the registry answer instead.
      if (spec.version && version && !versionMatches(version, spec.version)) return null
      const readme = await findReadme(pkgDir)
      if (!readme) return null
      return {
        name: spec.name,
        version,
        source: 'installed',
        summary: typeof manifest.description === 'string' ? manifest.description : undefined,
        homepage: typeof manifest.homepage === 'string' ? manifest.homepage : undefined,
        text: readme,
        location: pkgDir,
      }
    }
    if (dir === root) break
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

async function findReadme(pkgDir: string): Promise<string | null> {
  let entries: string[]
  try {
    entries = await readdir(pkgDir)
  } catch {
    return null
  }
  const name = entries.find(e => /^readme(\.(md|markdown|txt|rst))?$/i.test(e))
  if (!name) return null
  const read = await readTextFile(join(pkgDir, name), 512 * 1024)
  return read?.text.trim() ? read.text : null
}

/** PEP 503 name normalization. */
function normalizePythonName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-')
}

async function findInstalledPython(startDir: string, spec: DocsSpec): Promise<FoundDocs | null> {
  const wanted = normalizePythonName(spec.name)
  for (const venv of ['.venv', 'venv', 'env', '.env']) {
    for (const sitePackages of await sitePackageDirs(join(startDir, venv))) {
      let entries: string[]
      try {
        entries = await readdir(sitePackages)
      } catch {
        continue
      }
      for (const entry of entries) {
        const match = /^(.+?)-([^-]+)\.dist-info$/.exec(entry)
        if (!match || normalizePythonName(match[1]!) !== wanted) continue
        const metadata = await readTextFile(join(sitePackages, entry, 'METADATA'), 1024 * 1024)
        if (!metadata) continue
        const parsed = parseMetadata(metadata.text)
        const version = parsed.headers.get('version') ?? match[2]
        if (spec.version && version && !versionMatches(version, spec.version)) return null
        if (!parsed.description.trim()) return null
        return {
          name: parsed.headers.get('name') ?? spec.name,
          version,
          source: 'installed',
          summary: parsed.headers.get('summary'),
          homepage: parsed.headers.get('home-page') ?? parsed.projectUrl,
          text: parsed.description,
          location: join(sitePackages, entry),
        }
      }
    }
  }
  return null
}

async function sitePackageDirs(venv: string): Promise<string[]> {
  const dirs: string[] = []
  // POSIX: lib/python3.x/site-packages; Windows: Lib/site-packages
  for (const lib of ['lib', 'Lib']) {
    const libDir = join(venv, lib)
    if (!(await isDirectory(libDir))) continue
    if (await isDirectory(join(libDir, 'site-packages'))) dirs.push(join(libDir, 'site-packages'))
    try {
      for (const entry of await readdir(libDir)) {
        if (/^python\d/.test(entry) && (await isDirectory(join(libDir, entry, 'site-packages')))) dirs.push(join(libDir, entry, 'site-packages'))
      }
    } catch {
      // unreadable lib folder
    }
  }
  return [...new Set(dirs)]
}

/** Parse a wheel METADATA file: RFC 822 headers, then the long description as the body. */
function parseMetadata(text: string): { headers: Map<string, string>; description: string; projectUrl?: string } {
  const headers = new Map<string, string>()
  const blank = text.search(/\r?\n\r?\n/)
  const head = blank >= 0 ? text.slice(0, blank) : text
  let body = blank >= 0 ? text.slice(blank).replace(/^\s*\n/, '') : ''
  let projectUrl: string | undefined
  let last = ''
  for (const line of head.split(/\r?\n/)) {
    if (/^\s/.test(line) && last) {
      headers.set(last, `${headers.get(last)}\n${line.trim()}`)
      continue
    }
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    last = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (last === 'project-url' && !projectUrl) projectUrl = value.split(',').pop()?.trim()
    if (!headers.has(last)) headers.set(last, value)
  }
  if (!body.trim() && headers.get('description')) body = headers.get('description')!
  return { headers, description: body, projectUrl }
}

async function looksLikePythonProject(dir: string): Promise<boolean> {
  const has = async (name: string) => (await readTextFile(join(dir, name), 1)) !== null
  const python = (await has('pyproject.toml')) || (await has('requirements.txt')) || (await has('setup.py'))
  return python && !(await has('package.json'))
}

// ---------------------------------------------------------------------------
// Registries
// ---------------------------------------------------------------------------

async function fetchNpm(registry: string, spec: DocsSpec, doFetch: typeof fetch): Promise<FoundDocs | null> {
  const encoded = spec.name.startsWith('@') ? `@${encodeURIComponent(spec.name.slice(1))}` : encodeURIComponent(spec.name)
  const url = `${registry}/${encoded}`
  const doc = await fetchJson(url, doFetch)
  if (!doc) return null
  const versions = (doc.versions ?? {}) as Record<string, any>
  const latest = doc['dist-tags']?.latest as string | undefined
  let version = latest
  if (spec.version) {
    version = doc['dist-tags']?.[spec.version] ?? pickVersion(Object.keys(versions), spec.version)
    if (!version) throw new Error(`npm has no version ${spec.version} of ${spec.name}`)
  }
  const meta = (version ? versions[version] : undefined) ?? {}
  const ownReadme = typeof meta.readme === 'string' && meta.readme.trim() ? meta.readme : undefined
  // npm keeps the README of the latest release only; for an older version say so.
  const latestReadme = typeof doc.readme === 'string' && doc.readme.trim() ? doc.readme : undefined
  const readme = ownReadme
    ?? (latestReadme && version !== latest ? `[README of the latest release, ${latest}; npm keeps no README for ${version}]\n\n${latestReadme}` : latestReadme)
  const description: string | undefined = meta.description ?? doc.description
  if (!readme && !description) return null
  return {
    name: spec.name,
    version,
    source: 'npm',
    summary: description,
    homepage: meta.homepage ?? doc.homepage,
    text: readme ?? description ?? '',
    location: `${registry}/${spec.name}`,
  }
}

async function fetchPypi(base: string, spec: DocsSpec, doFetch: typeof fetch): Promise<FoundDocs | null> {
  const name = encodeURIComponent(spec.name)
  const url = spec.version ? `${base}/pypi/${name}/${encodeURIComponent(spec.version)}/json` : `${base}/pypi/${name}/json`
  const doc = await fetchJson(url, doFetch)
  const info = doc?.info
  if (!info) return null
  const text: string = typeof info.description === 'string' && info.description.trim() ? info.description : (info.summary ?? '')
  if (!text.trim()) return null
  const urls = info.project_urls && typeof info.project_urls === 'object' ? Object.values(info.project_urls as Record<string, string>) : []
  return {
    name: info.name ?? spec.name,
    version: info.version,
    source: 'pypi',
    summary: info.summary || undefined,
    homepage: info.home_page || urls[0] || undefined,
    text,
    location: `${base}/project/${info.name ?? spec.name}/`,
  }
}

/** GET JSON; null on 404; throws on other failures. */
async function fetchJson(url: string, doFetch: typeof fetch): Promise<any | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await doFetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`${url} answered ${response.status}`)
    const length = Number(response.headers.get('content-length') ?? 0)
    if (length > MAX_REGISTRY_BYTES) throw new Error(`${url} is too large to read`)
    return await response.json()
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`Timed out reaching ${new URL(url).host}`)
    if (error instanceof Error && /answered|too large/.test(error.message)) throw error
    throw new Error(`Could not reach ${new URL(url).host}: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timer)
  }
}

/** Does `installed` satisfy a typed version (`18`, `18.2`, `18.2.0`, `v18`)? */
function versionMatches(installed: string, wanted: string): boolean {
  const want = wanted.replace(/^[v=^~]+/, '')
  return installed === want || installed.startsWith(`${want}.`)
}

/** Highest version among `versions` that matches a typed prefix (`18` → `18.3.1`). */
function pickVersion(versions: string[], wanted: string): string | undefined {
  const matching = versions.filter(v => versionMatches(v, wanted) && !v.includes('-'))
  const pool = matching.length > 0 ? matching : versions.filter(v => versionMatches(v, wanted))
  return pool.sort(compareVersions).pop()
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(p => (/^\d+$/.test(p) ? Number(p) : p))
  const pb = b.split(/[.-]/).map(p => (/^\d+$/.test(p) ? Number(p) : p))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x === y) continue
    if (typeof x === 'number' && typeof y === 'number') return x - y
    return String(x).localeCompare(String(y))
  }
  return 0
}

async function readJson(path: string): Promise<any | null> {
  try {
    return JSON.parse(await readFile(path, 'utf-8'))
  } catch {
    return null
  }
}
