/** EAS-4: what the server and its storage do with files that are added, in memory, for the tests of the line. It breaks where a test says so. */
import { KNOWLEDGE_FILES_AT_ONCE, KNOWLEDGE_FILES_PER_REQUEST, OBJECT_IN_PARTS_BYTES, OBJECT_PART_BYTES, OBJECTS_COMPLETED_AT_ONCE, partsOfObject, PlatformApiError, type KnowledgeFile } from '@nexgile/platform-client'
import { SignedPutError } from '../../../../host/files/signed-request'
import type { Picked } from '../../adding/pick'
import type { AddLineDeps } from '../../adding/line'
import type { PickedFile } from '../../upload'

export const ORG = '00000000-0000-4000-8000-0000000000a1'
export const PROJECT = '00000000-0000-4000-8000-000000000501'

export const refusal = (code: string, status: number, details: Record<string, unknown> = {}): PlatformApiError => new PlatformApiError({ status, code, message: code, details } as never)
export const offline = (): PlatformApiError => refusal('network', 0)

/** A file whose content is its words; one of the same words has the same fingerprint. */
export const picked = (name: string, words = name, size = words.length, type = ''): PickedFile & { words: string } => ({ name, size, type, words, slice: () => new Blob([words]) })
/** A large file: each part of it holds its words and where it begins. */
export const large = (name: string, parts: number, words = name): Picked => ({ file: { ...picked(name, words, parts * OBJECT_PART_BYTES - 5), slice: (from = 0) => new Blob([`${words}:${from}`]) } as PickedFile, path: null })
export const pick = (name: string, path: readonly string[] | null = null, words?: string): Picked => ({ file: picked(name, words), path })
export const many = (count: number, path: readonly string[] | null = null): Picked[] => Array.from({ length: count }, (_, i) => {
  const name = `file ${String(i + 1).padStart(3, '0')}.md`
  return pick(name, path, [...(path ?? []), name].join('/'))
})

export function knowledgeFile(overrides: Partial<KnowledgeFile> = {}): KnowledgeFile {
  return {
    id: 'f1', projectId: PROJECT, name: 'a.md', kind: 'file', status: 'ready', currentVersion: 1, contentType: 'text/markdown', sizeBytes: 10, description: null, refused: null, failedReason: null,
    createdBy: null, createdAt: '2026-12-30T10:00:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z', documentId: null, folderId: null, source: null, readingReport: [], pictures: 0, languages: [], language: null,
    documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null, personalData: null, replacedBy: null, reading: null, attachedTo: null, attachedFiles: 0,
    ...overrides,
  } as KnowledgeFile
}

/** Nothing is answered at once. */
const soon = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1))

interface Version {
  objectId: string
  sha256: string
  sizeBytes: number
  /** The parts of it that have arrived, with what they hold. */
  parts: Map<number, string>
  arrived: boolean
  verified: boolean
}
interface Stored {
  file: KnowledgeFile
  path: string
  versions: Version[]
}

type Raw = { idempotencyKey?: string; signal?: AbortSignal; rawBody?: { file: Blob } }
type Body = { files: Array<{ name: string; contentType: string; sizeBytes: number; sha256?: string; folderPath?: string[] }>; onlyChanged?: boolean; objectIds: string[] }

export class AddingServer {
  readonly stored: Stored[] = []
  /** What was asked, in order. */
  readonly asked: string[] = []
  readonly requests: Array<{ id: string; params: Record<string, string>; body: Body; key: string | undefined }> = []
  readonly puts: string[] = []
  /** The parts that arrived, as `file part`, also those that came again. */
  readonly partsSent: string[] = []
  /** Room for so many more files. */
  room = 5_000
  /** The most bytes that a file of any type may have. */
  maxBytes = Number.POSITIVE_INFINITY
  /** Called before something happens; throws when it fails. `after`: it happened, and the answer is lost. */
  before: (what: string) => void = () => {}
  after: (what: string) => void = () => {}
  /** The most requests and files that were on their way at the same time. */
  most = { puts: 0, calls: 0 }
  private now = { puts: 0, calls: 0 }
  /** The bytes of a file arrive only when the test says so. */
  hold: ((name: string) => Promise<void>) | null = null
  private objects = 0
  private clock = Date.parse('2026-12-30T10:00:00.000Z')

  readonly client = {
    call: async (id: string, input: { params: Record<string, string>; body: Body; query?: { since: string } }, options?: Raw) => {
      this.now.calls++
      this.most.calls = Math.max(this.most.calls, this.now.calls)
      try {
        await soon()
        this.asked.push(id)
        this.requests.push({ id, params: input.params, body: input.body, key: options?.idempotencyKey })
        options?.signal?.throwIfAborted()
        this.before(id)
        const part = await options?.rawBody?.file.text()
        const answer = this.answer(id, input, part)
        this.after(id)
        return structuredClone(answer)
      } finally {
        this.now.calls--
      }
    },
  }

  readonly deps: Omit<AddLineDeps, 'client'> = {
    hash: async (file) => (file as unknown as { words: string }).words,
    waits: { first: 1, most: 4, poll: 2, pollLong: 2 },
    put: async (url, _headers, file, options) => {
      this.now.puts++
      this.most.puts = Math.max(this.most.puts, this.now.puts)
      try {
        const { name, words } = file as unknown as { name: string; words: string }
        options.onProgress?.(0, file.size)
        if (this.hold) await Promise.race([this.hold(name), new Promise((_, reject) => options.signal?.addEventListener('abort', () => reject(options.signal!.reason)))])
        else await soon()
        options.signal?.throwIfAborted()
        this.before('put')
        const objectId = url.split('/').at(-1)!
        const version = this.stored.flatMap((s) => s.versions).find((v) => v.objectId === objectId)
        if (!version) throw new SignedPutError(404)
        if (version.sha256 !== words) throw new SignedPutError(400)
        this.puts.push(name)
        version.arrived = true
        this.after('put')
        options.onProgress?.(file.size, file.size)
      } finally {
        this.now.puts--
      }
    },
  }

  /** The files that are here to be read, as `folder/name`, each once. */
  get here(): string[] {
    return this.stored.filter((s) => s.versions.at(-1)!.verified).map((s) => s.path)
  }
  find(name: string): Stored {
    return this.stored.find((s) => s.file.name === name)!
  }
  /** What the server read out of a file. */
  becomes(name: string, change: Partial<KnowledgeFile>): void {
    Object.assign(this.find(name).file, change)
  }
  /** Files that somebody added before. */
  put(...names: string[]): void {
    for (const name of names) this.stored.push({ file: this.fileOf(name, 'ready', 10), path: name, versions: [{ objectId: `o${++this.objects}`, sha256: name, sizeBytes: 10, parts: new Map(), arrived: true, verified: true }] })
  }

  private fileOf(name: string, status: KnowledgeFile['status'], sizeBytes: number): KnowledgeFile {
    const at = new Date((this.clock += 1000)).toISOString()
    return knowledgeFile({ id: `f${this.stored.length + 1}`, name, status, sizeBytes, createdAt: at, updatedAt: at })
  }

  /** An upload that waits for its bytes; 404 for every other. */
  private awaited(objectId: string): Version & { name: string } {
    for (const { file, versions } of this.stored) for (const v of versions) if (v.objectId === objectId && !v.verified) return Object.assign(v, { name: file.name })
    throw refusal('not_found', 404)
  }

  private answer(id: string, { params, body, query }: { params: Record<string, string>; body: Body; query?: { since: string } }, part?: string): unknown {
    if (id === 'objects.parts') {
      const { sizeBytes, parts } = this.awaited(params.objectId!)
      return { partBytes: OBJECT_PART_BYTES, parts: partsOfObject(sizeBytes), here: [...parts.keys()].sort((a, b) => a - b) }
    }
    if (id === 'objects.part') {
      const version = this.awaited(params.objectId!)
      version.parts.set(Number(params.part), part!)
      this.partsSent.push(`${version.name} ${params.part}`)
      version.arrived = version.parts.size === partsOfObject(version.sizeBytes)
      return { part: Number(params.part), sizeBytes: 1 }
    }
    if (id.endsWith('.checkFiles')) {
      if (body.files.length > KNOWLEDGE_FILES_AT_ONCE) throw refusal('validation_failed', 400)
      const seen = new Set<string>()
      const files = body.files.map((f) => {
        const tooLarge = f.sizeBytes > this.maxBytes
        const same = this.stored.find((s) => f.sha256 !== undefined && s.versions.at(-1)!.verified && s.versions.at(-1)!.sha256 === f.sha256)
        const at = this.stored.find((s) => s.path === pathOf(f))
        return { same: same ? { fileId: same.file.id, name: same.file.name } : null, replaces: at ? at.file.id : null, maxBytes: tooLarge ? this.maxBytes : null, isNew: !tooLarge && !same && !at && !seen.has(pathOf(f)) && !!seen.add(pathOf(f)) }
      })
      let left = this.room
      let fits = 0
      for (const f of files) {
        if (f.maxBytes !== null || f.same) continue
        if (f.isNew && left-- <= 0) break
        fits++
      }
      return { files: files.map(({ isNew: _, ...f }) => f), fits, maxFiles: this.stored.length + this.room }
    }
    if (id.endsWith('.upload')) {
      if (body.files.length > KNOWLEDGE_FILES_PER_REQUEST) throw refusal('validation_failed', 400)
      const large = body.files.findIndex((f) => f.sizeBytes > this.maxBytes)
      if (large >= 0) throw refusal('payload_too_large', 413, { maxBytes: this.maxBytes, file: large })
      const fresh = body.files.filter((f) => !this.stored.some((s) => s.path === pathOf(f)))
      if (fresh.length > this.room) throw refusal('limit_reached', 409)
      this.room -= fresh.length
      const files = body.files.map((f) => {
        const old = this.stored.find((s) => s.path === pathOf(f))
        const last = old?.versions.at(-1)
        if (old && last!.sha256 === f.sha256 && last!.verified) return { file: old.file, upload: null }
        if (old && last!.sha256 === f.sha256) return { file: old.file, upload: last! }
        const version: Version = { objectId: `o${++this.objects}`, sha256: f.sha256!, sizeBytes: f.sizeBytes, parts: new Map(), arrived: false, verified: false }
        if (old) {
          old.versions.push(version)
          old.file = { ...old.file, currentVersion: old.versions.length }
          return { file: old.file, upload: version }
        }
        const stored: Stored = { file: this.fileOf(f.name, 'uploading', f.sizeBytes), path: pathOf(f), versions: [version] }
        this.stored.push(stored)
        return { file: stored.file, upload: version }
      })
      return { files: files.map((f) => f.file), uploads: files.flatMap(({ file, upload }) => (upload ? [{ fileId: file.id, objectId: upload.objectId, version: file.currentVersion, url: `https://store.test/${upload.objectId}`, method: 'PUT', headers: {}, expiresAt: '2026-12-30T10:15:00.000Z' }] : [])) }
    }
    if (id === 'objects.completeMany') {
      if (body.objectIds.length > OBJECTS_COMPLETED_AT_ONCE) throw refusal('validation_failed', 400)
      const objects = this.stored.flatMap((s) => s.versions.map((version) => ({ s, version }))).filter(({ version }) => body.objectIds.includes(version.objectId))
      if (objects.length === 0) throw refusal('not_found', 404)
      return {
        objects: objects.map(({ s, version }) => {
          if (!version.arrived && version.sizeBytes >= OBJECT_IN_PARTS_BYTES && version.parts.size > 0) return { id: version.objectId, state: 'pending' }
          if (version.arrived && !version.verified) {
            version.verified = true
            s.file.status = 'processing'
          }
          return { id: version.objectId, state: version.arrived ? 'available' : 'rejected' }
        }),
      }
    }
    if (id.endsWith('.added')) return { files: this.stored.filter((s) => s.file.createdAt >= query!.since).map((s) => ({ file: s.file, extent: s.file.status === 'ready' ? { unit: 'pages', count: 3 } : null, isBeingRead: false })).reverse(), hasMore: false }
    if (id === 'specs.knowledge.delete') {
      const at = this.stored.findIndex((s) => s.file.id === params.fileId)
      if (at < 0) throw refusal('not_found', 404)
      this.stored.splice(at, 1)
      this.room++
      return {}
    }
    if (id === 'specs.knowledge.retry') {
      const { file } = this.stored.find((s) => s.file.id === params.fileId)!
      Object.assign(file, { status: 'processing', failedReason: null })
      return { file }
    }
    throw new Error(`nobody answers ${id}`)
  }
}

const pathOf = ({ name, folderPath }: { name: string; folderPath?: string[] }): string => [...(folderPath ?? []), name].join('/')

/** Waits until something is so. */
export async function until(isSo: () => boolean, what = 'it'): Promise<void> {
  for (let i = 0; i < 2_000; i++) {
    if (isSo()) return
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error(`${what} did not happen`)
}
