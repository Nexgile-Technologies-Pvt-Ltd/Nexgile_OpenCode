/**
 * Filely: a made-up archive of documents (FIL-5, #2026). It takes a file in each way that real systems have, and gives it back in each way, so
 * that a test can compare the bytes on both sides:
 *
 * - `POST /files`                     a form with parts (multipart/form-data): `folder`, `file`, and if you like `comment`, `about` (JSON) and `name`
 * - `PUT  /folders/{folder}/{name}`   the bytes of the file and nothing else
 * - `POST /letters`                   JSON or a form of single values, with the file as Base64 in `content`
 * - `POST /fetches`                   takes no bytes: JSON with `folder`, `name` and `source`, an address where Filely gets the file by itself, right after its answer (202)
 * - `GET  /fetches/{id}`              what became of that
 * - `GET  /files?folder=&name=&sha256=` what is there, with SHA-256 and without the bytes
 * - `GET  /files/{id}`                one file; with `?with=content` its Base64 stands in `content`
 * - `DELETE /files/{id}`              takes it away, with all its versions
 * - `GET  /files/{id}/content`        its bytes; with `?version=1` those of an older version
 * - `POST /signatures/check`          takes the bytes of a file and says who has signed it: whoever stands behind "Signed by:" in it. It keeps nothing
 * - `GET  /signatures?sha256=`       the same of a file that is here, by its digest
 * - `GET  /files/{id}/bundle`         an answer in XML with several parts (MTOM), as a SOAP system sends a file
 *
 * What it refuses, as real ones do: a name with one of `" * : < > ? | \` (422), a file above its limit (413), the same name in the same folder
 * (409) unless `when_there` says `version` or `rename`, and a body of another kind (415). With an `Idempotency-Key`, the same request twice puts the
 * file there once.
 */
import { createHash } from 'node:crypto'
import { BadStart, isRecord, jsonOf, type Answer, type Call, type MadeUpSystem } from './core.ts'

export const DEV_FILELY = {
  /** `X-Api-Key`. */
  apiKeys: {
    /** Reads and writes. */
    clerk: 'made-up-filely-key',
    /** Reads only: a write is refused with 403. */
    readOnly: 'made-up-filely-read-only-key',
  },
  /** In bytes. */
  largestFile: 60 * 1024 * 1024,
} as const

/** A name with one of these is refused, as in SharePoint and on Windows. */
export const REFUSED_IN_NAMES = '"*:<>?|\\'

interface Version { number: number; bytes: Uint8Array; sha256: string; type: string; at: string }
interface Filed { id: string; folder: string; name: string; comment: string | null; about: unknown; versions: Version[] }

export interface FilelyFile { id: string; folder: string; name: string; type: string; size: number; sha256: string; version: number; comment: string | null; about: unknown; at: string }
/** A file that Filely gets by itself. `status`: why it did not. */
export interface Fetched { id: string; name: string; source: string; state: 'waiting' | 'done' | 'failed'; file: string | null; status: number | string | null }
export interface FilelyState { files: FilelyFile[]; fetches: Fetched[] }

export interface Filely extends MadeUpSystem {
  state(): FilelyState
}

interface Part { name: string; filename: string | null; type: string | null; bytes: Uint8Array }

class Refusal extends Error {
  constructor(readonly answer: Answer) {
    super('refused')
  }
}
function stop(status: number, code: string, message: string, more: Record<string, unknown> = {}): never {
  throw new Refusal({ status, body: { error: { code, message, ...more } } })
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const textIn = (bytes: Uint8Array): string => Buffer.from(bytes).toString('utf8')

function signatureIn(bytes: Uint8Array): Record<string, unknown> {
  const signedBy = /Signed by: ([^\r\n)]{1,200})/.exec(textIn(bytes))?.[1]
  return { sha256: sha256(bytes), signed: signedBy !== undefined, ...(signedBy !== undefined && { signedBy }) }
}

/** The parts of `multipart/form-data` (RFC 7578). */
export function partsIn(body: Uint8Array, type: string): Part[] {
  const boundary = /;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(type)?.slice(1).find((one) => one !== undefined)
  if (boundary === undefined) return stop(400, 'no_boundary', 'The Content-Type names no boundary.')
  const all = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  const line = Buffer.from(`--${boundary}`, 'latin1')
  const parts: Part[] = []
  if (all.indexOf(line) !== 0) return stop(400, 'broken_form', 'The body does not begin with its boundary.')
  for (let at = 0; ; ) {
    const begin = at + line.length
    if (all.subarray(begin, begin + 2).toString('latin1') === '--') return parts
    const heads = all.indexOf('\r\n\r\n', begin)
    const next = heads < 0 ? -1 : all.indexOf(Buffer.concat([Buffer.from('\r\n'), line]), heads + 2)
    if (next < 0) return stop(400, 'broken_form', 'The form ends in the middle of a part.')
    const head = all.subarray(begin + 2, heads).toString('utf8')
    // as browsers write a quote and a line break
    const plain = (text: string | undefined) => text?.replaceAll('%22', '"').replaceAll('%0D%0A', '\r\n')
    const name = plain(/;\s*name="([^"]*)"/i.exec(head)?.[1]) ?? stop(400, 'broken_form', 'A part has no name.')
    parts.push({ name, filename: plain(/;\s*filename="([^"]*)"/i.exec(head)?.[1]) ?? null, type: /^Content-Type:\s*(.+)$/im.exec(head)?.[1]?.trim() ?? null, bytes: new Uint8Array(all.subarray(heads + 4, next)) })
    at = next + 2
  }
}

/** `{ files?: [{ folder, name, text, type? }], largest_file?: 1000 }`. */
interface Start { files: Array<{ folder: string; name: string; bytes: Uint8Array; type: string }>; largestFile: number }
function readStart(start: unknown): Start {
  if (start === undefined) return { files: [], largestFile: DEV_FILELY.largestFile }
  if (!isRecord(start)) throw new BadStart('filely: the start is an object')
  const { files = [], largest_file: largestFile = DEV_FILELY.largestFile } = start
  if (!Array.isArray(files) || typeof largestFile !== 'number') throw new BadStart('filely: "files" is a list, and "largest_file" is a number of bytes')
  return {
    largestFile,
    files: files.map((file: unknown) => {
      if (!isRecord(file) || typeof file.folder !== 'string' || typeof file.name !== 'string') throw new BadStart('filely: a file has a folder and a name')
      const bytes = typeof file.base64 === 'string' ? new Uint8Array(Buffer.from(file.base64, 'base64')) : new TextEncoder().encode(String(file.text ?? ''))
      return { folder: file.folder, name: file.name, bytes, type: typeof file.type === 'string' ? file.type : 'application/octet-stream' }
    }),
  }
}

const SEED_DAY = new Date('2026-11-02T09:00:00.000Z')

export function createFilely(start?: unknown): Filely {
  const given = readStart(start)
  let files: Filed[] = []
  let made = 0
  let fetches: Fetched[] = []
  /** What was answered to a key, and to which body. */
  const answered = new Map<string, { digest: string; answer: Answer }>()

  const seen = ({ id, folder, name, comment, about, versions }: Filed): FilelyFile => {
    const last = versions.at(-1)!
    return { id, folder, name, type: last.type, size: last.bytes.length, sha256: last.sha256, version: last.number, comment, about, at: last.at }
  }

  function put({ folder, name: wanted, bytes, type, comment = null, about = null, whenThere = 'refuse', at }: { folder: string; name: string; bytes: Uint8Array; type: string; comment?: string | null; about?: unknown; whenThere?: string; at: Date }): { file: Filed; isNew: boolean } {
    if (folder.trim() === '') return stop(400, 'field_missing', 'The field folder is missing.')
    if (wanted.trim() === '') return stop(400, 'field_missing', 'The file has no name.')
    const bad = [...new Set(wanted)].filter((sign) => REFUSED_IN_NAMES.includes(sign) || sign < ' ')
    if (bad.length > 0) return stop(422, 'name_not_allowed', `A name cannot hold ${bad.map((sign) => JSON.stringify(sign)).join(', ')}.`)
    if (bytes.length > given.largestFile) return stop(413, 'too_large', `A file has at most ${given.largestFile} bytes here.`)
    if (bytes.length === 0) return stop(400, 'empty', 'The file is empty.')
    const there = files.find((file) => file.folder === folder && file.name === wanted)
    const version = (number: number): Version => ({ number, bytes, sha256: sha256(bytes), type, at: at.toISOString() })
    if (there && whenThere === 'version') {
      there.versions.push(version(there.versions.length + 1))
      Object.assign(there, { comment, about })
      return { file: there, isNew: false }
    }
    if (there && whenThere !== 'rename') return stop(409, 'name_taken', 'A file with this name is in this folder already.', { id: there.id })
    let name = wanted
    for (let count = 1; files.some((file) => file.folder === folder && file.name === name); count++) name = wanted.replace(/(\.[^.]*)?$/, (end) => ` ${count}${end}`)
    const file: Filed = { id: `doc-${1000 + ++made}`, folder, name, comment, about, versions: [version(1)] }
    files.push(file)
    return { file, isNew: true }
  }

  /** Gets the file at an address, as a system does that wants a link: it looks first how large it is. */
  async function fetchOne(one: Fetched, { folder, name }: { folder: string; name: string }): Promise<void> {
    try {
      const head = await fetch(one.source, { method: 'HEAD' })
      const size = head.headers.get('content-length')
      const answer = head.ok ? await fetch(one.source, { redirect: 'error' }) : head
      if (!answer.ok) return void Object.assign(one, { state: 'failed', status: answer.status })
      const bytes = new Uint8Array(await answer.arrayBuffer())
      if (size !== null && Number(size) !== bytes.length) return void Object.assign(one, { state: 'failed', status: 'other_size' })
      const { file } = put({ folder, name, bytes, type: answer.headers.get('content-type') ?? 'application/octet-stream', whenThere: 'version', at: new Date() })
      Object.assign(one, { state: 'done', file: file.id })
    } catch (error) {
      Object.assign(one, { state: 'failed', status: error instanceof Refusal ? error.answer.status : 'not_reached' })
    }
  }

  function reset(): void {
    files = []
    fetches = []
    made = 0
    answered.clear()
    for (const file of given.files) put({ ...file, at: SEED_DAY })
  }
  reset()

  /** The same request with the same key puts the file there once. */
  function once({ headers, body, now }: Call, work: (at: Date) => { file: Filed; isNew: boolean }): Answer {
    const key = headers['idempotency-key']
    const digest = sha256(body)
    const before = key === undefined ? undefined : answered.get(key)
    if (before) return before.digest === digest ? { ...before.answer, headers: { 'idempotent-replayed': 'true' } } : stop(409, 'key_used', 'This key was used with another request.')
    const { file, isNew } = work(now)
    const answer: Answer = { status: isNew ? 201 : 200, body: seen(file) }
    if (key !== undefined) answered.set(key, { digest, answer })
    return answer
  }

  function route(call: Call): Answer {
    const { method, path, query, headers, body } = call
    const who = Object.entries(DEV_FILELY.apiKeys).find(([, key]) => key === headers['x-api-key'])?.[0]
    if (path === '/status') return { status: 200, body: { name: 'Filely', version: '1' } }
    if (who === undefined) return stop(401, 'no_sign_in', 'The header X-Api-Key is missing or unknown.')
    if (method !== 'GET' && path !== '/signatures/check' && who !== 'clerk') return stop(403, 'read_only', 'This key only reads.')
    const type = headers['content-type'] ?? ''

    if (path === '/files' && method === 'GET') {
      const wanted = (['folder', 'name', 'sha256'] as const).flatMap((field) => (query.get(field) === null ? [] : [[field, query.get(field)] as const]))
      return { status: 200, body: { files: files.map(seen).filter((file) => wanted.every(([field, value]) => file[field] === value)) } }
    }
    if (path === '/files' && method === 'POST') {
      if (!/^multipart\/form-data/i.test(type)) return stop(415, 'wrong_kind', `This takes multipart/form-data and not ${JSON.stringify(type)}.`)
      const parts = partsIn(body, type)
      const value = (name: string): string | undefined => { const part = parts.find((one) => one.name === name); return part && textIn(part.bytes) }
      const sent = parts.filter((part) => part.name === 'file')
      if (sent.length === 0) return stop(400, 'field_missing', 'The part file is missing.')
      if (sent.some(({ filename }) => filename === null)) return stop(400, 'no_file', 'The part file is a text and no file.')
      const about = value('about')
      const answers = (at: Date) => sent.map((part) => put({ folder: value('folder') ?? '', name: value('name') ?? part.filename!, bytes: part.bytes, type: part.type ?? 'application/octet-stream', comment: value('comment') ?? null, about: about === undefined ? null : JSON.parse(about), whenThere: value('when_there'), at }))
      return once(call, (at) => answers(at)[0]!)
    }
    if (path === '/letters' && method === 'POST') {
      const isForm = /^application\/x-www-form-urlencoded/i.test(type)
      const sent = isForm ? Object.fromEntries(new URLSearchParams(textIn(body))) : jsonOf(body)
      if (!isRecord(sent)) return stop(400, 'body_not_json', 'The body is a JSON object.')
      const { folder, name, content, comment } = sent
      if (typeof folder !== 'string' || typeof name !== 'string' || typeof content !== 'string') return stop(400, 'field_missing', 'folder, name and content are texts.')
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content) || content.length % 4 !== 0) return stop(400, 'not_base64', 'content is no Base64.')
      const bytes = new Uint8Array(Buffer.from(content, 'base64'))
      if (typeof sent.sha256 === 'string' && sent.sha256 !== sha256(bytes)) return stop(400, 'other_digest', 'sha256 is the digest of another file.')
      if (sent.size !== undefined && Number(sent.size) !== bytes.length) return stop(400, 'other_size', 'size is that of another file.')
      return once(call, (at) => put({ folder, name, bytes, type: typeof sent.type === 'string' ? sent.type : 'application/octet-stream', comment: typeof comment === 'string' ? comment : null, whenThere: typeof sent.when_there === 'string' ? sent.when_there : undefined, at }))
    }
    if (path === '/fetches' && method === 'POST') {
      const sent = jsonOf(body)
      if (!isRecord(sent) || typeof sent.folder !== 'string' || typeof sent.name !== 'string' || typeof sent.source !== 'string' || !/^https?:\/\//.test(sent.source)) return stop(400, 'field_missing', 'folder, name and source are texts, and source is an address.')
      const key = headers['idempotency-key']
      const digest = sha256(body)
      const before = key === undefined ? undefined : answered.get(key)
      if (before) return before.digest === digest ? before.answer : stop(409, 'key_used', 'This key was used with another request.')
      const one: Fetched = { id: `fetch-${fetches.length + 1}`, name: sent.name, source: sent.source, state: 'waiting', file: null, status: null }
      fetches.push(one)
      const answer: Answer = { status: 202, body: { ...one } }
      if (key !== undefined) answered.set(key, { digest, answer })
      void fetchOne(one, { folder: sent.folder, name: sent.name })
      return answer
    }
    const fetched = fetches.find(({ id }) => path === `/fetches/${id}`)
    if (fetched && method === 'GET') return { status: 200, body: { ...fetched } }
    if (path === '/signatures/check' && method === 'POST') {
      if (body.length === 0) return stop(400, 'empty', 'The file is empty.')
      return { status: 200, body: signatureIn(body) }
    }
    if (path === '/signatures' && method === 'GET') {
      const there = files.flatMap(({ versions }) => versions).find((version) => version.sha256 === query.get('sha256'))
      return there ? { status: 200, body: signatureIn(there.bytes) } : stop(404, 'not_found', 'There is no such file.')
    }
    const [, folder, name] = /^\/folders\/([^/]+)\/([^/]+)$/.exec(path) ?? []
    if (folder !== undefined && name !== undefined) {
      if (method !== 'PUT') return stop(405, 'wrong_method', 'This takes PUT.')
      return once(call, (at) => put({ folder: decodeURIComponent(folder), name: decodeURIComponent(name), bytes: new Uint8Array(body), type, whenThere: query.get('when_there') ?? undefined, at }))
    }
    const [, id, what] = /^\/files\/([^/]+)(?:\/(content|bundle))?$/.exec(path) ?? []
    const file = files.find((one) => one.id === id)
    if (id === undefined || !file) return stop(404, 'not_found', 'There is no such file.')
    if (method === 'DELETE' && what === undefined) {
      files = files.filter((one) => one !== file)
      return { status: 204 }
    }
    if (method !== 'GET') return stop(405, 'wrong_method', 'This takes GET.')
    const wanted = query.get('version')
    const version = wanted === null ? file.versions.at(-1)! : (file.versions.find(({ number }) => String(number) === wanted) ?? stop(404, 'not_found', 'There is no such version.'))
    if (what === undefined) return { status: 200, headers: { etag: `"${version.sha256}"` }, body: { ...seen(file), ...(query.get('with') === 'content' && { content: Buffer.from(version.bytes).toString('base64') }) } }
    if (what === 'bundle') return bundleOf(file, version)
    const plain = file.name.replaceAll(/[^\x20-\x7e]|["\\]/g, '_')
    return { status: 200, headers: { 'content-type': version.type, etag: `"${version.sha256}"`, 'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(file.name)}` }, body: version.bytes }
  }

  return {
    name: 'filely',
    handle(call) {
      try {
        return route(call)
      } catch (error) {
        if (error instanceof Refusal) return error.answer
        throw error
      }
    },
    failure: (status, message) => ({ status, body: { error: { code: 'failed', message } } }),
    state: () => ({ files: files.map(seen), fetches: fetches.map((one) => ({ ...one })) }),
    reset,
  }
}

/** The file in a part beside the message, as SOAP systems send it (MTOM, https://www.w3.org/TR/soap12-mtom/). */
function bundleOf({ id, name }: Filed, { bytes, type }: Version): Answer {
  const escaped = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  const xml = `<?xml version="1.0"?><Document><Id>${id}</Id><FileName>${escaped}</FileName><Content><xop:Include xmlns:xop="http://www.w3.org/2004/08/xop/include" href="cid:1%40filely.test"/></Content></Document>`
  const line = 'filely-part'
  return {
    status: 200,
    headers: { 'content-type': `multipart/related; type="application/xop+xml"; start="<0@filely.test>"; boundary="${line}"` },
    body: new Uint8Array(Buffer.concat([
      Buffer.from(`--${line}\r\nContent-Type: application/xop+xml; charset=utf-8; type="text/xml"\r\nContent-ID: <0@filely.test>\r\n\r\n${xml}\r\n--${line}\r\nContent-Type: ${type}\r\nContent-ID: <1@filely.test>\r\nContent-Transfer-Encoding: binary\r\n\r\n`),
      bytes,
      Buffer.from(`\r\n--${line}--\r\n`),
    ])),
  }
}
