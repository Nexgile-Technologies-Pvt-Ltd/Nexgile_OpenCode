/**
 * SRC-17 (#920): the calls that put PDFs into one folder of SharePoint. A file is replaced only by an id that `create`
 * answered (publish.ts keeps them in `published_pages`); another file of the same name is left alone, and ours gets another. The one
 * file that is looked for by its name is a new one of ours whose answer got lost (`lost`).
 */
import { PUBLISHING_LIMITS } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { objectOf, text } from '../../knowledge/connections/check.ts'
import type { ConnectionSession, SessionRequest } from '../../knowledge/connections/session.ts'
import type { FolderPlace } from './check.ts'
import { PublishProblem } from './problem.ts'

const PDF = 'application/pdf'
const NAME_CHARS = 180

export interface FileThere {
  id: string
  name: string
  version: string | null
  url: string | null
}

/** The names that are tried for a file, one after the other. SharePoint takes none of `" * : < > ? / \ |`, and no dot or space at an end. */
export function fileNameOf(base: string, projectKey: string, attempt: number): string {
  const end = attempt === 0 ? '' : attempt === 1 ? ` (${projectKey})` : ` (${projectKey} ${attempt})`
  const plain = base
    .replace(/: /g, ' - ')
    .replace(/["*:<>?/\\|]/g, '-')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .replace(/^[~$. ]+|(?<![. ])[. ]+$/g, '')
  const room = NAME_CHARS - end.length
  return `${(plain.length > room ? plain.slice(0, room).toWellFormed().replace(/\uFFFD$/, '').replace(/(?<![. ])[. ]+$/, '') : plain) || projectKey}${end}.pdf`
}

export class SharePointFiles {
  private readonly drive: string

  constructor(
    private readonly session: ConnectionSession,
    private readonly place: FolderPlace,
  ) {
    this.drive = `/drives/${encodeURIComponent(place.driveId)}`
  }

  private fileOf(res: SafeResponse): FileThere {
    const item = objectOf(res)
    const id = text(item?.id, 300)
    if (!item || !id) throw new PublishProblem('unreachable')
    const url = text(item.webUrl, 2000)
    return { id, name: text(item.name, 255) ?? '', version: text(item.cTag, 100), url: url && URL.canParse(url) ? url : null }
  }

  /** Null when the file was deleted there. */
  async read(id: string): Promise<FileThere | null> {
    const res = await this.session.request(`${this.drive}/items/${encodeURIComponent(id)}?$select=id,name,webUrl,cTag,deleted`)
    if (res.status === 404 || res.status === 410) return null
    if (res.status !== 200) throw refusal(res)
    return objectOf(res)?.deleted ? null : this.fileOf(res)
  }

  /** A file that an earlier run asked for and had no answer about: null when none is there, or one with another number of bytes (`mark`). */
  async lost(name: string, mark: string): Promise<FileThere | null> {
    const res = await this.session.request(`${this.drive}/items/${encodeURIComponent(this.place.folderId)}:/${encodeURIComponent(name)}?$select=id,name,webUrl,cTag,size,file`)
    if (res.status === 404) return null
    if (res.status !== 200) throw refusal(res)
    const item = objectOf(res)
    return item?.file && String(item.size) === mark ? this.fileOf(res) : null
  }

  /** `taken`: the folder has a file of this name. */
  async create(name: string, bytes: Uint8Array): Promise<FileThere | 'taken'> {
    const res = await this.put(`/items/${encodeURIComponent(this.place.folderId)}:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=fail`, bytes)
    if (res.status === 409) return 'taken'
    if (res.status !== 200 && res.status !== 201) throw refusal(res)
    return this.fileOf(res)
  }

  async update(id: string, bytes: Uint8Array): Promise<FileThere | 'gone'> {
    const res = await this.put(`/items/${encodeURIComponent(id)}/content`, bytes)
    if (res.status === 404 || res.status === 410) return 'gone'
    if (res.status !== 200 && res.status !== 201) throw refusal(res)
    return this.fileOf(res)
  }

  private put(path: string, bytes: Uint8Array): Promise<SafeResponse> {
    if (bytes.byteLength > PUBLISHING_LIMITS.fileBytes) throw new PublishProblem('too_large')
    const init: SessionRequest = { method: 'PUT', headers: { 'content-type': PDF }, body: bytes, timeoutMs: 5 * 60_000 }
    return this.session.request(`${this.drive}${path}`, init)
  }
}

/** 423: somebody has the file open, or checked it out. */
const refusal = (res: SafeResponse) =>
  new PublishProblem(res.status === 403 || res.status === 404 ? 'place_closed' : res.status === 413 ? 'too_large' : res.status === 423 ? 'locked' : 'refused')
