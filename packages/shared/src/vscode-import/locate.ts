/**
 * Where VS Code (and its Insiders and VSCodium builds) keep a user's settings, keybindings and
 * extensions on each platform, including portable installs and VS Code profiles.
 *
 * `vscodeSourceCandidates` is pure (paths only); `findVsCodeSources` checks the disk.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { join, posix, win32 } from 'path'
import { stripJsonComments } from '../keybindings/format.ts'

export type VsCodeProduct = 'code' | 'code-insiders' | 'vscodium' | 'portable' | 'custom'

/** One place to import from: a VS Code user folder (default profile or a named profile). */
export interface VsCodeSource {
  /** Stable id for the UI: product, plus the profile folder for named profiles. */
  id: string
  product: VsCodeProduct
  /** "Visual Studio Code", "Visual Studio Code - Insiders", "VSCodium", ... */
  productName: string
  /** Profile name for a named VS Code profile; undefined for the default profile. */
  profileName?: string
  /** The folder with settings.json and keybindings.json. */
  userDir: string
  /** The folder with installed extensions (shared by all profiles), when there is one. */
  extensionsDir?: string
}

export interface VsCodeSourceStatus extends VsCodeSource {
  hasSettings: boolean
  hasKeybindings: boolean
  /** Number of installed extensions found in extensionsDir. */
  extensionCount: number
}

interface ProductInfo {
  product: Exclude<VsCodeProduct, 'portable' | 'custom'>
  productName: string
  /** Folder name under the OS app-data folder. */
  dataFolder: string
  /** Folder under the home folder holding `extensions`. */
  dotFolder: string
}

const PRODUCTS: ProductInfo[] = [
  { product: 'code', productName: 'Visual Studio Code', dataFolder: 'Code', dotFolder: '.vscode' },
  { product: 'code-insiders', productName: 'Visual Studio Code - Insiders', dataFolder: 'Code - Insiders', dotFolder: '.vscode-insiders' },
  { product: 'vscodium', productName: 'VSCodium', dataFolder: 'VSCodium', dotFolder: '.vscode-oss' },
]

export interface LocateOptions {
  platform: NodeJS.Platform
  home: string
  env: Record<string, string | undefined>
}

/** Path rules of the platform the folders are for, not of the machine running this code. */
function pathFor(platform: NodeJS.Platform): typeof posix {
  return platform === 'win32' ? win32 : posix
}

/** The OS app-data folder VS Code keeps its `<Product>/User` folder in. */
function appDataDir({ platform, home, env }: LocateOptions): string {
  const { join } = pathFor(platform)
  if (platform === 'darwin') return join(home, 'Library', 'Application Support')
  if (platform === 'win32') return env.APPDATA || join(home, 'AppData', 'Roaming')
  return env.XDG_CONFIG_HOME || join(home, '.config')
}

/** Default-profile user folders for every known product, whether or not they exist. */
export function vscodeSourceCandidates(options: LocateOptions): VsCodeSource[] {
  const { join } = pathFor(options.platform)
  const base = appDataDir(options)
  const sources: VsCodeSource[] = []
  // Portable mode (VSCODE_PORTABLE points at the install's data folder)
  const portable = options.env.VSCODE_PORTABLE
  if (portable) {
    sources.push({
      id: 'portable',
      product: 'portable',
      productName: 'Visual Studio Code (portable)',
      userDir: join(portable, 'user-data', 'User'),
      extensionsDir: join(portable, 'extensions'),
    })
  }
  for (const info of PRODUCTS) {
    sources.push({
      id: info.product,
      product: info.product,
      productName: info.productName,
      userDir: join(base, info.dataFolder, 'User'),
      extensionsDir: join(options.home, info.dotFolder, 'extensions'),
    })
  }
  return sources
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(stripJsonComments(readFileSync(path, 'utf-8').replace(/^﻿/, '')))
  } catch {
    return null
  }
}

/**
 * Named profiles of a VS Code install, from User/globalStorage/storage.json
 * ("userDataProfiles": [{ "location": "-1a2b3c", "name": "Python" }]).
 */
export function readVsCodeProfiles(userDir: string): Array<{ name: string; userDir: string }> {
  const storage = readJson(join(userDir, 'globalStorage', 'storage.json')) as { userDataProfiles?: unknown } | null
  const profiles = Array.isArray(storage?.userDataProfiles) ? storage.userDataProfiles : []
  const out: Array<{ name: string; userDir: string }> = []
  for (const profile of profiles) {
    const { location, name } = (profile ?? {}) as { location?: unknown; name?: unknown }
    if (typeof location !== 'string' || typeof name !== 'string' || !location || location.includes('..')) continue
    const dir = join(userDir, 'profiles', location)
    if (existsSync(dir)) out.push({ name, userDir: dir })
  }
  return out
}

/** Installed extension folders in an extensions dir (skipping VS Code's bookkeeping files). */
export function listExtensionFolders(extensionsDir: string | undefined): string[] {
  if (!extensionsDir || !existsSync(extensionsDir)) return []
  try {
    return readdirSync(extensionsDir).filter((name) => {
      if (name.startsWith('.')) return false
      try {
        return statSync(join(extensionsDir, name)).isDirectory() && existsSync(join(extensionsDir, name, 'package.json'))
      } catch {
        return false
      }
    })
  } catch {
    return []
  }
}

export function describeSource(source: VsCodeSource): VsCodeSourceStatus {
  return {
    ...source,
    hasSettings: existsSync(join(source.userDir, 'settings.json')),
    hasKeybindings: existsSync(join(source.userDir, 'keybindings.json')),
    extensionCount: listExtensionFolders(source.extensionsDir).length,
  }
}

/** VS Code installs (and their named profiles) found on this machine, with what each one has. */
export function findVsCodeSources(options: LocateOptions): VsCodeSourceStatus[] {
  const found: VsCodeSourceStatus[] = []
  for (const candidate of vscodeSourceCandidates(options)) {
    if (!existsSync(candidate.userDir)) continue
    const status = describeSource(candidate)
    if (status.hasSettings || status.hasKeybindings || status.extensionCount > 0) found.push(status)
    for (const profile of readVsCodeProfiles(candidate.userDir)) {
      found.push(describeSource({
        ...candidate,
        id: `${candidate.id}:${profile.userDir.split(/[\\/]/).pop()}`,
        profileName: profile.name,
        userDir: profile.userDir,
      }))
    }
  }
  return found
}

/** A user-chosen folder: either a VS Code `User` folder or a product folder that contains one. */
export function customSource(folder: string): VsCodeSourceStatus {
  const userDir = existsSync(join(folder, 'User', 'settings.json')) || existsSync(join(folder, 'User', 'keybindings.json'))
    ? join(folder, 'User')
    : folder
  return describeSource({ id: 'custom', product: 'custom', productName: 'VS Code folder', userDir })
}
