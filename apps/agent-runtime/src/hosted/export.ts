/**
 * Everything that a customer takes along from a hosted Runtime (RDY-6, docs/agents/hosted-runtime.md): one `tar` file with the database, the files and the settings, in the form that a Runtime
 * of their own reads. The keys that read what is encrypted in it are not in it: the platform gives them to an Owner apart.
 *
 * It is made as it is written, so it needs no room on the volume. The size of the database is known only at its end, so it is in it in pieces, which `cat` puts together.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { markForACopy } from '@nexgile/agent-runtime/recovery'
import { MAKING_FOLDER } from '@nexgile/agent-runtime/store'
import type { Bucket } from './bucket.ts'
import { inParts } from './bucket.ts'

const BLOCK = 512
const PIECE_BYTES = 8 * 1024 * 1024
/** In this form the settings name what the owner of the export has to fill in. */
export const EXPORT_KEYS = 'NEXGILE_AGENTS_ENCRYPTION_KEY'

export interface ExportOf {
  /** The programs of PostgreSQL. Without the folder they are looked for on the usual path. */
  bin: string
  ownerUrl: string
  files: { list(): AsyncIterable<{ path: string; read(): Promise<Uint8Array> }> }
  settings: string
  /** The names of the secrets that the settings name; their values are not in it. */
  secrets: readonly string[]
  version: string
  at: Date
}

/** What came out in the end. */
export interface ExportSum {
  bytes: number
  files: number
  sha256: string
}

const text = new TextEncoder()
const octal = (value: number, digits: number): string => (value < 8 ** digits ? value.toString(8).padStart(digits, '0') : '')

function header(path: string, size: number, at: Date, type = '0'): Uint8Array {
  const block = new Uint8Array(BLOCK)
  const put = (value: string, from: number) => block.set(text.encode(value), from)
  put(path, 0)
  put(`${octal(0o600, 7)}\0`, 100)
  put(`${octal(0, 7)}\0`, 108)
  put(`${octal(0, 7)}\0`, 116)
  put(`${octal(size, 11)}\0`, 124)
  put(`${octal(Math.floor(at.getTime() / 1000), 11)}\0`, 136)
  put('        ', 148)
  put(type, 156)
  put('ustar\u000000', 257)
  put(`${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148)
  return block
}
const padded = (bytes: Uint8Array): Uint8Array[] => [bytes, new Uint8Array((BLOCK - (bytes.byteLength % BLOCK)) % BLOCK)]

/** One file of the archive. A path that does not fit into the header stands in a block before it (`path=` of POSIX 2001), which every `tar` reads. */
function entry(path: string, bytes: Uint8Array, at: Date): Uint8Array[] {
  const name = text.encode(path)
  if (name.byteLength <= 100) return [header(path, bytes.byteLength, at), ...padded(bytes)]
  const line = (length: number): string => `${length} path=${path}\n`
  let length = name.byteLength + 7
  while (text.encode(line(length)).byteLength !== length) length = text.encode(line(length)).byteLength
  return [header('PaxHeader', length, at, 'x'), ...padded(text.encode(line(length))), header(path.slice(-90).replace(/[^\x21-\x7e]/g, '_'), bytes.byteLength, at), ...padded(bytes)]
}

async function* dumpOf({ bin, ownerUrl }: ExportOf): AsyncGenerator<Uint8Array> {
  const url = new URL(ownerUrl)
  const password = decodeURIComponent(url.password)
  url.password = ''
  const program = join(bin, 'pg_dump')
  // as docs/agents/restore.md says it: PostgreSQL shows a login only the rows of the area that it names, and `*` names all
  const child = Bun.spawn([existsSync(program) ? program : 'pg_dump', '--enable-row-security', '--format', 'custom', '--dbname', url.toString()], {
    stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH ?? '', LANG: 'C.UTF-8', PGPASSWORD: password, PGOPTIONS: '-c agent_runtime.area_id=*' },
  })
  const said = new Response(child.stderr).text()
  try {
    yield* child.stdout as unknown as AsyncIterable<Uint8Array>
    const code = await child.exited
    // what it says can name a table, and never a value
    if (code !== 0) throw new Error(`pg_dump ended with ${code}: ${(await said).split('\n')[0]?.slice(0, 300)}`)
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL')
  }
}

const README = (of: ExportOf, pieces: number): string => `Export of a Runtime hosted by Nexgile
Made ${of.at.toISOString()}, version ${of.version} of the Runtime.

database/    the database, as pg_dump writes it, in ${pieces} piece${pieces === 1 ? '' : 's'}
objects/     the files, for "objects.folder" or for the bucket of "objects.s3"
settings.yaml    the settings: areas, roles, models, connections, sign-in, and whose releases may run
manifest.json    the size and the SHA-256 of each file here

With a Runtime of your own (docs/agents/install.md has the steps, docs/agents/restore.md the order). Take pg_restore in the
version of your PostgreSQL server ("pg_restore --version" says which it is):

  cat database/agents.dump.* > agents.dump
  pg_restore --list agents.dump | grep -v ' POLICY .* found_by_words ' > agents.list
  pg_restore --use-list agents.list --no-owner --no-comments --exit-on-error --dbname "$NEW_OWNER_URL" agents.dump

What the second line leaves out names the login of this Runtime, and "migrate" makes it again with yours.
Copy "objects" to its new place. Put the first part of your new settings file (address, database, objects, encryptionKeys)
before settings.yaml. What is encrypted in the database opens only with the keys of this Runtime, which are not in this file:
an Owner gets them in Studio, on the page of the hosted Runtime. No action leaves the new Runtime before an operator has
opened each area there. ${of.secrets.length === 0 ? 'The settings name no secrets.' : `The settings name these secrets, whose
values are not in this file either: ${of.secrets.join(', ')}.`}
`

/** The bytes of the archive, one after the other. `sum` hears what they came to when the last one was taken. */
export async function* exportOf(of: ExportOf, sum: (done: ExportSum) => void = () => {}): AsyncGenerator<Uint8Array> {
  const all = createHash('sha256')
  const manifest: Array<{ path: string; bytes: number; sha256: string }> = []
  let bytes = 0
  const out = function* (parts: Uint8Array[]) {
    for (const part of parts) {
      if (part.byteLength === 0) continue
      all.update(part)
      bytes += part.byteLength
      yield part
    }
  }
  const add = (path: string, content: Uint8Array) => {
    manifest.push({ path, bytes: content.byteLength, sha256: createHash('sha256').update(content).digest('hex') })
    return out(entry(path, content, of.at))
  }
  let pieces = 0
  for await (const piece of inParts(dumpOf(of), PIECE_BYTES)) yield* add(`database/agents.dump.${String(pieces++).padStart(5, '0')}`, piece)
  for await (const { path, read } of of.files.list()) {
    const content = await read()
    // two of them would do the same work. So nothing leaves the other one before an operator has opened it (docs/agents/restore.md)
    yield* add(`objects/${path}`, markForACopy(path, content) ?? content)
  }
  yield* add('settings.yaml', text.encode(of.settings))
  yield* add('README.txt', text.encode(README(of, pieces)))
  const files = manifest.length
  yield* add('manifest.json', text.encode(`${JSON.stringify({ madeAt: of.at.toISOString(), version: of.version, files: manifest }, null, 2)}\n`))
  yield* out([new Uint8Array(2 * BLOCK)])
  sum({ bytes, files, sha256: all.digest('hex') })
}

export interface StoredFiles {
  list(): AsyncIterable<{ path: string; bytes: number; at: Date; read(): Promise<Uint8Array> }>
}

/** The files in a bucket below `prefix`, or in a folder. */
export const inBucket = (bucket: Bucket, prefix: string): StoredFiles => ({
  async *list() {
    for await (const { key, bytes, at } of bucket.list(prefix)) yield { path: key.slice(prefix.length), bytes, at, read: () => bucket.read(key) }
  },
})
export const inFolder = (folder: string): StoredFiles => ({
  async *list() {
    if (!existsSync(folder)) return
    // those that are being written, or were when a program was killed, are no files yet
    const making = join(folder, MAKING_FOLDER)
    for (const one of (await readdir(folder, { recursive: true, withFileTypes: true })).filter((file) => file.isFile() && file.parentPath !== making).map((file) => join(file.parentPath, file.name)).sort()) {
      // one that was deleted in the meantime takes nothing
      const found = await stat(one).catch(() => null)
      if (found) yield { path: relative(folder, one).replaceAll(sep, '/'), bytes: found.size, at: found.mtime, read: () => readFile(one) }
    }
  },
})
