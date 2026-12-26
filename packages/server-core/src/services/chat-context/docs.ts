/**
 * `#docs <library>`: look up a library's documentation and add it to the prompt.
 *
 * Where it looks, in order:
 * 1. The copy installed in the session's project: `node_modules/<name>` (walking up from the
 *    working directory) or a Python virtualenv's `site-packages/<name>-*.dist-info/METADATA`.
 *    That is the version the code actually uses, and it works offline. A NuGet package that the .NET files of
 *    the repository name comes before these, from NuGet's folder on this computer (docs-nuget.ts).
 * 2. The package registries: npm, then PyPI (PyPI first in a Python-only project, NuGet first in a .NET one).
 *    One name can be three libraries in three registries, so the label says which registry it came from.
 *
 * Spec: `react`, `react@18`, `@scope/pkg`, `npm:left-pad`, `pypi:requests`, `py:requests==2.31.0`, `nuget:Polly@8`.
 * Registry URLs can point at a mirror with NEXGILE_DOCS_NPM_REGISTRY / NEXGILE_DOCS_PYPI_URL / NEXGILE_DOCS_NUGET_URL.
 */

import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, parse as parsePath } from 'node:path'
import type { ResolvedChatContext } from '@nexgile/shared/protocol'
import { findReadme, pickVersion, versionMatches, type FoundDocs } from './docs-found'
import { dotnetProject, fetchNuget, findInstalledNuget } from './docs-nuget'
import { capText, isDirectory, readTextFile } from './files'

const MAX_DOC_CHARS = 60_000
const FETCH_TIMEOUT_MS = 20_000
const MAX_REGISTRY_BYTES = 40 * 1024 * 1024

export type DocsEcosystem = 'npm' | 'pypi' | 'nuget'

export interface DocsSpec {
  name: string
  version?: string
  /** Set when the user named the ecosystem (`npm:` / `pypi:` / `nuget:`) */
  ecosystem?: DocsEcosystem
}

export interface DocsContextOptions {
  npmRegistry?: string
  pypiUrl?: string
  nugetUrl?: string
  fetchImpl?: typeof fetch
  maxChars?: number
}

/** Parse `#docs` arguments. Exported for tests. */
export function parseDocsSpec(raw: string): DocsSpec {
  let spec = raw.trim()
  let ecosystem: DocsEcosystem | undefined
  const prefix = /^(npm|pypi|py|pip|nuget):/i.exec(spec)
  if (prefix) {
    const typed = prefix[1]!.toLowerCase()
    ecosystem = typed === 'npm' || typed === 'nuget' ? typed : 'pypi'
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
  if (!argument?.trim()) throw new Error('Add a library after #docs, for example #docs react, #docs pypi:requests or #docs nuget:Polly')
  const spec = parseDocsSpec(argument)
  const npmRegistry = (options.npmRegistry ?? process.env.NEXGILE_DOCS_NPM_REGISTRY ?? 'https://registry.npmjs.org').replace(/\/+$/, '')
  const pypiUrl = (options.pypiUrl ?? process.env.NEXGILE_DOCS_PYPI_URL ?? 'https://pypi.org').replace(/\/+$/, '')
  const nugetUrl = (options.nugetUrl ?? process.env.NEXGILE_DOCS_NUGET_URL ?? 'https://api.nuget.org/v3-flatcontainer').replace(/\/+$/, '')
  const doFetch = options.fetchImpl ?? fetch
  const dir = workingDirectory && (await isDirectory(workingDirectory)) ? workingDirectory : undefined
  const wants = (ecosystem: DocsEcosystem) => spec.ecosystem === undefined || spec.ecosystem === ecosystem
  // `@scope/name` is an npm name only
  const dotnet = dir && wants('nuget') && !spec.name.startsWith('@') ? await dotnetProject(dir) : null
  const named = dotnet?.versionOf(spec.name)

  const npm: Place = { name: 'npm', online: true, find: () => fetchNpm(npmRegistry, spec, doFetch) }
  const pypi: Place = { name: 'PyPI', online: true, find: () => fetchPypi(pypiUrl, spec, doFetch) }
  const nuget: Place = { name: 'NuGet', online: true, find: () => fetchNuget(nugetUrl, spec.name, spec.version, named, url => fetchText(url, doFetch)) }
  const nugetFolder: Place = { name: 'NuGet packages', find: () => findInstalledNuget(spec.name, spec.version, named) }

  const places: Place[] = []
  if (named !== undefined) {
    // The .NET files name it: that is the library that is meant, whatever else has its name
    places.push(...(named ? [nugetFolder, nuget] : [nuget, nugetFolder]))
  } else {
    if (dir && wants('npm')) places.push({ name: 'node_modules', find: () => findInstalledNpm(dir, spec) })
    if (dir && wants('pypi')) places.push({ name: 'Python virtualenv', find: () => findInstalledPython(dir, spec) })
    const fromNuget = dotnet || spec.ecosystem === 'nuget' ? [nuget, nugetFolder] : []
    if (spec.ecosystem) places.push(...{ npm: [npm], pypi: [pypi], nuget: fromNuget }[spec.ecosystem])
    else if (dir && (await looksLikePythonProject(dir))) places.push(pypi, ...fromNuget, npm)
    else if (dir && (await namedByPackageJson(dir, spec.name))) places.push(npm, ...fromNuget, pypi)
    else places.push(...fromNuget, npm, pypi)
  }

  const tried: string[] = []
  let problem = ''
  let unreachable = false
  for (const place of places) {
    // Whether the registry that did not answer has it is not known: the next one's library of that name could be another
    if (place.online && unreachable) continue
    tried.push(place.name)
    try {
      const found = await place.find()
      if (found) return toContext(found, options.maxChars ?? MAX_DOC_CHARS)
    } catch (error) {
      unreachable ||= error instanceof RegistryUnreachable
      problem = `: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  throw new Error(`No documentation found for ${spec.name}${spec.version ? `@${spec.version}` : ''} (looked in ${tried.join(', ')})${problem}`)
}

/** One place to look in. `online`: a package registry. */
interface Place {
  name: string
  online?: true
  find: () => Promise<FoundDocs | null>
}

/** A registry gave no answer, so nobody knows whether it has the library. */
class RegistryUnreachable extends Error {}

const REGISTRY_NAMES = { npm: 'npm', pypi: 'PyPI', nuget: 'NuGet' } as const

function toContext(found: FoundDocs, maxChars: number): ResolvedChatContext {
  const header = [
    `Library: ${found.name}${found.version ? ` ${found.version}` : ''}`,
    `Source: ${found.source === 'installed' ? `installed copy (${found.location})` : `${found.location} (${REGISTRY_NAMES[found.source]})`}`,
    ...(found.summary ? [`Summary: ${found.summary}`] : []),
    ...(found.homepage ? [`Homepage: ${found.homepage}`] : []),
  ]
  return {
    label: `${found.name}${found.version ? ` ${found.version}` : ''} docs${found.source === 'installed' ? '' : ` (${REGISTRY_NAMES[found.source]})`}`,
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

/** Whether the nearest package.json lists the library: then it is the npm one, also in a repository of another language. */
async function namedByPackageJson(startDir: string, name: string): Promise<boolean> {
  for (let dir = startDir; ; dir = dirname(dir)) {
    const manifest = await readJson(join(dir, 'package.json'))
    if (manifest) return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].some(group => manifest[group]?.[name] !== undefined)
    if (dirname(dir) === dir) return false
  }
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
const fetchJson = (url: string, doFetch: typeof fetch): Promise<any | null> => fetchAs(url, doFetch, 'application/json', response => response.json())

/** GET text; null on 404; throws on other failures. */
const fetchText = (url: string, doFetch: typeof fetch): Promise<string | null> => fetchAs(url, doFetch, '*/*', response => response.text())

async function fetchAs<T>(url: string, doFetch: typeof fetch, accept: string, read: (response: Response) => Promise<T>): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await doFetch(url, { signal: controller.signal, headers: { Accept: accept } })
    if (response.status === 404) return null
    if (!response.ok) throw new RegistryUnreachable(`${url} answered ${response.status}`)
    const length = Number(response.headers.get('content-length') ?? 0)
    if (length > MAX_REGISTRY_BYTES) throw new Error(`${url} is too large to read`)
    return await read(response)
  } catch (error) {
    if (controller.signal.aborted) throw new RegistryUnreachable(`Timed out reaching ${new URL(url).host}`)
    if (error instanceof RegistryUnreachable || (error instanceof Error && /too large/.test(error.message))) throw error
    throw new RegistryUnreachable(`Could not reach ${new URL(url).host}: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timer)
  }
}

async function readJson(path: string): Promise<any | null> {
  try {
    return JSON.parse(await readFile(path, 'utf-8'))
  } catch {
    return null
  }
}
