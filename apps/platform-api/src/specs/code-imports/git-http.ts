/**
 * What a runner's Git reads an import with (DBR-1.2): the two requests of the smart HTTP protocol, version 0
 * (gitprotocol-http, gitprotocol-pack), answered from the kept objects. `git clone` and `git fetch` work as with any other
 * host; `git push` is told why it cannot.
 *
 * A fetch gives everything that came after the newest version the runner says it has. The history of an import is one
 * line, so what version 3 lacks of version 5 is what came with 4 and 5 (`code_import_objects.version`).
 */
import { gunzipSync } from 'node:zlib'
import type { Db, OrgTx } from '@nexgile/db'
import { createHash } from 'node:crypto'
import { packEntryHead, packHead, type GitObjectType } from './git-objects.ts'
import { IMPORT_BRANCH, IMPORT_FOLDER } from './store.ts'

const ZERO = '0'.repeat(40)
const encoder = new TextEncoder()
const decoder = new TextDecoder()
export const PUSH_REFUSED = 'This repository is a read-only copy of a database export: nothing can be pushed to it. Change the scripts in the repository of the project, or import a newer export.'

/** A line of the protocol: four hex digits of its length, itself counted, and its text. */
export function pktLine(text: string | Uint8Array): Uint8Array {
  const body = typeof text === 'string' ? encoder.encode(text) : text
  if (body.byteLength > 65_516) throw new RangeError('a line of the Git protocol is at most 65,516 bytes')
  const out = new Uint8Array(body.byteLength + 4)
  out.set(encoder.encode((body.byteLength + 4).toString(16).padStart(4, '0')))
  out.set(body, 4)
  return out
}
const FLUSH = encoder.encode('0000')

/** The lines of a request; null for a flush. Throws a RangeError for what is no request. */
export function pktLines(bytes: Uint8Array): Array<string | null> {
  const out: Array<string | null> = []
  for (let at = 0; at < bytes.byteLength; ) {
    const head = decoder.decode(bytes.subarray(at, at + 4))
    if (!/^[0-9a-f]{4}$/i.test(head)) throw new RangeError('not a line of the Git protocol')
    const length = Number.parseInt(head, 16)
    if (length === 0) {
      out.push(null)
      at += 4
      continue
    }
    if (length < 4 || at + length > bytes.byteLength) throw new RangeError('not a line of the Git protocol')
    out.push(decoder.decode(bytes.subarray(at + 4, at + length)).replace(/\n$/, ''))
    at += length
  }
  return out
}

const joined = (parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts))

/** `GET …/info/refs`: the branch and what this side can do. */
export function advertisement(service: 'git-upload-pack' | 'git-receive-pack', head: string | null): Uint8Array {
  const intro = [pktLine(`# service=${service}\n`), FLUSH]
  if (service === 'git-receive-pack') return joined([...intro, pktLine(`ERR ${PUSH_REFUSED}`), FLUSH])
  const can = `side-band-64k ofs-delta no-progress symref=HEAD:refs/heads/${IMPORT_BRANCH} object-format=sha1 agent=nexgile`
  if (!head) return joined([...intro, pktLine(`${ZERO} capabilities^{}\0${can}\n`), FLUSH])
  return joined([...intro, pktLine(`${head} HEAD\0${can}\n`), pktLine(`${head} refs/heads/${IMPORT_BRANCH}\n`), FLUSH])
}

export interface KeptImport {
  orgId: string
  importId: string
  /** Newest first. */
  versions: Array<{ number: number; commitSha: string }>
}

/** The import of this name in the runner's workspace, or null. */
export async function importForWorkspace(tx: OrgTx, workspaceId: string, repository: string): Promise<KeptImport | null> {
  const fullName = `${IMPORT_FOLDER}/${repository.replace(/\.git$/, '')}`
  const [row] = await tx.named('specs.code_imports.for_workspace')<{ id: string }>`
    select i.id from repositories r
    join code_imports i on i.org_id = r.org_id and i.repository_id = r.id
    join workspace_repositories wr on wr.org_id = r.org_id and wr.repository_id = r.id and wr.workspace_id = ${workspaceId}
    join workspaces w on w.id = wr.workspace_id and w.state not in ('deleting', 'deleted')
    where r.org_id = ${tx.orgId} and r.provider = 'import' and r.full_name = ${fullName} and r.removed_at is null`
  if (!row) return null
  const versions = await tx.named('specs.code_imports.fetched_versions')<{ number: number; commitSha: string }>`
    select number, commit_sha as "commitSha" from code_import_versions where org_id = ${tx.orgId} and import_id = ${row.id} and state = 'ready' order by number desc`
  return { orgId: tx.orgId, importId: row.id, versions: [...versions] }
}

export interface FetchRequest {
  wants: string[]
  haves: string[]
  done: boolean
  sideBand: boolean
}

export class BadFetch extends Error {}

/** The most bytes a request unpacks to: Git sends at most a few hundred `have` lines at a time. */
const MAX_REQUEST_BYTES = 4 * 1024 * 1024

export function fetchRequest(body: Uint8Array, encoding: string | null): FetchRequest {
  let bytes = body
  if (encoding && /^(?:x-)?gzip$/i.test(encoding.trim())) {
    try {
      bytes = new Uint8Array(gunzipSync(body, { maxOutputLength: MAX_REQUEST_BYTES }))
    } catch {
      throw new BadFetch('the request is not gzip, or too large')
    }
  } else if (encoding && encoding.trim() !== 'identity') throw new BadFetch('the encoding of the request is not known')
  let lines: Array<string | null>
  try {
    lines = pktLines(bytes)
  } catch {
    throw new BadFetch('the request is not one of git-upload-pack')
  }
  const out: FetchRequest = { wants: [], haves: [], done: false, sideBand: false }
  for (const line of lines) {
    if (line === null) continue
    const [word, sha, ...can] = line.split(' ')
    if (word === 'want' && sha && /^[0-9a-f]{40}$/.test(sha)) {
      out.wants.push(sha)
      if (can.some((c) => c === 'side-band-64k')) out.sideBand = true
    } else if (word === 'have' && sha && /^[0-9a-f]{40}$/.test(sha)) out.haves.push(sha)
    else if (word === 'done') out.done = true
    else if (word === 'shallow' || word === 'deepen' || word === 'deepen-since' || word === 'deepen-not' || word === 'filter') throw new BadFetch('this repository gives its whole history only')
    else throw new BadFetch('the request is not one of git-upload-pack')
  }
  if (out.wants.length === 0) throw new BadFetch('the request asks for nothing')
  return out
}

/** Objects read from the database at a time. */
const PAGE = 500
/** A line of the side band holds one byte that says what it is, and the pack. */
const BAND = 65_515

/** `POST …/git-upload-pack`: which version both have, and the pack of what came after it. */
export function fetchAnswer(db: Db, kept: KeptImport, request: FetchRequest): ReadableStream<Uint8Array> {
  const newest = kept.versions[0]
  const text = (parts: Uint8Array[]) => new Response(joined(parts) as Uint8Array<ArrayBuffer>).body!
  const byCommit = new Map(kept.versions.map((v) => [v.commitSha, v.number]))
  if (!newest || request.wants.some((sha) => !byCommit.has(sha))) return text([pktLine('ERR this repository has no such commit')])
  const wanted = Math.max(...request.wants.map((sha) => byCommit.get(sha)!))
  const common = request.haves.find((sha) => byCommit.has(sha))
  const answer = pktLine(common ? `ACK ${common}\n` : 'NAK\n')
  // still looking for what both have: the next request brings more, or says that it is done
  if (!request.done) return text([answer])
  const has = Math.max(0, ...request.haves.map((sha) => byCommit.get(sha) ?? 0))

  const send = request.sideBand ? (piece: Uint8Array) => pktLine(joined([Uint8Array.of(1), piece])) : (piece: Uint8Array) => piece
  async function* pack(): AsyncGenerator<Uint8Array> {
    yield answer
    const read = <T>(name: string, query: (tx: OrgTx) => Promise<T>) => db.withOrg(kept.orgId, query, { name })
    const count = await read('specs.code_imports.pack_count', async (tx) => {
      const [row] = await tx.named('specs.code_imports.pack_count')<{ n: number }>`
        select count(*)::int as n from code_import_objects where org_id = ${kept.orgId} and import_id = ${kept.importId} and version > ${has} and version <= ${wanted}`
      return row!.n
    })
    const sum = createHash('sha1')
    let waiting: Uint8Array[] = []
    let size = 0
    const give = function* (piece: Uint8Array, last = false): Generator<Uint8Array> {
      waiting.push(piece)
      size += piece.byteLength
      if (size < BAND && !last) return
      const all = joined(waiting)
      const whole = last ? all.byteLength : all.byteLength - (all.byteLength % BAND)
      for (let at = 0; at < whole; at += BAND) yield send(all.subarray(at, Math.min(at + BAND, whole)))
      waiting = whole < all.byteLength ? [all.subarray(whole)] : []
      size = all.byteLength - whole
    }
    const head = packHead(count)
    sum.update(head)
    yield* give(head)
    let given = 0
    let after = ''
    for (;;) {
      const rows = await read('specs.code_imports.pack', (tx) => tx.named('specs.code_imports.pack')<{ sha: string; type: GitObjectType; size: number; data: Uint8Array }>`
        select sha, type, size_bytes as size, data from code_import_objects
        where org_id = ${kept.orgId} and import_id = ${kept.importId} and version > ${has} and version <= ${wanted} and sha > ${after} order by sha limit ${PAGE}`)
      for (const o of rows) {
        for (const piece of [packEntryHead(o.type, o.size), new Uint8Array(o.data)]) {
          sum.update(piece)
          yield* give(piece)
        }
        given++
      }
      if (rows.length < PAGE) break
      after = rows[rows.length - 1]!.sha
    }
    // deleted while it was sent: half a pack must not look like a whole one
    if (given !== count) throw new Error('the import changed while it was read')
    yield* give(new Uint8Array(sum.digest()), true)
    if (request.sideBand) yield FLUSH
  }
  const pieces = pack()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await pieces.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    async cancel() {
      await pieces.return(undefined)
    },
  })
}
