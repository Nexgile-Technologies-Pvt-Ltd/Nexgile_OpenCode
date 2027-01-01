/**
 * Where the program lies on this computer, and how another version takes its place.
 *
 *     <root>/versions/<version>/bin/nexgile      one folder for each version: this one, and the one before it for the way back
 *     <root>/current                             leads to the one that is used
 *     ~/.local/bin/nexgile                       leads into `current`; on Windows `<root>\current\bin` stands in the PATH instead
 *
 * `<root>` is ~/.local/share/nexgile, or %LOCALAPPDATA%\Programs\nexgile. The install scripts (scripts/install-terminal.sh and .ps1) and `nexgile update`
 * unpack a version into `versions/`, and then that version itself does the rest (`install`): so each one knows the place that it wants. Until
 * `current` leads to it nothing has changed, wherever the work is cut off.
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path'
import { readEndpoint } from '@nexgile/server-core/bootstrap/engine-endpoint'
import { installedLib } from '../engine/start'

/** How this program came to the computer. Only `own` (the install scripts, and npm's package, which uses them) can be replaced by the program; the others have their own way. */
export type Installed =
  | { kind: 'own'; root: string; version: string }
  | { kind: 'brew' | 'winget' | 'unpacked' | 'checkout' }

export function installedAs(lib: string | null = installedLib()): Installed {
  if (!lib) return { kind: 'checkout' }
  const folder = dirname(lib)
  const versions = dirname(folder)
  if (basename(versions) === 'versions' && isLink(join(dirname(versions), 'current'))) return { kind: 'own', root: dirname(versions), version: basename(folder) }
  const parts = lib.split(/[\\/]/)
  if (parts.includes('Caskroom')) return { kind: 'brew' }
  if (parts.includes('WinGet')) return { kind: 'winget' }
  return { kind: 'unpacked' }
}

/** Also true for a link that leads nowhere, and for a junction of Windows. */
function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

function target(link: string): string | null {
  try {
    return resolve(dirname(link), readlinkSync(link))
  } catch {
    return null
  }
}

/** Points a link somewhere else in one step, so that there is no moment without it. */
function pointTo(link: string, to: string, isWindows: boolean): void {
  const made = `${link}.${process.pid}`
  rmSync(made, { force: true, recursive: true })
  symlinkSync(to, made, isWindows ? 'junction' : undefined)
  if (isWindows && isLink(link)) {
    // Windows renames no folder over another one
    const old = `${link}.old.${process.pid}`
    renameSync(link, old)
    try {
      renameSync(made, link)
    } catch (error) {
      renameSync(old, link)
      throw error
    }
    unlinkSync(old)
  } else renameSync(made, link)
}

export interface Placed {
  version: string
  /** What was used until now, when there was something */
  before: string | null
  /** `other`: a file that is not ours has the name `nexgile` in that folder. It stays */
  link: 'made' | 'other' | null
  /** The folder of the link is one that the shell looks into */
  isOnPath: boolean
}

export interface PlaceOptions {
  /** The folder for the link to the program (not on Windows) */
  binDir?: string
  path?: string
  isWindows?: boolean
  /** A version that an engine still runs from */
  inUse?: string | null
}

/** Makes the version that `lib` belongs to the one that is used, and takes older ones away. */
export function install(lib: string, { binDir, path = process.env.PATH ?? '', isWindows = process.platform === 'win32', inUse = readEndpoint()?.version ?? null }: PlaceOptions = {}): Placed {
  const folder = dirname(realpathSync(lib))
  const versions = dirname(folder)
  if (basename(versions) !== 'versions') throw new Error(`This program lies in ${folder}, and not in a folder "versions": use the install script, or "nexgile update".`)
  const root = dirname(versions)
  const version = basename(folder)
  const current = join(root, 'current')
  const old = target(current)
  const before = old && dirname(old) === versions ? basename(old) : null
  if (before !== version) pointTo(current, isWindows ? folder : join('versions', version), isWindows)
  let link: Placed['link'] = null
  if (binDir) {
    mkdirSync(binDir, { recursive: true })
    const name = join(binDir, 'nexgile')
    const leads = target(name)
    const isOurs = leads === null ? !exists(name) : leads === join(current, 'bin', 'nexgile') || leads.startsWith(versions + sep)
    if (isOurs) pointTo(name, join(current, 'bin', 'nexgile'), false)
    link = isOurs ? 'made' : 'other'
  }
  tidy(versions, new Set([version, ...(before && before !== version ? [before] : others(versions, version)), ...(inUse ? [inUse] : [])]))
  return { version, before: before === version ? null : before, link, isOnPath: !!binDir && path.split(delimiter).some((one) => one !== '' && resolve(one) === resolve(binDir)) }
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** The same version once more: nothing says any longer which one was before it, so all of them stay. */
const others = (versions: string, version: string): string[] => readdirSync(versions).filter((name) => name !== version && !name.startsWith('.'))

/** Takes away the versions that are not in `kept`, and what a download that was cut off left. What cannot be deleted (Windows, while it runs) stays for the next time. */
function tidy(versions: string, kept: ReadonlySet<string>): void {
  for (const name of readdirSync(versions)) {
    if (kept.has(name)) continue
    try {
      rmSync(join(versions, name), { recursive: true, force: true })
    } catch { /* the next time */ }
  }
}

/** The versions on this computer that can be used without a download. */
export function versionsIn(root: string): string[] {
  try {
    return readdirSync(join(root, 'versions')).filter((name) => {
      try {
        return (JSON.parse(readFileSync(join(root, 'versions', name, 'lib', 'version.json'), 'utf8')) as { version?: unknown }).version === name
      } catch {
        return false
      }
    })
  } catch {
    return []
  }
}
