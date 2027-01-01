/**
 * MCH-10 (#2335): the graphics card of a workspace of the size `gpu`, made ready for its commands (`@nexgile/shared/sandbox/graphics` says how they get it).
 *
 * Whoever makes the container puts the card's devices in /dev and mounts the libraries and programs of its driver among the files of /usr: the toolkit of the
 * card's maker on a computer, a folder in a Kubernetes cluster of a cloud. It would tell the loader of them in /etc, too, which is read-only here, and commands may
 * have a /usr of their own. So this links what is mounted there by the names under which programs ask for it. Which files that are differs with each driver, and
 * the runner needs to know none of them.
 */
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { basename, join } from 'node:path'
import { CARD_FOLDER, CARD_LINKS, devicesOfCard, SANDBOX_CARD_ENV } from '@nexgile/shared/sandbox/graphics'
import { IMAGE_SYSTEM_FOLDER } from '@nexgile/shared/sandbox/system-tree'

/** Set by the platform for a workspace of that size (platform-api's runners/env.ts). */
const CARD_ENV = 'NEXGILE_GRAPHICS_CARD'

export interface WorkspaceCard {
  devices: string[]
  /** How many libraries and programs of the driver there are. */
  files: number
}

/** The name in a library by which the loader knows it (its SONAME); null: it is none for this computer. */
export function sonameOf(path: string): string | null {
  let file: number
  try {
    file = openSync(path, 'r')
  } catch {
    return null
  }
  const at = (offset: number, length: number): Buffer => {
    const bytes = Buffer.alloc(length)
    return bytes.subarray(0, readSync(file, bytes, 0, length, offset))
  }
  try {
    const head = at(0, 64)
    // 64 bits, little-endian, a shared library
    if (head.length < 64 || head.readUInt32BE(0) !== 0x7f454c46 || head[4] !== 2 || head[5] !== 1 || head.readUInt16LE(16) !== 3) return null
    const size = head.readUInt16LE(54)
    const table = at(Number(head.readBigUInt64LE(32)), size * head.readUInt16LE(56))
    const segments = Array.from({ length: Math.floor(table.length / size) }, (_, i) => {
      const s = table.subarray(i * size)
      return { type: s.readUInt32LE(0), offset: Number(s.readBigUInt64LE(8)), address: Number(s.readBigUInt64LE(16)), bytes: Number(s.readBigUInt64LE(32)) }
    })
    const dynamic = segments.find((s) => s.type === 2)
    if (!dynamic) return null
    const entries = at(dynamic.offset, Math.min(dynamic.bytes, 65_536))
    let [name, strings] = [-1, -1]
    for (let i = 0; i + 16 <= entries.length; i += 16) {
      const tag = Number(entries.readBigInt64LE(i))
      if (tag === 0) break
      if (tag === 14) name = Number(entries.readBigUInt64LE(i + 8))
      if (tag === 5) strings = Number(entries.readBigUInt64LE(i + 8))
    }
    const text = segments.find((s) => s.type === 1 && s.address <= strings && strings < s.address + s.bytes)
    if (name < 0 || !text) return basename(path)
    const found = at(strings - text.address + text.offset + name, 256)
    const soname = found.subarray(0, found.indexOf(0)).toString('latin1')
    return /^[\w.+-]+$/.test(soname) ? soname : basename(path)
  } catch {
    return null
  } finally {
    closeSync(file)
  }
}

/** What is mounted below /usr: files, and those of a folder in its own bin, lib and lib64. */
export function mountedFiles(mountinfo: string, below = '/usr/'): string[] {
  const files: string[] = []
  const list = (folder: string) => {
    try {
      return readdirSync(folder, { withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => join(folder, e.name))
    } catch {
      return []
    }
  }
  for (const line of mountinfo.split('\n')) {
    const path = line.split(' ')[4]?.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 8)))
    if (!path?.startsWith(below)) continue
    try {
      if (statSync(path).isDirectory()) files.push(...['', 'bin', 'lib', 'lib64'].flatMap((name) => list(join(path, name))))
      else files.push(path)
    } catch {
      // mounted over by another one
    }
  }
  return [...new Set(files)].sort()
}

/** Before the first command. Null: this workspace has no card. */
export function prepareCard(env: NodeJS.ProcessEnv, o: { dev?: string; mountinfo?: string; below?: string; folder?: string } = {}): WorkspaceCard | null {
  const folder = o.folder ?? CARD_FOLDER
  rmSync(folder, { recursive: true, force: true })
  delete env[SANDBOX_CARD_ENV]
  if (env[CARD_ENV] !== '1') return null
  const card: WorkspaceCard = { devices: devicesOfCard(o.dev), files: 0 }
  for (const links of CARD_LINKS) for (const kind of ['lib', 'bin']) mkdirSync(join(folder, links, kind), { recursive: true, mode: 0o755 })
  const link = (kind: 'lib' | 'bin', name: string, path: string) => {
    for (const links of CARD_LINKS) {
      try {
        symlinkSync(links === 'workspace' ? `${IMAGE_SYSTEM_FOLDER}${path}` : path, join(folder, links, kind, name))
      } catch {
        // the first of that name
      }
    }
  }
  for (const path of mountedFiles(o.mountinfo ?? readFileSync('/proc/self/mountinfo', 'utf8'), o.below)) {
    const name = basename(path)
    if (/\.so(?:\.|$)/.test(name)) {
      const soname = sonameOf(path)
      if (soname === null) continue
      // some programs ask for it without a version
      for (const as of new Set([name, soname, `${name.split('.so')[0]}.so`])) link('lib', as, path)
      card.files++
    } else if (/\/s?bin\/[^/]+$/.test(path) && statSync(path).mode & 0o111) {
      link('bin', name, path)
      card.files++
    }
  }
  env[SANDBOX_CARD_ENV] = card.devices.join(':')
  return card
}
