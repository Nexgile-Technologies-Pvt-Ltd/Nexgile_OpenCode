/**
 * Fetches a file by its whole address, which an event of another system brought (FIL-1). Whoever sends events could name any address. So one is
 * fetched only when it lies below the address of a connection that the area names for this, with the sign-in of that connection.
 */
import type { Json } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import type { HttpRequest } from './request.ts'
import { HttpSettingsSchema } from './settings.ts'
import { HttpWay, type HttpWayOptions } from './way.ts'

/** A slow line has time for a large file. */
const FETCH_MS = 120_000

/** A file on its way here. */
export interface ComingFile {
  /** What the system calls it, when it says so. */
  name: string | null
  type: string | null
  /** In bytes. Null: the system does not say it. */
  size: number | null
  bytes: AsyncIterable<Uint8Array>
}

/** `mayPass`: the same can work in a moment. */
export type FetchedFile = { ok: true } | { ok: false; code: string; message: string; mayPass: boolean }

export interface FileToFetch {
  areaId: string
  connection: string
  address: string
  signal?: AbortSignal
}

export type FileFetcher = (file: FileToFetch, take: (file: ComingFile) => Promise<void>) => Promise<FetchedFile>

/** `take` can come a second time, when the line broke the first time. */
export function createFileFetcher(options: HttpWayOptions): FileFetcher {
  const way = new HttpWay(HttpSettingsSchema, options)
  return async ({ areaId, connection, address, signal }, take) => {
    let mayPass = false
    const outcome = await way.run('read', { areaId, connection, forPerson: null, timeoutMs: FETCH_MS }, async ({ settings, name, ask }) => {
      if (!isBelow(settings.url, address)) throw new CallFailure('refused', 'other_address', `This address does not lie below that of the connection "${connection}".`)
      // packed on its way, nobody would know its size
      const request: HttpRequest = { method: 'GET', url: address, headers: new Headers({ accept: '*/*', 'accept-encoding': 'identity', 'user-agent': 'Nexgile-Agents' }), body: null }
      try {
        await ask(request, async ({ headers, body }) => {
          if (!body) throw new CallFailure('refused', 'no_file', `${name} answered without a file.`)
          const length = headers.has('content-encoding') ? null : headers.get('content-length')
          await take({ name: nameIn(headers.get('content-disposition')), type: headers.get('content-type'), size: length === null ? null : Number(length), bytes: body as unknown as AsyncIterable<Uint8Array> })
        })
      } catch (error) {
        mayPass = !(error instanceof CallFailure) || error.mayPass
        throw error
      }
      return { kind: 'done', output: null as Json, at: '', version: null, more: false, notes: [] }
    }, signal)
    return outcome.kind === 'done' ? { ok: true } : { ok: false, code: outcome.code, message: outcome.message, mayPass }
  }
}

/** Whether `address` leads to a place below `base`: the same server, and a path in the same folder. */
export function isBelow(base: string, address: string): boolean {
  const [from, to] = [URL.parse(base), URL.parse(address)]
  if (!from || !to || from.origin !== to.origin || from.origin === 'null' || to.username !== '' || to.password !== '') return false
  if (!to.pathname.startsWith(from.pathname.replace(/\/*$/, '/'))) return false
  // `..` is gone here. A server that reads "%2F" as "/" would find it again behind that
  let path: string
  try {
    path = decodeURIComponent(to.pathname)
  } catch {
    return false
  }
  return !path.split(/[/\\]/).some((part) => part === '..' || part === '.')
}

/** The name of `Content-Disposition` (RFC 6266), the one in Unicode first. */
export function nameIn(disposition: string | null): string | null {
  if (disposition === null) return null
  const extended = /;\s*filename\*\s*=\s*utf-8'[^']*'([^;\s]+)/i.exec(disposition)?.[1]
  if (extended !== undefined) {
    try {
      return decodeURIComponent(extended)
    } catch {
      // the other one, then
    }
  }
  const [, quoted, plain] = /;\s*filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/i.exec(disposition) ?? []
  return quoted?.replace(/\\(.)/g, '$1') ?? plain ?? null
}
