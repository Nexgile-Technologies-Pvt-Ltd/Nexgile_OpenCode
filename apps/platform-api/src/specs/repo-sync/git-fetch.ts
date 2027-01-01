/**
 * RPO-4 (#973): branches, commits, trees and files read from a repository over Git itself, for a host whose REST API does
 * not tell the blobs of a commit's files (Bitbucket). No `git` binary: two requests of Git's protocol, version 2, over
 * HTTPS (gitprotocol-v2, gitprotocol-http, gitformat-pack), each through `safeFetch`.
 *
 * - `lsRefs`: the commits that branches and tags are at; an annotated tag comes with the commit it names (`peeled`).
 * - `fetchObjects`: the objects named by their ids, and what they lead to. `filter` leaves out what is not needed:
 *   `blob:none` answers a commit with all of its trees and no file, so the list of files of a repository with 50,000 of
 *   them is one request of some megabytes; `tree:0` answers a commit alone. A file is asked for by its blob's id.
 *   Nothing of the history comes along (`deepen 1`), unless `since` names a commit (then the commits after it do) or `depth`
 *   says how many commits back it goes.
 *
 * The answer is a pack: objects one after another, some of them as the difference from an earlier one. `thin-pack` is never
 * asked for, so every object it builds on is in it. The sizes in it are the server's words: an object is not unpacked when
 * it, or all of them together, would be larger than the caller takes, and never beyond the size it said.
 *
 * A server needs Git 2.18 or later with partial clones, which Bitbucket Cloud has and Bitbucket Data Center has since
 * 7.13 (read 2026-12-23).
 */
import { inflateSync } from 'node:zlib'
import { safeFetch, SafeFetchError, type SafeFetchOptions, type SafeFetchReason, type SafeResponse } from '../../http/safe-fetch.ts'
import type { FetchRules } from '../../modules/git/gitlab.ts'
import { gitObjectSha, readTreeObject, type GitObjectType } from '../code-imports/git-objects.ts'
import type { GitTreeEntry } from './git-host.ts'

export interface GitRemote {
  /** Where the repository is cloned from, without a user name. */
  cloneUrl: string
  /** The `Authorization` header. Null: a repository that is open to everybody (BLD-7, `open-git.ts`). */
  authorization: string | null
  rules: FetchRules
}

export type GitFetchReason =
  /** 401 or 403. */
  | 'refused'
  /** 404: no such repository, or it is not to be seen. */
  | 'not_found'
  /** 429: too many requests. */
  | 'busy'
  /** 5xx, or no answer. */
  | 'unavailable'
  /** The server has no object with this id. */
  | 'no_object'
  /** The answer, or what is in it, is larger than the caller takes. */
  | 'too_large'
  /** The server does not take the request, or its answer is no Git answer. */
  | 'bad_answer'

export class GitFetchError extends Error {
  override readonly name = 'GitFetchError'
  constructor(
    readonly reason: GitFetchReason,
    message: string,
    readonly status: number | null = null,
    /** The headers of an answer that says when to ask again. */
    readonly headers: Headers | null = null,
    /** Why the call itself failed. */
    readonly network: SafeFetchReason | null = null,
  ) {
    super(message)
  }
}

export interface GitObjectRead {
  type: GitObjectType
  content: Uint8Array
}

const LINE_MAX = 65_520
const TIMEOUT_MS = 60_000
const REFS_MAX_BYTES = 8 * 1024 * 1024
export const PACK_MAX_BYTES = 64 * 1024 * 1024
/** Of what a pack unpacks to: the trees of a million files are some 60 MB. */
const UNPACKED_MAX_BYTES = 256 * 1024 * 1024
const OBJECTS_MAX = 1_000_000
const SHA = /^[0-9a-f]{40}$/
const utf8 = new TextDecoder()

// ── the lines of the protocol ───────────────────────────────────────────────

/** One line of the protocol, with its length before it. */
export const pktLine = (text: string): string => `${(Buffer.byteLength(text) + 5).toString(16).padStart(4, '0')}${text}\n`
const FLUSH = '0000'
const DELIMITER = '0001'

/** The body of a command of version 2: its name and capabilities, a delimiter, its arguments. */
const command = (name: string, args: readonly string[]): string => `${pktLine(`command=${name}`)}${pktLine('agent=nexgile')}${pktLine('object-format=sha1')}${DELIMITER}${args.map(pktLine).join('')}${FLUSH}`

type Packet = Uint8Array | 'flush' | 'delimiter' | 'end'

export function* packets(body: Uint8Array): Generator<Packet> {
  for (let at = 0; at < body.byteLength; ) {
    const head = utf8.decode(body.subarray(at, at + 4))
    if (!/^[0-9a-f]{4}$/i.test(head)) throw new GitFetchError('bad_answer', 'The answer is not of the Git protocol.')
    const length = Number.parseInt(head, 16)
    if (length < 4) {
      if (length === 3) throw new GitFetchError('bad_answer', 'The answer is not of the Git protocol.')
      yield length === 0 ? 'flush' : length === 1 ? 'delimiter' : 'end'
      at += 4
      continue
    }
    if (length > LINE_MAX || at + length > body.byteLength) throw new GitFetchError('bad_answer', 'The answer of the Git server ends in the middle.')
    yield body.subarray(at + 4, at + length)
    at += length
  }
}

/** What the server says instead of an answer (`ERR upload-pack: not our ref …`). */
export function refused(text: string): GitFetchError {
  // GitLab says so with a 200
  if (/due to load|try again|temporar/i.test(text)) return new GitFetchError('unavailable', 'The Git server has too much to do.')
  if (/not our ref|unknown revision|bad object|missing|could not parse|no such|does not exist/i.test(text)) return new GitFetchError('no_object', 'The repository has no such object.')
  return new GitFetchError('bad_answer', 'The Git server did not take the request.')
}

export const textOf = (p: Uint8Array): string => utf8.decode(p).replace(/\n$/, '')

/** Azure DevOps shows a page to sign in to whoever does not say that they are Git. */
const AS_GIT = 'git/2.43.0 (nexgile-platform)'
/** How this side names itself, and who asks. */
const whoAsks = ({ authorization }: GitRemote): Record<string, string> => (authorization === null ? { 'user-agent': AS_GIT } : { authorization, 'user-agent': 'nexgile-platform' })

/** One request to the server's `git-upload-pack` (reading) or `git-receive-pack` (a push). `version`: of the protocol that reads. */
export function askGit(remote: GitRemote, service: 'git-upload-pack' | 'git-receive-pack', body: string | Uint8Array, opts: { maxBytes: number; timeoutMs?: number; version?: 0 | 2 }): Promise<Uint8Array> {
  return callGit(remote, `/${service}`, `application/x-${service}-result`, {
    method: 'POST',
    headers: { 'content-type': `application/x-${service}-request`, ...(service === 'git-upload-pack' && opts.version !== 0 ? { 'git-protocol': 'version=2' } : {}) },
    body,
    timeoutMs: opts.timeoutMs ?? TIMEOUT_MS,
    maxBytes: opts.maxBytes,
  })
}

/** What the server says before anything else: which version of the protocol it speaks and what it can, or with the older one all of its branches and tags too. */
export const helloOf = (remote: GitRemote, version: 0 | 2): Promise<Uint8Array> =>
  callGit(remote, '/info/refs?service=git-upload-pack', 'application/x-git-upload-pack-advertisement', { method: 'GET', headers: version === 2 ? { 'git-protocol': 'version=2' } : {}, timeoutMs: 20_000, maxBytes: REFS_MAX_BYTES })

async function callGit(remote: GitRemote, path: string, answers: string, call: Omit<SafeFetchOptions, 'out'>): Promise<Uint8Array> {
  let res: SafeResponse
  try {
    res = await safeFetch(`${remote.cloneUrl.replace(/\/+$/, '')}${path}`, { out: 'git_host', ...remote.rules, ...call, headers: { ...whoAsks(remote), accept: answers, ...call.headers } })
  } catch (err) {
    if (!(err instanceof SafeFetchError)) throw err
    if (err.reason === 'too_large') throw new GitFetchError('too_large', 'The answer of the Git server is too large to read.')
    const later = err.reason === 'timeout' || err.reason === 'network' || err.reason === 'dns_failed'
    throw new GitFetchError(later ? 'unavailable' : 'bad_answer', `The Git server could not be reached (${err.reason}).`, null, null, err.reason)
  }
  if (res.status === 401 || res.status === 403) throw new GitFetchError('refused', 'The Git server refused the credentials.', res.status)
  if (res.status === 404) throw new GitFetchError('not_found', 'There is no repository at this address.', 404)
  if (res.status === 429) throw new GitFetchError('busy', 'The Git server asks to wait.', 429, res.headers)
  if (res.status >= 500) throw new GitFetchError('unavailable', `The Git server answered ${res.status}.`, res.status, res.headers)
  if (res.status !== 200 || !(res.headers.get('content-type') ?? '').startsWith(answers)) throw new GitFetchError('bad_answer', `The server does not speak Git here (${res.status}).`, res.status)
  return res.body
}

// ── branches and tags ───────────────────────────────────────────────────────

export interface GitRef {
  /** `refs/heads/main`, or `HEAD`. */
  name: string
  /** The commit; of an annotated tag the one that it names. */
  sha: string
  /** Of `HEAD`: the branch it stands for. */
  target: string | null
}

/** The refs whose names begin with one of `prefixes`, in the order of their names. */
export async function lsRefs(remote: GitRemote, prefixes: readonly string[]): Promise<GitRef[]> {
  const body = await askGit(remote, 'git-upload-pack', command('ls-refs', ['peel', 'symrefs', ...prefixes.map((p) => `ref-prefix ${p}`)]), { maxBytes: REFS_MAX_BYTES, timeoutMs: 20_000 })
  const out: GitRef[] = []
  for (const p of packets(body)) {
    if (p === 'flush') break
    if (typeof p === 'string') continue
    const text = textOf(p)
    if (text.startsWith('ERR ')) throw refused(text)
    const [sha, name, ...more] = text.split(' ')
    // HEAD of a repository without a commit
    if (sha === 'unborn' || !sha || !name) continue
    if (!SHA.test(sha)) throw new GitFetchError('bad_answer', 'The Git server named a branch without its commit.')
    const attribute = (key: string) => more.find((m) => m.startsWith(`${key}:`))?.slice(key.length + 1) ?? null
    const peeled = attribute('peeled')
    out.push({ name, sha: peeled && SHA.test(peeled) ? peeled : sha, target: attribute('symref-target') })
  }
  return out
}

// ── objects ─────────────────────────────────────────────────────────────────

/**
 * The objects with the ids `wants` and those they lead to, without the history. `filter`: see the file comment; without
 * one, everything (for blobs). `maxBytes`: of the pack; `maxObjectBytes`: an object larger than this is `too_large`.
 * `since`: the history up to a commit that the repository has, without that commit and what leads to it. `depth`: so many commits
 * of the history, one after another.
 */
export async function fetchObjects(
  remote: GitRemote,
  wants: readonly string[],
  opts: { filter?: 'blob:none' | 'tree:0'; since?: string; depth?: number; maxBytes?: number; maxObjectBytes?: number } = {},
): Promise<Map<string, GitObjectRead>> {
  if (wants.length === 0) return new Map()
  if (![...wants, ...(opts.since ? [opts.since] : [])].every((w) => SHA.test(w))) throw new TypeError('Git objects are asked for by their whole ids')
  const args = ['ofs-delta', 'no-progress', ...(opts.since ? [] : [`deepen ${opts.depth ?? 1}`]), ...(opts.filter ? [`filter ${opts.filter}`] : []), ...[...new Set(wants)].map((w) => `want ${w}`), ...(opts.since ? [`have ${opts.since}`] : []), 'done']
  const body = await askGit(remote, 'git-upload-pack', command('fetch', args), { maxBytes: opts.maxBytes ?? PACK_MAX_BYTES })
  let inPack = false
  const parts: Uint8Array[] = []
  for (const p of packets(body)) {
    if (p === 'flush') break
    if (typeof p === 'string') continue
    if (!inPack) {
      const text = textOf(p)
      if (text.startsWith('ERR ')) throw refused(text)
      if (text === 'packfile') inPack = true
      continue
    }
    // 1: the pack, 2: what a person would see, 3: it failed
    if (p[0] === 3) throw refused(textOf(p.subarray(1)))
    if (p[0] === 1) parts.push(p.subarray(1))
  }
  if (!inPack) throw new GitFetchError('bad_answer', 'The Git server sent no pack.')
  return readPack(Buffer.concat(parts), opts.maxObjectBytes)
}

const TYPES: Readonly<Record<number, GitObjectType | 'tag' | undefined>> = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' }
const OFS_DELTA = 6
const REF_DELTA = 7

/** The objects of a pack by their ids, which are made from their contents: what the server calls them does not count. */
export function readPack(pack: Uint8Array, maxObjectBytes = Number.POSITIVE_INFINITY): Map<string, GitObjectRead> {
  const bad = (what: string) => new GitFetchError('bad_answer', `The pack of the Git server cannot be read (${what}).`)
  const large = () => new GitFetchError('too_large', 'The answer of the Git server is too large to read.')
  const bytes = Buffer.from(pack.buffer, pack.byteOffset, pack.byteLength)
  if (bytes.length < 12 || bytes.toString('latin1', 0, 4) !== 'PACK' || bytes.readUInt32BE(4) !== 2) throw bad('its head')
  const count = bytes.readUInt32BE(8)
  if (count > OBJECTS_MAX) throw large()
  let at = 12
  let unpacked = 0
  const next = (): number => {
    const byte = bytes[at++]
    if (byte === undefined) throw bad('it ends in the middle')
    return byte
  }
  const room = (size: number) => {
    unpacked += size
    if (!Number.isSafeInteger(size) || size > maxObjectBytes || unpacked > UNPACKED_MAX_BYTES) throw large()
  }
  const inflate = (size: number): Uint8Array => {
    let read: { buffer: Uint8Array; engine: { bytesWritten: number } }
    try {
      read = inflateSync(bytes.subarray(at), { info: true, maxOutputLength: size + 1 } as Parameters<typeof inflateSync>[1]) as unknown as typeof read
    } catch {
      throw bad('an object')
    }
    if (read.buffer.byteLength !== size) throw bad('the size of an object')
    at += read.engine.bytesWritten
    return read.buffer
  }

  const out = new Map<string, GitObjectRead>()
  const byPlace = new Map<number, { type: GitObjectType | 'tag'; content: Uint8Array }>()
  /** Differences whose object was not there yet when they were read. */
  const waiting: Array<{ place: number; base: string; delta: Uint8Array }> = []
  const keep = (place: number, type: GitObjectType | 'tag', content: Uint8Array) => {
    byPlace.set(place, { type, content })
    if (type !== 'tag') out.set(gitObjectSha(type, content), { type, content })
  }
  const apply = (base: Uint8Array, delta: Uint8Array): Uint8Array => {
    const made = applyDelta(base, delta, room)
    if (!made) throw bad('a difference')
    return made
  }

  for (let i = 0; i < count; i++) {
    const place = at
    let byte = next()
    const kind = (byte >> 4) & 7
    let size = byte & 15
    for (let factor = 16; byte & 0x80; factor *= 128) {
      byte = next()
      size += (byte & 0x7f) * factor
    }
    room(size)
    const type = TYPES[kind]
    if (type) {
      keep(place, type, inflate(size))
    } else if (kind === OFS_DELTA) {
      byte = next()
      let back = byte & 0x7f
      while (byte & 0x80) {
        byte = next()
        back = (back + 1) * 128 + (byte & 0x7f)
      }
      const base = byPlace.get(place - back)
      const delta = inflate(size)
      if (base) keep(place, base.type, apply(base.content, delta))
      else {
        // the object it builds on is itself still waiting for one
        const before = waiting.find((w) => w.place === place - back)
        if (!before) throw bad('a difference of nothing')
        waiting.push({ place, base: `@${place - back}`, delta })
      }
    } else if (kind === REF_DELTA) {
      const base = bytes.toString('hex', at, at + 20)
      at += 20
      const delta = inflate(size)
      const known = out.get(base)
      if (known) keep(place, known.type, apply(known.content, delta))
      else waiting.push({ place, base, delta })
    } else throw bad('an unknown kind of object')
  }
  for (let left = waiting; left.length > 0; ) {
    const still = left.filter((w) => {
      const base = w.base.startsWith('@') ? byPlace.get(Number(w.base.slice(1))) : out.get(w.base)
      if (!base) return true
      keep(w.place, base.type, apply(base.content, w.delta))
      return false
    })
    if (still.length === left.length) throw bad('a difference of nothing')
    left = still
  }
  return out
}

/** The object that a difference makes of `base` (gitformat-pack, "Deltified representation"); null when it is none. `room` takes its size before it is made. */
export function applyDelta(base: Uint8Array, delta: Uint8Array, room: (size: number) => void = () => {}): Uint8Array | null {
  let at = 0
  const number = (): number => {
    let value = 0
    for (let factor = 1; ; factor *= 128) {
      const byte = delta[at++]
      if (byte === undefined) return Number.NaN
      value += (byte & 0x7f) * factor
      if (!(byte & 0x80)) return value
    }
  }
  if (number() !== base.byteLength) return null
  const size = number()
  if (Number.isNaN(size)) return null
  room(size)
  const out = new Uint8Array(size)
  let to = 0
  while (at < delta.byteLength) {
    const op = delta[at++]!
    if (op & 0x80) {
      let from = 0
      let length = 0
      for (let i = 0; i < 4; i++) if (op & (1 << i)) from += (delta[at++] ?? Number.NaN) * 256 ** i
      for (let i = 0; i < 3; i++) if (op & (16 << i)) length += (delta[at++] ?? Number.NaN) * 256 ** i
      if (length === 0) length = 65_536
      // also false for a number that ended in the middle
      if (!(from + length <= base.byteLength && to + length <= size)) return null
      out.set(base.subarray(from, from + length), to)
      to += length
    } else {
      if (op === 0 || at + op > delta.byteLength || to + op > size) return null
      out.set(delta.subarray(at, at + op), to)
      at += op
      to += op
    }
  }
  return to === size ? out : null
}

// ── commits and trees ───────────────────────────────────────────────────────

/** The tree of a commit's content. */
export function treeOfCommit(content: Uint8Array): string | null {
  return /^tree ([0-9a-f]{40})\n/.exec(utf8.decode(content.subarray(0, 64)))?.[1] ?? null
}

/** The parents of a commit's content. */
export function parentsOfCommit(content: Uint8Array): string[] {
  const text = utf8.decode(content)
  const end = text.indexOf('\n\n')
  return [...(end < 0 ? text : text.slice(0, end)).matchAll(/^parent ([0-9a-f]{40})$/gm)].map((m) => m[1]!)
}

/** Who wrote a commit and what it says, from its content. */
export function wordsOfCommit(content: Uint8Array): { message: string; author: string | null } {
  const text = utf8.decode(content)
  const end = text.indexOf('\n\n')
  return { message: end < 0 ? '' : text.slice(end + 2), author: /^author (.*?) ?<[^>\n]*> \d+ [+-]\d{4}$/m.exec(end < 0 ? text : text.slice(0, end))?.[1] ?? null }
}

/** When a commit's content says that it was made. */
export function timeOfCommit(content: Uint8Array): Date {
  const seconds = /^committer .*> (\d+) [+-]\d{4}$/m.exec(utf8.decode(content))?.[1]
  return new Date(Number(seconds ?? 0) * 1_000)
}

/** The commits among some objects, the newest first and none before one that was made on it, whatever the clocks said (as `git log --date-order`). */
export function newestFirst(objects: ReadonlyMap<string, GitObjectRead>): Array<{ sha: string; at: Date }> {
  const commits = new Map<string, { sha: string; at: Date; parents: string[]; children: number }>()
  for (const [sha, o] of objects) if (o.type === 'commit') commits.set(sha, { sha, at: timeOfCommit(o.content), parents: parentsOfCommit(o.content), children: 0 })
  for (const c of commits.values()) for (const p of c.parents) if (commits.has(p)) commits.get(p)!.children++
  // the oldest first, so that the next one is taken from the end
  const ready = [...commits.values()].filter((c) => c.children === 0).sort((a, b) => a.at.getTime() - b.at.getTime())
  const out: Array<{ sha: string; at: Date }> = []
  for (let c = ready.pop(); c; c = ready.pop()) {
    out.push({ sha: c.sha, at: c.at })
    for (const p of c.parents) {
      const parent = commits.get(p)
      if (!parent || --parent.children > 0) continue
      const after = ready.findLastIndex((r) => r.at.getTime() <= parent.at.getTime())
      ready.splice(after + 1, 0, parent)
    }
  }
  return out
}

/** Git writes a folder's mode with five digits. */
const modeOf = (mode: string) => mode.padStart(6, '0')
const typeOf = (mode: string): GitTreeEntry['type'] => (mode === '040000' ? 'tree' : mode === '160000' ? 'commit' : 'blob')

/** The entries of one folder by its tree, each read once. */
function folderReader(objects: ReadonlyMap<string, GitObjectRead>): (sha: string) => GitTreeEntry[] {
  const read = new Map<string, GitTreeEntry[]>()
  return (sha) => {
    const known = read.get(sha)
    if (known) return known
    const tree = objects.get(sha)
    if (tree?.type !== 'tree') throw new GitFetchError('bad_answer', 'The Git server left out a folder.')
    let entries: GitTreeEntry[]
    try {
      entries = readTreeObject(tree.content).map((e) => ({ path: e.name, mode: modeOf(e.mode), type: typeOf(modeOf(e.mode)), sha: e.sha }))
    } catch {
      throw new GitFetchError('bad_answer', 'The Git server sent a folder that cannot be read.')
    }
    read.set(sha, entries)
    return entries
  }
}

/**
 * The entries below the tree `root`, all of them or only its own (`recursive` false), each folder before what is in it.
 * At most `max`: a small tree that names itself over and over can stand for billions of files.
 */
export function entriesOf(objects: ReadonlyMap<string, GitObjectRead>, root: string, opts: { recursive: boolean; max: number }): { entries: GitTreeEntry[]; truncated: boolean } {
  const own = folderReader(objects)
  const out: GitTreeEntry[] = []
  const folders: Array<{ prefix: string; entries: GitTreeEntry[]; at: number }> = [{ prefix: '', entries: own(root), at: 0 }]
  while (folders.length > 0) {
    const here = folders.at(-1)!
    const entry = here.entries[here.at++]
    if (!entry) {
      folders.pop()
      continue
    }
    if (out.length >= opts.max) return { entries: out, truncated: true }
    const path = `${here.prefix}${entry.path}`
    out.push({ ...entry, path })
    if (opts.recursive && entry.type === 'tree') folders.push({ prefix: `${path}/`, entries: own(entry.sha), at: 0 })
  }
  return { entries: out, truncated: false }
}

/** The paths of the files that differ between two trees, at most `max`; folders with the same tree are not looked into. */
export function pathsBetween(objects: ReadonlyMap<string, GitObjectRead>, from: string, to: string, max: number): { paths: string[]; truncated: boolean } {
  const own = folderReader(objects)
  const paths: string[] = []
  const folders: Array<{ prefix: string; a: string | null; b: string | null }> = [{ prefix: '', a: from, b: to }]
  for (let folder = folders.pop(); folder; folder = folders.pop()) {
    const { prefix, a, b } = folder
    if (a === b) continue
    const before = new Map((a ? own(a) : []).map((e) => [e.path, e]))
    const after = new Map((b ? own(b) : []).map((e) => [e.path, e]))
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const [x, y] = [before.get(name), after.get(name)]
      if (x?.sha === y?.sha && x?.mode === y?.mode) continue
      const path = `${prefix}${name}`
      if ((x && x.type !== 'tree') || (y && y.type !== 'tree')) {
        if (paths.length >= max) return { paths, truncated: true }
        paths.push(path)
      }
      const [below, now] = [x?.type === 'tree' ? x.sha : null, y?.type === 'tree' ? y.sha : null]
      if (below || now) folders.push({ prefix: `${path}/`, a: below, b: now })
    }
  }
  return { paths, truncated: false }
}
