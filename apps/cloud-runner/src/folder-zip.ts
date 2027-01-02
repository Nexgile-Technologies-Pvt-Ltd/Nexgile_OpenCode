/**
 * A folder of the workspace as one .zip file, for a person who takes it home (LST, `file:exportFolder`).
 *
 * The file is never written to the volume, which may be full: its size is known before the first byte, because nothing in it is packed smaller, and the bytes
 * are made while they are sent (`TransferReadHandle`, from the first to the last). Each file is opened as the editor opens it, so nothing comes along that the
 * person may not open. Left out and named: `.git`, `node_modules`, links, and what is closed here.
 */
import type { FileHandle } from 'node:fs/promises'
import { lstat, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { crc32 } from 'node:zlib'
import { CodedError } from '@nexgile/shared/protocol'
import { WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_FOLDER_MAX_FILES } from '@nexgile/platform-client/schemas/file-transfers'
import type { TransferReadHandle } from './file-transfers'

/** Made again by a tool from what is in the folder, and by far the most files of a project. */
const LEFT_OUT: ReadonlySet<string> = new Set(['.git', 'node_modules'])
/** How many names of what was left out the page is told. */
const NAMES_TOLD = 5
/** A file up to this size is in memory once. Of a larger one the checksum is read first, and its bytes after that. */
const WHOLE_BYTES = 8 * 1024 * 1024
const CHUNK_BYTES = 1024 * 1024

interface Entry {
  /** Its name in the .zip file, in UTF-8 */
  name: Buffer
  /** Where it lies; null for a folder that is empty */
  path: string | null
  size: number
  mtimeMs: number
  isProgram: boolean
}

export interface PlannedZip {
  entries: Entry[]
  /** The size of the .zip file */
  sizeBytes: number
  /** Some names of what is not in it */
  left: string[]
}

const tooLarge = (reason: 'folder_too_large' | 'too_many_files', limit: number) => new CodedError('TRANSFER_TOO_LARGE', 'The folder holds more than a download may.', { reason, limit })
const changed = () => new CodedError('HANDLER_ERROR', 'A file changed while it was being sent; download the folder again.', { reason: 'file_changed' })

/** A name that Windows takes as well: without the characters it refuses, a dot or a space at the end, and the names of its devices. */
export function nameInZip(name: string): string {
  // eslint-disable-next-line no-control-regex -- exactly these are refused
  const plain = name.replace(/[<>:"|?*\\\u0000-\u001f]/g, '_').replace(/[. ]$/, '_')
  return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(plain) ? `_${plain}` : plain
}

/** The name, or the next free one: on Windows and macOS `Plan.md` and `plan.md` are one file. */
function freeName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.')
  const [stem, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  let free = name
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${stem} (${n})${ending}`
  taken.add(free.toLowerCase())
  return free
}

const LOCAL_BYTES = 30
const CENTRAL_BYTES = 46
const END_BYTES = 22
/** The time of the last change in UTC (`UT`): the older field has no time zone */
const TIME_BYTES = 9
const sizeOf = (entry: Entry) => LOCAL_BYTES + CENTRAL_BYTES + 2 * (entry.name.length + TIME_BYTES) + entry.size

/** What goes into the .zip file of a folder. `open` refuses what the person may not open. */
export async function planZip(folder: string, open: (path: string) => Promise<FileHandle>): Promise<PlannedZip> {
  const entries: Entry[] = []
  const left: string[] = []
  let sizeBytes = END_BYTES
  const leave = (name: string) => {
    if (left.length < NAMES_TOLD && !left.includes(name)) left.push(name)
  }
  const add = (entry: Entry) => {
    entries.push(entry)
    sizeBytes += sizeOf(entry)
    if (entries.length > WORKSPACE_FOLDER_MAX_FILES) throw tooLarge('too_many_files', WORKSPACE_FOLDER_MAX_FILES)
    if (sizeBytes > WORKSPACE_DOWNLOAD_MAX_BYTES) throw tooLarge('folder_too_large', WORKSPACE_DOWNLOAD_MAX_BYTES)
  }
  const walk = async (at: string, inZip: string): Promise<void> => {
    const found = (await readdir(at, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))
    const taken = new Set<string>()
    let isEmpty = true
    for (const one of found) {
      const path = join(at, one.name)
      if (LEFT_OUT.has(one.name) || !(one.isFile() || one.isDirectory())) {
        leave(one.name)
        continue
      }
      const name = inZip + freeName(nameInZip(one.name), taken)
      if (one.isDirectory()) {
        await walk(path, `${name}/`)
      } else {
        const file = await open(path).catch(() => null)
        if (!file) {
          leave(one.name)
          continue
        }
        try {
          const { size, mtimeMs, mode } = await file.stat()
          add({ name: Buffer.from(name), path, size, mtimeMs, isProgram: (mode & 0o100) !== 0 })
        } finally {
          await file.close()
        }
      }
      isEmpty = false
    }
    if (isEmpty) add({ name: Buffer.from(inZip), path: null, size: 0, mtimeMs: (await lstat(at)).mtimeMs, isProgram: false })
  }
  await walk(folder, `${nameInZip(basename(folder))}/`)
  return { entries, sizeBytes, left }
}

/** The fields that the start of a file and its line in the list at the end have in common. */
function about(entry: Entry, crc: number): Buffer {
  const at = new Date(Math.max(entry.mtimeMs, Date.UTC(1980, 0, 1)))
  const fields = Buffer.alloc(26)
  fields.writeUInt16LE(20, 0)
  // names are UTF-8
  fields.writeUInt16LE(0x0800, 2)
  fields.writeUInt16LE((at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1), 6)
  fields.writeUInt16LE(((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(), 8)
  fields.writeUInt32LE(crc, 10)
  fields.writeUInt32LE(entry.size, 14)
  fields.writeUInt32LE(entry.size, 18)
  fields.writeUInt16LE(entry.name.length, 22)
  fields.writeUInt16LE(TIME_BYTES, 24)
  return fields
}

function changedAt(entry: Entry): Buffer {
  const field = Buffer.alloc(TIME_BYTES)
  field.writeUInt16LE(0x5455, 0)
  field.writeUInt16LE(5, 2)
  field.writeUInt8(1, 4)
  field.writeInt32LE(Math.floor(entry.mtimeMs / 1000), 5)
  return field
}

function startOf(entry: Entry, crc: number): Buffer {
  const sign = Buffer.alloc(4)
  sign.writeUInt32LE(0x04034b50, 0)
  return Buffer.concat([sign, about(entry, crc), entry.name, changedAt(entry)])
}

function lineOf(entry: Entry, crc: number, offset: number): Buffer {
  const start = Buffer.alloc(6)
  start.writeUInt32LE(0x02014b50, 0)
  // made on Unix, so that a program stays one
  start.writeUInt16LE((3 << 8) | 20, 4)
  const end = Buffer.alloc(14)
  const mode = entry.path === null ? 0o40755 : entry.isProgram ? 0o100755 : 0o100644
  end.writeUInt32LE(((mode << 16) | (entry.path === null ? 0x10 : 0)) >>> 0, 6)
  end.writeUInt32LE(offset, 10)
  return Buffer.concat([start, about(entry, crc), end, entry.name, changedAt(entry)])
}

/** The first `size` bytes of a file, piece by piece: one that grows meanwhile, as a log does, is taken as it was. */
async function* bytesOf(file: FileHandle, size: number): AsyncGenerator<Buffer> {
  const chunk = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size))
  for (let at = 0; at < size;) {
    const { bytesRead } = await file.read(chunk, 0, Math.min(chunk.length, size - at), at)
    if (bytesRead === 0) throw changed()
    at += bytesRead
    yield chunk.subarray(0, bytesRead)
  }
}

async function* bytesOfZip({ entries, sizeBytes }: PlannedZip, open: (path: string) => Promise<FileHandle>): AsyncGenerator<Buffer> {
  const lines: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    let crc = 0
    if (entry.path === null) {
      yield startOf(entry, crc)
    } else {
      const file = await open(entry.path).catch(() => { throw changed() })
      try {
        if (entry.size <= WHOLE_BYTES) {
          const parts: Buffer[] = []
          for await (const part of bytesOf(file, entry.size)) parts.push(Buffer.from(part))
          const whole = Buffer.concat(parts)
          crc = crc32(whole)
          yield startOf(entry, crc)
          yield whole
        } else {
          for await (const part of bytesOf(file, entry.size)) crc = crc32(part, crc)
          yield startOf(entry, crc)
          let sent = 0
          for await (const part of bytesOf(file, entry.size)) {
            sent = crc32(part, sent)
            yield part
          }
          if (sent !== crc) throw changed()
        }
      } finally {
        await file.close()
      }
    }
    lines.push(lineOf(entry, crc, offset))
    offset += LOCAL_BYTES + entry.name.length + TIME_BYTES + entry.size
  }
  const end = Buffer.alloc(END_BYTES)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(lines.length, 8)
  end.writeUInt16LE(lines.length, 10)
  end.writeUInt32LE(sizeBytes - END_BYTES - offset, 12)
  end.writeUInt32LE(offset, 16)
  yield Buffer.concat([...lines, end])
}

/** The .zip file as a transfer reads a file: from its first byte to its last. */
export function readZip(zip: PlannedZip, open: (path: string) => Promise<FileHandle>): TransferReadHandle {
  const source = bytesOfZip(zip, open)
  let rest: Uint8Array = new Uint8Array(0)
  let at = 0
  return {
    async read(into, length, position) {
      if (position !== at) throw new Error('A .zip file is made from its start to its end')
      let done = 0
      while (done < length) {
        if (rest.length === 0) {
          const next = await source.next()
          if (next.done) break
          rest = next.value
          continue
        }
        const taken = rest.subarray(0, length - done)
        into.set(taken, done)
        done += taken.length
        rest = rest.subarray(taken.length)
      }
      at += done
      return done
    },
    size: async () => zip.sizeBytes,
    close: async () => { await source.return(undefined) },
  }
}
