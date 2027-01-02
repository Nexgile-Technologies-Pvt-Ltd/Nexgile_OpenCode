/**
 * What the program writes so that `ssh`, and every editor that uses it, finds a workspace (CLI-4, docs/cloud/ssh.md):
 *
 *     ~/.ssh/nexgile/key, key.pub     the key of this computer. By itself it opens nothing: each connection asks the platform for the right to use it once
 *     ~/.ssh/nexgile/config           a name for each workspace, and how to get there
 *     ~/.ssh/nexgile/known_hosts      the keys by which the workspaces are known again; the platform tells them with each connection
 *     ~/.ssh/config                   one line more, at its top, which reads the file above
 *
 * The words of `~/.ssh/config` stay as they are. Each file is replaced in one step, so that an `ssh` that reads it at that moment sees the old one or the new one.
 */
import { createPrivateKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { exactTunnelHost } from '@nexgile/platform-client'
import { overwriteFileSync } from '@nexgile/shared/utils/overwrite'
import { FailedError } from '../exit-codes'
import type { Launch } from '../engine/start'
import { installedAs } from '../update/place'
import { type CloudPlace, HOST_END } from './place'

/** Who one is in a workspace. */
export const SSH_USER = 'nexgile'

export interface SshPlace {
  /** `~/.ssh` */
  folder: string
  isWindows?: boolean
}

export const sshPlace = (home = homedir()): SshPlace => ({ folder: join(home, '.ssh') })
const own = ({ folder }: SshPlace, name: string): string => join(folder, 'nexgile', name)
export const sshConfigFile = (at: SshPlace): string => own(at, 'config')
export const ownKeyFile = (at: SshPlace): string => own(at, 'key')

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function makeFolder(at: SshPlace): void {
  for (const path of [at.folder, join(at.folder, 'nexgile')]) {
    try {
      mkdirSync(path, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new FailedError(`The folder ${path} cannot be made: ${why(error)}`)
    }
  }
}

function replaceFile(path: string, text: string, mode: number): void {
  const fresh = `${path}.${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeFileSync(fresh, text, { mode, flag: 'wx' })
    // Windows refuses while another program reads the old one
    for (let attempt = 1; ; attempt++) {
      try {
        renameSync(fresh, path)
        return
      } catch (error) {
        if (attempt === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '') || process.platform !== 'win32') throw error
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
      }
    }
  } catch (error) {
    rmSync(fresh, { force: true })
    throw new FailedError(`${path} cannot be written: ${why(error)}`)
  }
}

const readOr = (path: string, or: string): string => {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return or
    throw new FailedError(`${path} cannot be read: ${why(error)}`)
  }
}

// ---- the key ----

const sshString = (bytes: Buffer | string): Buffer => {
  const data = Buffer.from(bytes as string)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  return Buffer.concat([length, data])
}

/** A new pair, as `ssh-keygen -t ed25519` writes it, without a password. */
export function makeKey(): { secret: string; open: string } {
  const jwk = createPrivateKey(generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })).export({ format: 'jwk' })
  const [seed, shown] = [Buffer.from(jwk.d!, 'base64url'), Buffer.from(jwk.x!, 'base64url')]
  const blob = Buffer.concat([sshString('ssh-ed25519'), sshString(shown)])
  const check = randomBytes(4)
  let inner = Buffer.concat([check, check, sshString('ssh-ed25519'), sshString(shown), sshString(Buffer.concat([seed, shown])), sshString('nexgile')])
  const fill = (8 - (inner.length % 8)) % 8
  inner = Buffer.concat([inner, Buffer.from(Array.from({ length: fill }, (_, i) => i + 1))])
  const all = Buffer.concat([Buffer.from('openssh-key-v1\0'), sshString('none'), sshString('none'), sshString(''), Buffer.from([0, 0, 0, 1]), sshString(blob), sshString(inner)])
  const lines = all.toString('base64').match(/.{1,70}/g)!
  return { secret: `-----BEGIN OPENSSH PRIVATE KEY-----\n${lines.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`, open: `ssh-ed25519 ${blob.toString('base64')} nexgile\n` }
}

/** The key of this computer, which is made when there is none. Its public half. */
export function keyOfComputer(at: SshPlace): string {
  const [file, shown] = [ownKeyFile(at), `${ownKeyFile(at)}.pub`]
  makeFolder(at)
  const known = existsSync(file) ? readOr(shown, '').trim() : ''
  if (known) return known
  const { secret, open } = makeKey()
  // the public half last: whoever finds it finds the other one, too
  replaceFile(file, secret, 0o600)
  replaceFile(shown, open, 0o644)
  return open.trim()
}

/** The public half of a key of the person's own: the file itself, or the `.pub` beside it. */
export function ownKey(file: string): { file: string; open: string } {
  const shown = file.endsWith('.pub') ? file : `${file}.pub`
  if (!existsSync(shown)) throw new FailedError(`There is no ${shown}. Name the file of an SSH key whose public half lies beside it, as ssh-keygen writes it.`)
  const open = readOr(shown, '').trim()
  // the key may live in an agent or on a stick: then there is the public half alone, and ssh asks for the other one by it
  return { file: existsSync(shown.slice(0, -4)) ? shown.slice(0, -4) : shown, open }
}

// ---- how ssh starts the program ----

/** The program as it is found after an update, too. */
export function programHere(installed = installedAs()): Pick<Launch, 'command' | 'args'> {
  if (installed.kind === 'own') return { command: join(installed.root, 'current', 'bin', process.platform === 'win32' ? 'nexgile.exe' : 'nexgile'), args: [] }
  if (installed.kind === 'checkout') return { command: process.execPath, args: ['run', join(import.meta.dir, '..', 'main.ts')] }
  return { command: process.execPath, args: [] }
}

/** For a line of `ssh_config`: a shell reads it, `cmd` on Windows, and `%` is a sign of ssh's own. */
function shellWord(word: string, isWindows: boolean): string {
  const plain = word.replaceAll('%', '%%')
  if (/^[\w@+=:,./-]+$/.test(plain)) return plain
  return isWindows ? `"${plain}"` : `'${plain.replaceAll("'", "'\\''")}'`
}

/** A path in a line of `ssh_config`: in quotes, with the slashes that ssh takes on every system. */
const pathWord = (path: string, isWindows: boolean): string => `"${(isWindows ? path.replaceAll('\\', '/') : path).replaceAll('%', '%%')}"`

export interface SshWish {
  places: CloudPlace[]
  /** A key of the person's own instead of the one of the program. */
  key?: string
  program?: Pick<Launch, 'command' | 'args'>
}

export function configText(at: SshPlace, { places, key, program = programHere() }: SshWish): string {
  const isWindows = at.isWindows ?? process.platform === 'win32'
  const start = [program.command, ...program.args].map((word) => shellWord(word, isWindows)).join(' ')
  const identity = key ?? ownKeyFile(at)
  return [
    '# Written by nexgile: nexgile cloud ssh-config writes it anew, and nexgile cloud ssh-config --remove takes it away.',
    '# What you change here is lost. Your own words for these names belong into ~/.ssh/config, above the line that reads this file.',
    ...places.flatMap((place) => {
      // the ids and not the name: nothing that somebody else chose stands in a line that a shell reads
      const way = `  ProxyCommand ${start} cloud ssh-line ${place.orgId}/${place.id}/${place.host}${key === undefined ? '' : ` --identity ${shellWord(key, isWindows)}`}`
      const exact = exactTunnelHost(place)
      return [
        '', `# ${place.name.replace(/[\r\n]+/g, ' ')} (${place.organisation.replace(/[\r\n]+/g, ' ')})`, `Host ${place.host}${HOST_END}`, way,
        // the name that the web app knows, which cannot see whether another workspace is called the same; `Match`: editors list only what stands behind `Host`
        ...(exact === place.host ? [] : [`Match originalhost ${exact}${HOST_END}`, `  HostKeyAlias ${place.host}${HOST_END}`, way]),
      ]
    }),
    '', `Host *${HOST_END}`,
    `  User ${SSH_USER}`,
    `  IdentityFile ${pathWord(identity, isWindows)}`,
    '  IdentitiesOnly yes',
    `  UserKnownHostsFile ${pathWord(own(at, 'known_hosts'), isWindows)}`,
    '  StrictHostKeyChecking yes',
    '  CheckHostIP no',
    '  ServerAliveInterval 15',
    '  ServerAliveCountMax 4',
    '',
  ].join('\n')
}

/** Writes the program's own file. True when something in it is new. */
export function writeConfig(at: SshPlace, wish: SshWish): boolean {
  makeFolder(at)
  const text = configText(at, wish)
  if (readOr(sshConfigFile(at), '') === text) return false
  replaceFile(sshConfigFile(at), text, 0o600)
  return true
}

/** The names for which the program's file has a way. */
export const hostsIn = (at: SshPlace): string[] => [...readOr(sshConfigFile(at), '').matchAll(/^Host ([a-z0-9-]+\.nexgile)$/gm)].map(([, host]) => host!)
/** The key that the file was written with, when it was one of the person's own. */
export const keyIn = (at: SshPlace): string | undefined => {
  const line = /^ {2}IdentityFile "(.+)"$/m.exec(readOr(sshConfigFile(at), ''))?.[1]?.replaceAll('%%', '%')
  return line === undefined || line.replaceAll('\\', '/') === ownKeyFile(at).replaceAll('\\', '/') ? undefined : line
}

// ---- the person's own file ----

const BEGIN = '# >>> nexgile'
const END = '# <<< nexgile'
const BLOCK = new RegExp(`^${BEGIN}[^\\n]*\\n(?:[^\\n]*\\n)??${END}[^\\n]*(?:\\n|$)(?:\\r?\\n)?`, 'm')
const block = (eol: string): string => [`${BEGIN}: the workspaces of Nexgile Cloud (nexgile cloud ssh-config --remove takes this away)`, 'Include nexgile/config', END, '', ''].join(eol)

/** The file itself when it is a link, as people have who keep their settings in Git. */
function realFile(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

function changePersonsFile(at: SshPlace, change: (text: string) => string): boolean {
  const path = realFile(join(at.folder, 'config'))
  const before = readOr(path, '')
  // the mark at the start of a file that an editor of Windows wrote stays its first sign
  const mark = before.startsWith('\ufeff') ? '\ufeff' : ''
  const after = mark + change(before.slice(mark.length))
  if (after === before) return false
  const mode = existsSync(path) ? statSync(path).mode & 0o777 : 0o600
  try {
    replaceFile(path, after, mode)
    if (process.platform !== 'win32') chmodSync(path, mode)
  } catch (error) {
    // a folder in which nobody may make a file, with a file that may be written; on a full disk it stays as it was
    try {
      overwriteFileSync(path, after)
    } catch {
      throw new FailedError(`${why(error)}\nAdd this line at its top yourself: Include nexgile/config`)
    }
  }
  return true
}

/** One line at the top of `~/.ssh/config`: below a `Host` it would count for that one alone. True when it was not there. */
export function include(at: SshPlace): boolean {
  makeFolder(at)
  return changePersonsFile(at, (text) => {
    const rest = text.replace(BLOCK, '')
    const eol = /\r\n/.test(text) ? '\r\n' : '\n'
    return block(eol) + rest
  })
}

export const isIncluded = (at: SshPlace): boolean => BLOCK.test(readOr(join(at.folder, 'config'), '').replace(/^\ufeff/, ''))

/** Takes away what the program wrote. True when there was something. */
export function removeAll(at: SshPlace): boolean {
  const hadLine = existsSync(join(at.folder, 'config')) && changePersonsFile(at, (text) => text.replace(BLOCK, ''))
  const folder = join(at.folder, 'nexgile')
  const hadFolder = existsSync(folder)
  rmSync(folder, { recursive: true, force: true })
  return hadLine || hadFolder
}

// ---- the keys of the workspaces ----

const LOCK_MS = 5_000

/** The key that the platform tells for this workspace, before ssh asks for it. It replaces the one of before: the line comes from the platform, and nobody else is on it. */
export async function knowHost(at: SshPlace, host: string, hostKey: string): Promise<void> {
  if (!/^[a-z0-9@.-]+ [A-Za-z0-9+/=]+$/.test(hostKey)) throw new FailedError('The workspace sent no key by which it can be known.')
  const file = own(at, 'known_hosts')
  const entry = `${host} ${hostKey}`
  if (readOr(file, '').split('\n').includes(entry)) return
  makeFolder(at)
  // two connections to two new workspaces at the same moment
  const lock = `${file}.lock`
  for (let began = Date.now(); ;) {
    try {
      mkdirSync(lock)
      break
    } catch {
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now())
      if (age > LOCK_MS || Date.now() - began > 2 * LOCK_MS) rmSync(lock, { recursive: true, force: true })
      await new Promise((done) => { setTimeout(done, 20) })
    }
  }
  try {
    const lines = readOr(file, '').split('\n').filter((line) => line && !line.startsWith(`${host} `))
    replaceFile(file, `${[...lines, entry].join('\n')}\n`, 0o600)
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

