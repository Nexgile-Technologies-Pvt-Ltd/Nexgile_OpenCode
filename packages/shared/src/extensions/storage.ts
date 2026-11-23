/**
 * Installed extensions (#67): <config dir>/extensions/<publisher.name>-<version>/ holds each
 * extension's files (the `extension/` folder of its .vsix), and extensions.json records what is
 * installed, from where, and whether it is enabled. Also keeps the user's registry choice and the
 * values extensions write with `workspace.getConfiguration().update()`.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import { dirname, join, relative, resolve, sep } from 'path'
import { unzipSync } from 'fflate'
import { CONFIG_DIR } from '../config/paths.ts'
import { atomicWriteFileSync } from '../utils/files.ts'
import { stripJsonComments } from '../keybindings/format.ts'
import { parseExtensionManifest, type ExtensionManifest } from './manifest.ts'
import { isExtensionAllowed, type ExtensionPolicy } from './policy.ts'

export type ExtensionSource = 'registry' | 'vsix' | 'vscode'

export interface InstalledRecord {
  id: string
  version: string
  /** Folder name under the extensions dir. */
  folder: string
  enabled: boolean
  source: ExtensionSource
  /** Registry it came from (source "registry"). */
  registryUrl?: string
  installedAt: string
}

export interface ExtensionsIndex {
  version: 1
  extensions: InstalledRecord[]
  /** The user's registry; the policy's registry wins when set. */
  registryUrl?: string
  /** Values extensions wrote with WorkspaceConfiguration.update(), by setting name. */
  configuration: Record<string, unknown>
  /** Label of the contributed color theme the code editor uses. */
  colorTheme?: string
}

export interface InstalledExtension extends InstalledRecord {
  /** Absolute path of the extension's folder. */
  path: string
  manifest: ExtensionManifest | null
  /** Why the extension can't run (manifest unreadable, blocked by policy, ...). */
  problem?: string
}

const INDEX_FILE = 'extensions.json'
const MAX_FILES = 20_000
const MAX_UNPACKED_BYTES = 500 * 1024 * 1024

export function getExtensionsDir(configDir: string = CONFIG_DIR): string {
  return join(configDir, 'extensions')
}

export function readJsonc(path: string): unknown {
  return JSON.parse(stripJsonComments(readFileSync(path, 'utf-8').replace(/^﻿/, '')))
}

export function loadIndex(dir: string = getExtensionsDir()): ExtensionsIndex {
  try {
    const data = JSON.parse(readFileSync(join(dir, INDEX_FILE), 'utf-8')) as Partial<ExtensionsIndex>
    return {
      version: 1,
      extensions: Array.isArray(data.extensions) ? data.extensions.filter(item => item && typeof item.id === 'string' && typeof item.folder === 'string') : [],
      ...(typeof data.registryUrl === 'string' ? { registryUrl: data.registryUrl } : {}),
      configuration: data.configuration && typeof data.configuration === 'object' ? data.configuration : {},
      ...(typeof data.colorTheme === 'string' && data.colorTheme ? { colorTheme: data.colorTheme } : {}),
    }
  } catch {
    return { version: 1, extensions: [], configuration: {} }
  }
}

export function saveIndex(index: ExtensionsIndex, dir: string = getExtensionsDir()): void {
  mkdirSync(dir, { recursive: true })
  atomicWriteFileSync(join(dir, INDEX_FILE), `${JSON.stringify(index, null, 2)}\n`)
}

/** Reads an extension folder's package.json (with package.nls.json for "%placeholders%"). */
export function readManifestFromFolder(folder: string): ReturnType<typeof parseExtensionManifest> {
  const packagePath = join(folder, 'package.json')
  if (!existsSync(packagePath)) return { ok: false, error: 'The extension has no package.json' }
  try {
    const raw = readJsonc(packagePath)
    let nls: Record<string, string> = {}
    const nlsPath = join(folder, 'package.nls.json')
    if (existsSync(nlsPath)) {
      try {
        nls = readJsonc(nlsPath) as Record<string, string>
      } catch {
        // Untranslated placeholders stay as written
      }
    }
    return parseExtensionManifest(raw, nls)
  } catch (error) {
    return { ok: false, error: `package.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** Every installed extension with its manifest, in install order. */
export function listInstalled(dir: string = getExtensionsDir(), policy: Pick<ExtensionPolicy, 'allowed'> = {}): InstalledExtension[] {
  return loadIndex(dir).extensions.map((record) => {
    const path = join(dir, record.folder)
    const read = readManifestFromFolder(path)
    const extension: InstalledExtension = { ...record, path, manifest: read.ok ? read.manifest : null }
    if (!read.ok) extension.problem = read.error
    else if (!isExtensionAllowed(policy, record.id)) extension.problem = 'Your organization does not allow this extension'
    return extension
  })
}

/** Whether a path inside a zip stays inside its destination folder. */
function isSafeEntry(name: string): boolean {
  const normalized = name.replace(/\\/g, '/')
  return !normalized.startsWith('/') && !/^[a-zA-Z]:/.test(normalized) && !normalized.split('/').includes('..')
}

/** The `extension/` files of a .vsix (a zip), by path relative to the extension folder. */
export function readVsix(bytes: Uint8Array): Map<string, Uint8Array> {
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(bytes, { filter: file => file.name.startsWith('extension/') && !file.name.endsWith('/') })
  } catch (error) {
    throw new Error(`The file is not a valid .vsix package: ${error instanceof Error ? error.message : String(error)}`)
  }
  const files = new Map<string, Uint8Array>()
  let total = 0
  for (const [name, data] of Object.entries(entries)) {
    const path = name.slice('extension/'.length)
    if (!path || !isSafeEntry(path)) continue
    total += data.byteLength
    if (files.size >= MAX_FILES || total > MAX_UNPACKED_BYTES) throw new Error('The extension package is too large')
    files.set(path, data)
  }
  if (!files.has('package.json')) throw new Error('The .vsix has no extension/package.json')
  return files
}

export interface InstallOptions {
  source: ExtensionSource
  registryUrl?: string
  policy?: Pick<ExtensionPolicy, 'allowed' | 'installDisabled'>
  dir?: string
  /** The package must be this extension ("publisher.name"). */
  expectedId?: string
}

function checkPolicy(id: string, policy: InstallOptions['policy']): void {
  if (policy?.installDisabled) throw new Error('Your organization has turned off installing extensions')
  if (policy && !isExtensionAllowed(policy, id)) throw new Error(`Your organization does not allow the extension ${id}`)
}

/** Records an extension whose files are in `folder`, replacing other versions of it. */
function register(dir: string, manifest: ExtensionManifest, folder: string, options: InstallOptions): InstalledExtension {
  const index = loadIndex(dir)
  const previous = index.extensions.filter(item => item.id === manifest.id)
  for (const old of previous) {
    if (old.folder !== folder) rmSync(join(dir, old.folder), { recursive: true, force: true })
  }
  const record: InstalledRecord = {
    id: manifest.id,
    version: manifest.version,
    folder,
    // A reinstall keeps the extension's enabled state
    enabled: previous[0]?.enabled ?? true,
    source: options.source,
    ...(options.registryUrl ? { registryUrl: options.registryUrl } : {}),
    installedAt: new Date().toISOString(),
  }
  index.extensions = [...index.extensions.filter(item => item.id !== manifest.id), record]
  saveIndex(index, dir)
  return { ...record, path: join(dir, folder), manifest }
}

/** Installs (or updates) an extension from .vsix bytes. */
export function installVsix(bytes: Uint8Array, options: InstallOptions): InstalledExtension {
  const dir = options.dir ?? getExtensionsDir()
  const files = readVsix(bytes)
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(files.get('package.json')!).replace(/^﻿/, ''))
  } catch {
    throw new Error('The extension\'s package.json is not valid JSON')
  }
  let nls: Record<string, string> = {}
  const nlsBytes = files.get('package.nls.json')
  if (nlsBytes) {
    try {
      nls = JSON.parse(new TextDecoder().decode(nlsBytes)) as Record<string, string>
    } catch {
      // Placeholders stay as written
    }
  }
  const read = parseExtensionManifest(raw, nls)
  if (!read.ok) throw new Error(read.error)
  if (options.expectedId && options.expectedId.toLowerCase() !== read.manifest.id) {
    throw new Error(`The package is ${read.manifest.id}, not ${options.expectedId}`)
  }
  checkPolicy(read.manifest.id, options.policy)

  const folder = `${read.manifest.id}-${read.manifest.version}`
  const target = join(dir, folder)
  const staging = join(dir, `.staging-${folder}-${Date.now()}`)
  rmSync(staging, { recursive: true, force: true })
  for (const [path, data] of files) {
    const destination = resolve(staging, path)
    if (!destination.startsWith(resolve(staging) + sep)) continue
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, data)
  }
  rmSync(target, { recursive: true, force: true })
  cpSync(staging, target, { recursive: true })
  rmSync(staging, { recursive: true, force: true })
  return register(dir, read.manifest, folder, options)
}

/** Installs an extension by copying an unpacked extension folder (e.g. from VS Code's extensions dir). */
export function installFromFolder(source: string, options: InstallOptions): InstalledExtension {
  const dir = options.dir ?? getExtensionsDir()
  const read = readManifestFromFolder(source)
  if (!read.ok) throw new Error(read.error)
  checkPolicy(read.manifest.id, options.policy)
  const folder = `${read.manifest.id}-${read.manifest.version}`
  const target = join(dir, folder)
  if (resolve(source) !== resolve(target)) {
    rmSync(target, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    // node_modules are part of an unpacked extension; skip VS Code's own bookkeeping files
    cpSync(source, target, { recursive: true, filter: (path) => !relative(source, path).startsWith('.vsixmanifest') })
  }
  return register(dir, read.manifest, folder, options)
}

export function uninstallExtension(id: string, dir: string = getExtensionsDir()): void {
  const index = loadIndex(dir)
  for (const record of index.extensions.filter(item => item.id === id)) {
    rmSync(join(dir, record.folder), { recursive: true, force: true })
  }
  index.extensions = index.extensions.filter(item => item.id !== id)
  // Keep a theme selected while its extension is disabled, but clear it when no
  // remaining installed extension supplies it (including duplicate theme labels).
  if (index.colorTheme && !index.extensions.some(record => {
    const read = readManifestFromFolder(join(dir, record.folder))
    return read.ok && read.manifest.contributes.themes.some(theme => theme.label === index.colorTheme)
  })) delete index.colorTheme
  saveIndex(index, dir)
}

export function setExtensionEnabled(id: string, enabled: boolean, dir: string = getExtensionsDir()): void {
  const index = loadIndex(dir)
  const record = index.extensions.find(item => item.id === id)
  if (!record) throw new Error(`The extension ${id} is not installed`)
  record.enabled = enabled
  saveIndex(index, dir)
}

export function setUserRegistryUrl(url: string | undefined, dir: string = getExtensionsDir()): void {
  const index = loadIndex(dir)
  if (url) index.registryUrl = url
  else delete index.registryUrl
  saveIndex(index, dir)
}

export function setEditorColorTheme(label: string | undefined, dir: string = getExtensionsDir()): void {
  const index = loadIndex(dir)
  if (label) index.colorTheme = label
  else delete index.colorTheme
  saveIndex(index, dir)
}

export function setExtensionConfiguration(key: string, value: unknown, dir: string = getExtensionsDir()): Record<string, unknown> {
  const index = loadIndex(dir)
  if (value === undefined) delete index.configuration[key]
  else index.configuration[key] = value
  saveIndex(index, dir)
  return index.configuration
}

/** Extension folders left behind (not in the index), e.g. by an interrupted install. */
export function cleanUpStrayFolders(dir: string = getExtensionsDir()): void {
  if (!existsSync(dir)) return
  const known = new Set(loadIndex(dir).extensions.map(item => item.folder))
  for (const name of readdirSync(dir)) {
    if (name === INDEX_FILE || known.has(name)) continue
    const path = join(dir, name)
    try {
      if (statSync(path).isDirectory()) rmSync(path, { recursive: true, force: true })
    } catch {
      // Leave it
    }
  }
}
