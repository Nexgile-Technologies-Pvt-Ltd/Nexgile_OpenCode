/**
 * `#docs <library>` for .NET (see docs.ts): which NuGet packages the project's own files name, the copy of a package in
 * NuGet's folder on this computer, and nuget.org.
 *
 * The version is the one the project asks for: `PackageReference` and `PackageVersion` in project and props files
 * (central package management, `$(Property)` versions), and `packages.config` of the older .NET Framework.
 */

import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { git, gitTopLevel, listFiles, readTextFile } from './files'
import { findReadme, pickVersion, type FoundDocs } from './docs-found'

/** Files that name packages or show that a folder holds .NET code. */
const PROJECT_FILE = /(^|\/)(packages\.config|[^/]+\.(csproj|fsproj|vbproj|props|targets|sln|slnx))$/i
const PATHSPECS = ['*.csproj', '*.fsproj', '*.vbproj', '*.props', '*.targets', '*.sln', '*.slnx', '*packages.config']

const MAX_PROJECT_FILES = 400
const MAX_FILE_BYTES = 256 * 1024

export interface DotnetProject {
  /** The version the project names for a package, `''` when it names the package without one, undefined when it does not name it */
  versionOf(name: string): string | undefined
}

/** What the .NET project around `dir` names, or null when there is no .NET code. */
export async function dotnetProject(dir: string): Promise<DotnetProject | null> {
  const root = (await gitTopLevel(dir)) ?? dir
  const fromGit = await git(root, ['ls-files', '-z', '-co', '--exclude-standard', '--', ...PATHSPECS])
  const listed = fromGit.ok ? fromGit.stdout.split('\0') : (await listFiles(root, 20_000)).files
  const files = [...new Set(listed)].filter(file => PROJECT_FILE.test(file)).slice(0, MAX_PROJECT_FILES)
  // A lone .props or .targets file is not a .NET project: C++ and MSBuild scripts have them too
  if (!files.some(file => /\.(csproj|fsproj|vbproj|sln|slnx)$/i.test(file))) return null

  const properties = new Map<string, string>()
  const named = new Map<string, string[]>()
  // MSBuild takes the props files of the folders above too; in a repository they are listed already
  const above: string[] = []
  for (let folder = root; !fromGit.ok && dirname(folder) !== folder;) {
    folder = dirname(folder)
    above.push(join(folder, 'Directory.Packages.props'), join(folder, 'Directory.Build.props'))
  }
  for (const file of [...above, ...files.filter(file => !/\.slnx?$/i.test(file)).map(file => join(root, file))]) {
    const text = (await readTextFile(file, MAX_FILE_BYTES))?.text
    if (!text) continue
    for (const [, name, value] of text.matchAll(/<([A-Za-z_][\w.-]*)>([^<>]+)<\/\1>/g)) properties.set(name!.toLowerCase(), value!.trim())
    for (const { name, version } of packagesIn(text)) named.set(name.toLowerCase(), [...(named.get(name.toLowerCase()) ?? []), version])
  }
  const plain = (version: string) => version.replace(/\$\(([^)]+)\)/g, (_, name: string) => properties.get(name.toLowerCase()) ?? '')
  return {
    versionOf(name) {
      const versions = named.get(name.toLowerCase())
      if (!versions) return undefined
      // `[8.0.1]`, `[8.0,9.0)` and `8.*` name a lower end: enough to find the right documentation
      const wanted = versions.map(version => /\d[\w.-]*/.exec(plain(version))?.[0].replace(/\.+$/, '') ?? '').filter(Boolean)
      return pickVersion(wanted, '') ?? ''
    },
  }
}

/** `<PackageReference Include="Dapper" Version="2.1.35" />`, its version as an element, and `<package id="…" version="…" />`. */
function packagesIn(text: string): Array<{ name: string; version: string }> {
  const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1]?.trim()
  const found: Array<{ name: string; version: string }> = []
  for (const [, tag, inside] of text.matchAll(/<(?:PackageReference|PackageVersion|GlobalPackageReference)(\s[^>]*?)(?:\/>|>([\s\S]*?)<\/(?:PackageReference|PackageVersion|GlobalPackageReference)>)/gi)) {
    const version = attribute(tag!, 'VersionOverride') ?? attribute(tag!, 'Version') ?? /<Version>([^<]*)<\/Version>/i.exec(inside ?? '')?.[1]?.trim() ?? ''
    for (const name of (attribute(tag!, 'Include') ?? attribute(tag!, 'Update') ?? '').split(';')) if (name.trim()) found.push({ name: name.trim(), version })
  }
  for (const [tag] of text.matchAll(/<package\s[^>]*>/gi)) {
    const name = attribute(tag, 'id')
    if (name) found.push({ name, version: attribute(tag, 'version') ?? '' })
  }
  return found
}

/** The copy in NuGet's folder: the version that was typed, else the one the project names, else the newest there. */
export async function findInstalledNuget(name: string, typed: string | undefined, named: string | undefined): Promise<FoundDocs | null> {
  const folder = join(process.env.NUGET_PACKAGES?.trim() || join(homedir(), '.nuget', 'packages'), name.toLowerCase())
  let versions: string[]
  try {
    versions = await readdir(folder)
  } catch {
    return null
  }
  const wanted = typed ?? named
  const version = pickVersion(versions.filter(version => /^\d/.test(version)), wanted ?? '')
  if (!version) return null
  const copy = join(folder, version)
  const nuspec = (await readTextFile(join(copy, `${name.toLowerCase()}.nuspec`), MAX_FILE_BYTES))?.text
  if (!nuspec) return null
  const about = parseNuspec(nuspec)
  const own = about.readme && !about.readme.includes('..') ? (await readTextFile(join(copy, ...about.readme.split(/[\\/]/)), 512 * 1024))?.text : undefined
  return docsOf(name, version, about, own?.trim() ? own : await findReadme(copy), 'installed', copy)
}

/** nuget.org, or a mirror of its package content (`{base}/{id}/index.json`). `get` answers null for 404. */
export async function fetchNuget(base: string, name: string, typed: string | undefined, named: string | undefined, get: (url: string) => Promise<string | null>): Promise<FoundDocs | null> {
  const id = encodeURIComponent(name.toLowerCase())
  const index = await get(`${base}/${id}/index.json`)
  if (!index) return null
  const versions = (JSON.parse(index) as { versions?: string[] }).versions ?? []
  const version = pickVersion(versions, typed ?? (named || '')) ?? (typed ? undefined : pickVersion(versions, ''))
  if (!version) throw new Error(`NuGet has no version ${typed} of ${name}`)
  const nuspec = await get(`${base}/${id}/${version.toLowerCase()}/${id}.nuspec`)
  const about = nuspec ? parseNuspec(nuspec) : {}
  return docsOf(name, version, about, await get(`${base}/${id}/${version.toLowerCase()}/readme`), 'nuget', `https://www.nuget.org/packages/${about.id ?? name}/${version}`)
}

function docsOf(name: string, version: string, about: Nuspec, readme: string | null, source: 'installed' | 'nuget', location: string): FoundDocs | null {
  // Many packages have no README: what the package says about itself is all there is
  const text = readme?.trim() ? readme : about.description
  if (!text?.trim()) return null
  return { name: about.id ?? name, version, source, summary: about.description, homepage: about.projectUrl, text, location }
}

interface Nuspec {
  id?: string
  description?: string
  projectUrl?: string
  /** Path of the README inside the package */
  readme?: string
}

function parseNuspec(xml: string): Nuspec {
  const value = (tag: string) => {
    const raw = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(xml)?.[1]?.trim()
    return raw ? raw.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1').replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[name]!) : undefined
  }
  return { id: value('id'), description: value('description'), projectUrl: value('projectUrl'), readme: value('readme') }
}
