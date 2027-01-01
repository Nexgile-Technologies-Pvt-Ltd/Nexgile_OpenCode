/**
 * SRC-17 (#920): the calls that make and change pages in one space of Confluence. It changes a page only by an id that it is
 * given, which is always one that `create` answered (publish.ts keeps them in `published_pages`). The one page that is looked for
 * by its title is a new one of ours whose answer got lost (`lost`): it is ours only if it says what we sent, and nothing else.
 *
 * Two versions of the API do the same: Cloud's `/api/v2/pages`, and Data Center's `/rest/api/content`. The pictures of a page
 * are attached through the first version in both.
 */
import { createHash } from 'node:crypto'
import { PUBLISHING_LIMITS } from '@nexgile/platform-client'
import { pageBlocks } from '../../doc-files/page-edits.ts'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { asJson, objectOf, text } from '../../knowledge/connections/check.ts'
import { isCloud } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession, SessionRequest } from '../../knowledge/connections/session.ts'
import { addressOf } from '../../knowledge/connectors/confluence.ts'
import type { SpacePlace } from './check.ts'
import { PublishProblem } from './problem.ts'

/** A page of five megabytes takes its time. Some answers hold the page again. */
const WRITE: Pick<SessionRequest, 'timeoutMs' | 'maxBytes'> = { timeoutMs: 60_000, maxBytes: 3 * PUBLISHING_LIMITS.pageBytes }
const TITLE_CHARS = 255

export interface PageThere {
  id: string
  title: string
  version: number
  /** What was written about this version. */
  message: string
  url: string | null
}

/** The titles that are tried for a page, one after the other: a space has each title once. */
export function titleOf(base: string, projectKey: string, attempt: number): string {
  const end = attempt === 0 ? '' : attempt === 1 ? ` (${projectKey})` : ` (${projectKey} ${attempt})`
  const start = base.replace(/\s+/g, ' ').trim()
  const room = TITLE_CHARS - end.length
  return `${start.length > room ? `${start.slice(0, room - 1).toWellFormed().replace(/\uFFFD$/, '').trimEnd()}…` : start}${end}`
}
export const TITLE_ATTEMPTS = 50
/** Whether a page's title is one of those of `base`: then it keeps it. */
export const isTitleOf = (title: string, base: string, projectKey: string): boolean => Array.from({ length: TITLE_ATTEMPTS }, (_, i) => titleOf(base, projectKey, i)).includes(title)

/** What a page that is new says at most, which is the lines above its text; Confluence writes them a little longer than we do. */
const FIRST_CHARS = 20_000

/** What a page says and where its links lead, in whatever way Confluence writes that: its macros get numbers and its signs other names. */
export function markOf(storage: string): string {
  const links = [...storage.matchAll(/\shref="([^"]*)"/g)].map(([, href]) => href!.replaceAll('&amp;', '&'))
  return createHash('sha256').update(JSON.stringify([pageBlocks(storage).map((b) => b.text), links])).digest('hex')
}

export class ConfluencePages {
  private readonly cloud: boolean

  constructor(
    private readonly session: ConnectionSession,
    private readonly place: SpacePlace,
  ) {
    this.cloud = isCloud(session.kind)
  }

  private pageOf(res: SafeResponse): PageThere {
    const page = objectOf(res)
    const id = typeof page?.id === 'number' ? String(page.id) : text(page?.id, 100)
    const { number, message } = (page?.version ?? {}) as { number?: unknown; message?: unknown }
    const version = Number(number)
    if (!page || !id || !/^\d+$/.test(id) || !Number.isSafeInteger(version)) throw new PublishProblem('unreachable')
    const base = this.session.config.address!
    const url = this.cloud ? addressOf(base, (page._links as { webui?: unknown } | undefined)?.webui) : `${base}/pages/viewpage.action?pageId=${id}`
    return { id, title: text(page.title, 1000) ?? '', version, message: text(message, 1000) ?? '', url: url && url.length <= 2000 ? url : null }
  }

  /** Null when the page was deleted there, or put away. */
  async read(id: string): Promise<PageThere | null> {
    const res = await this.session.request(this.cloud ? `/api/v2/pages/${encodeURIComponent(id)}` : `/rest/api/content/${encodeURIComponent(id)}?expand=version`)
    if (res.status === 404) return null
    if (res.status === 403) throw new PublishProblem('place_closed')
    if (res.status !== 200) throw new PublishProblem('refused')
    const status = objectOf(res)?.status
    return status === 'trashed' || status === 'deleted' || status === 'archived' ? null : this.pageOf(res)
  }

  /**
   * The page with its text in storage format (SRC-18): as it is now, or an earlier version of it. Null when it is not there, or
   * not any more: an administrator can have old versions removed.
   */
  async text(id: string, version: number | null): Promise<(PageThere & { storage: string }) | null> {
    const page = encodeURIComponent(id)
    const earlier = version === null ? '' : `${this.cloud ? '' : '&status=historical'}&version=${version}`
    const res = await this.session.request(this.cloud ? `/api/v2/pages/${page}?body-format=storage${earlier}` : `/rest/api/content/${page}?expand=version,body.storage${earlier}`, WRITE)
    if (res.status === 404) return null
    if (res.status === 403) throw new PublishProblem('place_closed')
    const storage = res.status === 200 ? (objectOf(res)?.body as { storage?: { value?: unknown } } | undefined)?.storage?.value : null
    if (typeof storage !== 'string') throw new PublishProblem('refused')
    return { ...this.pageOf(res), storage }
  }

  /**
   * A page that an earlier run asked for and had no answer about: null when it is not there, when somebody wrote in it since, or
   * when it is another one. `mark`: `markOf` of what was sent.
   */
  async lost(title: string, mark: string): Promise<PageThere | null> {
    const res = await this.called(title, 'current')
    const results = res.status === 200 ? objectOf(res)?.results : null
    if (!Array.isArray(results)) throw refusal(res)
    const id = text(String((results[0] as { id?: unknown } | undefined)?.id ?? ''), 100)
    const page = id && /^\d+$/.test(id) ? await this.text(id, null) : null
    if (!page || page.title !== title || page.version !== 1 || page.storage.length > FIRST_CHARS || markOf(page.storage) !== mark) return null
    const { storage: _storage, ...there } = page
    return there
  }

  /** `taken`: the space has a page of this title. */
  async create(title: string, storage: string): Promise<PageThere | 'taken'> {
    const make = (parent: string | null) => {
      const body = this.cloud
        ? { spaceId: this.place.id, status: 'current', title, ...(parent ? { parentId: parent } : {}), body: { representation: 'storage', value: storage } }
        : { type: 'page', title, space: { key: this.place.key }, ...(parent ? { ancestors: [{ id: parent }] } : {}), body: { storage: { value: storage, representation: 'storage' } } }
      return this.session.request(this.cloud ? '/api/v2/pages' : '/rest/api/content', { ...asJson(body), ...WRITE })
    }
    let res = await make(this.place.homepage)
    if (res.status === 200 || res.status === 201) return this.pageOf(res)
    if (await this.isTaken(res, title)) return 'taken'
    // the space's homepage can be another one since the last check
    if (this.place.homepage && (res.status === 400 || res.status === 404)) res = await make(null)
    if (res.status === 200 || res.status === 201) return this.pageOf(res)
    throw refusal(res)
  }

  /**
   * The page as it is after the change; `gone`; `taken`: another page has the title; or `edited`: somebody changed the page since
   * it was read. With `over`, what they changed is written over.
   */
  async update(there: PageThere, title: string, storage: string, message: string, over: boolean): Promise<PageThere | 'gone' | 'taken' | 'edited'> {
    const change = (version: number) => {
      const body = this.cloud
        ? { id: there.id, status: 'current', title, body: { representation: 'storage', value: storage }, version: { number: version, message } }
        : { id: there.id, type: 'page', title, body: { storage: { value: storage, representation: 'storage' } }, version: { number: version, message } }
      return this.session.request(`${this.cloud ? '/api/v2/pages' : '/rest/api/content'}/${there.id}`, { ...asJson(body), method: 'PUT', ...WRITE })
    }
    let res = await change(there.version + 1)
    if (res.status === 409) {
      // somebody changed the page since it was read
      const now = await this.read(there.id)
      if (!now) return 'gone'
      if (now.version !== there.version) {
        if (!over) return 'edited'
        res = await change(now.version + 1)
      }
    }
    if (res.status === 200) return this.pageOf(res)
    if (res.status === 404) {
      // Cloud has this answer for an account that may no longer change the page, too: the page is gone only if nobody finds it
      if (await this.read(there.id)) throw new PublishProblem('place_closed')
      return 'gone'
    }
    if (title !== there.title && (await this.isTaken(res, title))) return 'taken'
    throw refusal(res)
  }

  /** Pages of this title. Of a Data Center it is asked in just these words: a customer's relay lets no others through (relay/confluence-requests.ts). */
  private called(title: string, status?: 'current'): Promise<SafeResponse> {
    const query = new URLSearchParams(this.cloud ? { title, limit: '1', ...(status && { status }) } : { spaceKey: this.place.key, title, type: 'page', limit: '1' })
    return this.session.request(this.cloud ? `/api/v2/spaces/${encodeURIComponent(this.place.id)}/pages?${query}` : `/rest/api/content?${query}`)
  }

  private async isTaken(res: SafeResponse, title: string): Promise<boolean> {
    if (res.status !== 400 && res.status !== 409) return false
    if (/already exists/i.test(res.text().slice(0, 5000))) return true
    const found = await this.called(title)
    const results = found.status === 200 ? objectOf(found)?.results : null
    return Array.isArray(results) && results.length > 0
  }

  /** Attaches a picture, which has its name from what is in it: one of this name that is there is the same. */
  async attach(id: string, file: { name: string; type: string; bytes: Uint8Array<ArrayBuffer> }): Promise<void> {
    const form = new FormData()
    form.set('file', new Blob([file.bytes], { type: file.type }), file.name)
    form.set('minorEdit', 'true')
    const packed = new Response(form)
    const type = packed.headers.get('content-type')!
    const body = new Uint8Array(await packed.arrayBuffer())
    const path = `/rest/api/content/${encodeURIComponent(id)}/child/attachment`
    // Cloud's PUT also replaces one of the same name; Data Center has only the one that adds
    const res = await this.session.request(path, { method: this.cloud ? 'PUT' : 'POST', headers: { 'content-type': type, 'x-atlassian-token': 'nocheck' }, body, ...WRITE })
    if (res.status === 200 || res.status === 201) return
    if (!this.cloud && res.status === 400 && /same file name|already exists/i.test(res.text().slice(0, 5000))) return
    throw refusal(res)
  }
}

const refusal = (res: SafeResponse) => new PublishProblem(res.status === 403 || res.status === 404 ? 'place_closed' : res.status === 413 ? 'too_large' : 'refused')
