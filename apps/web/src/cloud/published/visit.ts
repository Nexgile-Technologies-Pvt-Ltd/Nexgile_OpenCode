/**
 * Somebody who looks at a published creation (SHW-3): what the platform is asked for them, and what `window.nexgile` of the page is answered.
 *
 * The name of the page is in the body of each request and never in a path, because for a page that is for everybody with the link it is all that opens it.
 */
import type { PublishedPage, PublishedRow, PublishedRowWrite, VisitPublicationResponse, WritePublishedRowsResponse } from '@nexgile/platform-client'
import { validateAiArgs } from '@nexgile/shared/artifacts/ai'
import {
  ArtifactCapabilityRateLimiter, capabilityError, type CapabilityErrorCode, type CapabilityOutcome, capabilityRowsMessage, isArtifactCapability, type OfferedFile, resolveCapabilityCall, validateOfferArgs,
} from '@nexgile/shared/artifacts/capabilities'
import { codeOf, detailString } from '../../shell/errors'
import type { platform } from '../../shell/platform'

export type VisitClient = Pick<typeof platform, 'call' | 'download'>

export interface Visit {
  open(): Promise<VisitPublicationResponse>
  /** The page of the version that `open` named. */
  page(version: number): Promise<string>
  rows(rev: number | undefined): Promise<{ rev: number; collections: Array<{ name: string; rows: PublishedRow[] }> | null }>
  write(writes: PublishedRowWrite[]): Promise<WritePublishedRowsResponse>
  ask(question: { prompt: string; system?: string; maxTokens: number }): Promise<{ text: string }>
}

/** `hasAccount`: signed in. Without an account a page opens only when it is for everybody with the link. */
export function visitOf(client: VisitClient, name: string, hasAccount: boolean): Visit {
  return {
    open: () => client.call(hasAccount ? 'publications.open' : 'publications.linkOpen', { body: { name } }),
    page: async (version) => (await client.download(hasAccount ? 'publications.page' : 'publications.linkPage', { body: { name, version } })).text(),
    rows: (rev) => client.call(hasAccount ? 'publications.rows' : 'publications.linkRows', { body: { name, ...(rev !== undefined && { rev }) } }),
    write: (writes) => client.call(hasAccount ? 'publications.write' : 'publications.linkWrite', { body: { name, writes } }),
    ask: (question) => client.call('publications.ask', { body: { name, ...question } }),
  }
}

export interface PageHooks {
  /** To the page's frame. */
  tell(message: Record<string, unknown>): void
  /** Asks the person whether they want the file, and saves it. */
  offer(file: OfferedFile): Promise<boolean>
  /** The page is not there for them any more. */
  onGone(): void
}

const REFUSED: Record<string, CapabilityErrorCode> = { read_only: 'read_only', bad_request: 'bad_request', too_large: 'too_large', not_found: 'not_found', no_model: 'unavailable', budget: 'unavailable' }
const wordsOf = (error: unknown): string => (error instanceof Error && error.message ? error.message : 'The call failed.')

/** What the page's calls get, and what is kept with the page. One for each page that is shown. */
export class PageHost {
  private readonly limiter = new ArtifactCapabilityRateLimiter()
  private rev: number | undefined
  private rows = new Map<string, PublishedRow[]>()
  private reading: Promise<void> | null = null
  private isOffering = false

  constructor(private readonly visit: Visit, private page: PublishedPage, private readonly html: string, private readonly hooks: PageHooks) {}

  /** `open` was asked again: what others wrote meanwhile is read, and the page hears of it. */
  async look(page: PublishedPage): Promise<void> {
    this.page = page
    // Nobody has read them yet
    if (this.rev === undefined || page.rowsRev === this.rev) return
    await this.read()
  }

  async answer(name: string, method: string, args: unknown[]): Promise<CapabilityOutcome> {
    const resolved = resolveCapabilityCall(this.page.declares.filter(isArtifactCapability), name, method)
    if (!resolved.ok) return resolved
    if (!this.limiter.take('page', method)) return capabilityError('rate_limited', 'This page made too many calls in the last minute. Try again shortly.')
    try {
      switch (resolved.value.capability) {
        case 'db': return await this.db(method, args)
        case 'downloads': return await this.offer(args)
        case 'ai': return await this.ask(args)
        case 'artifact':
          if (method === 'read') return { ok: true, value: { html: this.html, version: this.page.version, name: this.page.title } }
          return capabilityError('unavailable', 'A published page cannot save itself. Change the creation and publish it again.')
        default: return capabilityError('unavailable', 'A published page has no files of the project.')
      }
    } catch (error) {
      return this.refusal(error)
    }
  }

  private refusal(error: unknown): CapabilityOutcome {
    const code = codeOf(error)
    const reason = detailString(error, 'reason')
    if (code === 'not_found') {
      this.hooks.onGone()
      return capabilityError('unavailable', 'This page is not published any more.')
    }
    if (code === 'rate_limited') return capabilityError('rate_limited', 'Too many calls for this page. Try again later.')
    const known = reason === undefined ? undefined : REFUSED[reason]
    if (known) return capabilityError(known, wordsOf(error))
    return code === 'validation_failed' ? capabilityError('bad_request', wordsOf(error)) : capabilityError('failed', 'The call did not work. Try again.')
  }

  /** One after the other: an answer that is older never takes the place of a newer one. */
  private read(): Promise<void> {
    const next = (this.reading ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const isFirst = this.rev === undefined
      const answer = await this.visit.rows(this.rev)
      this.rev = answer.rev
      if (answer.collections === null) return
      const before = this.rows
      this.rows = new Map(answer.collections.map(({ name, rows }) => [name, rows]))
      if (isFirst) return
      const changed = [...new Set([...before.keys(), ...this.rows.keys()])].filter((name) => JSON.stringify(before.get(name) ?? []) !== JSON.stringify(this.rows.get(name) ?? []))
      if (changed.length > 0) this.hooks.tell(capabilityRowsMessage(changed))
    })
    this.reading = next
    return next
  }

  private async db(method: string, [collection, second, third]: unknown[]): Promise<CapabilityOutcome> {
    if (typeof collection !== 'string') return capabilityError('bad_request', `${method} takes a collection.`)
    if (method === 'get' || method === 'list') {
      if (this.rev === undefined) await (this.reading ?? this.read())
      const rows = this.rows.get(collection) ?? []
      if (method === 'list') return { ok: true, value: rows }
      if (typeof second !== 'string') return capabilityError('bad_request', 'get takes a collection and a row id.')
      return { ok: true, value: rows.find((row) => row.id === second)?.data ?? null }
    }
    if (!this.page.mayWrite) return capabilityError('read_only', 'This published page is for reading.')
    const write = { op: method, collection, ...(method === 'add' ? { data: second } : { id: second, ...(method !== 'delete' && { data: third }) }) } as PublishedRowWrite
    const { ids } = await this.visit.write([write])
    // The page reads what it wrote: the answer comes when it is there
    await this.read()
    return { ok: true, value: method === 'add' ? { id: ids[0] } : null }
  }

  private async offer(args: unknown[]): Promise<CapabilityOutcome> {
    const file = validateOfferArgs(args)
    if (!file.ok) return file
    if (this.isOffering) return capabilityError('busy', 'The person is already asked about a file.')
    this.isOffering = true
    try {
      return (await this.hooks.offer(file.value)) ? { ok: true, value: { saved: true } } : capabilityError('cancelled', 'The file was not saved.')
    } finally {
      this.isOffering = false
    }
  }

  private async ask(args: unknown[]): Promise<CapabilityOutcome> {
    if (!this.page.asksModel) return capabilityError('unavailable', 'This published page asks no model.')
    const question = validateAiArgs(args)
    return question.ok ? { ok: true, value: await this.visit.ask(question.value) } : question
  }
}
