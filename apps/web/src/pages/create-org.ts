/**
 * The organisation form's rules (WEB-03 step 6), apart from the page so they are unit-tested:
 *
 * - Name: 1 to 80 characters after trimming, no control characters (PLT-04's `OrgName`); URL name:
 *   PLT-13's `Slug` form (3 to 40 of a-z, 0-9 and inner `-`). Either fault shows under its field
 *   and sends nothing.
 * - One `Idempotency-Key` per form, made when it opens and sent on every submit (the route is
 *   `idempotency: 'supported'`), and no second request while one is in flight: a double click or a
 *   retry after a lost answer makes one organisation.
 * - The answer's `code` picks the message: 409 `slug_taken` and a refused (reserved) slug under the
 *   URL name; 402 `orgs_per_user` with its `max`; 429 with its `Retry-After` (the button stays
 *   disabled until then); anything else `web.common.unexpected` with the `requestId`.
 * - On success: the new organisation becomes the session's current one, the session is read again
 *   and the tab goes to `/o/<slug>/agents`.
 */
import { createIdempotencyKey, type PlatformClient } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, invalidFields, isHandledBySession, reasonOf, requestIdOf, retryAfterOf } from '../shell/errors'
import { isSlugShape, slugFromName } from '../shell/slug'

export const ORG_NAME_MAX = 80

export type NameFault = 'required' | 'tooLong' | 'invalid'
export type SlugFault = 'required' | 'invalid'

export interface FieldFaults {
  name?: NameFault
  slug?: SlugFault
}

export function checkName(name: string): NameFault | undefined {
  const trimmed = name.trim()
  if (trimmed.length === 0) return 'required'
  if (trimmed.length > ORG_NAME_MAX) return 'tooLong'
  if (/\p{Cc}/u.test(trimmed)) return 'invalid'
  return undefined
}

export function checkSlug(slug: string): SlugFault | undefined {
  if (slug.length === 0) return 'required'
  return isSlugShape(slug) ? undefined : 'invalid'
}

/** Whether the URL name goes on following the name while that is typed: until it has one of its own, and again once that is emptied. */
export function followsName(slug: string, name: string): boolean {
  return slug === '' || slug === slugFromName(name)
}

export function checkCreateOrg(values: { name: string; slug: string }): FieldFaults {
  const faults: FieldFaults = {}
  const name = checkName(values.name)
  const slug = checkSlug(values.slug)
  if (name) faults.name = name
  if (slug) faults.slug = slug
  return faults
}

/** A refusal to show: under a field, or above the button; `retryAfterSeconds` keeps the button disabled. */
export interface CreateOrgProblem {
  field?: 'name' | 'slug'
  key: string
  values?: Record<string, string | number>
  retryAfterSeconds?: number
  /** Beside the taken URL name: one that is free. */
  freeSlug?: string
}

/** The words for a URL name that is taken, with the free one that the platform found beside it. */
export function slugTakenProblem(error: unknown): { field: 'slug'; key: string; values?: { slug: string }; freeSlug?: string } {
  const free = detailString(error, 'suggestedSlug')
  return free && isSlugShape(free)
    ? { field: 'slug', key: 'web.orgs.create.slugTakenFree', values: { slug: free }, freeSlug: free }
    : { field: 'slug', key: 'web.orgs.create.slugTaken' }
}

/** The message for an `orgs.create` error (PLT-04's codes). */
export function createOrgProblem(error: unknown): CreateOrgProblem {
  const code = codeOf(error)
  if (code === 'conflict' && reasonOf(error) === 'slug_taken') return slugTakenProblem(error)
  if (code === 'validation_failed') {
    // A reserved slug such as `api`: the server's 400, or the client's own schema check before sending
    const fields = invalidFields(error)
    if (fields.includes('slug')) return { field: 'slug', key: 'web.orgs.create.slugReserved' }
    if (fields.includes('name')) return { field: 'name', key: 'web.orgs.create.nameInvalid' }
  }
  if (reasonOf(error) === 'company_only') return { key: 'web.company.only.line' }
  if (code === 'quota_exceeded' && detailString(error, 'limit') === 'orgs_per_user') {
    const max = detailNumber(error, 'max')
    return max === undefined ? { key: 'web.orgs.create.limitReachedNoMax' } : { key: 'web.orgs.create.limitReached', values: { max } }
  }
  if (code === 'rate_limited') {
    const seconds = retryAfterOf(error)
    return { key: 'web.common.rateLimited', values: { seconds }, retryAfterSeconds: seconds }
  }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}

export type CreateOrgOutcome =
  | { kind: 'invalid'; faults: FieldFaults }
  | { kind: 'busy' }
  | { kind: 'created'; slug: string; orgId: string }
  | { kind: 'failed'; problem: CreateOrgProblem }
  /** A 401: the session signs the tab out or in again; the form shows nothing. */
  | { kind: 'handled' }

export interface CreateOrgDeps {
  client: Pick<PlatformClient, 'call'>
  /** `sessionStore.setCurrentOrg`: makes the new organisation current and reads the session again. */
  setCurrentOrg(orgId: string): Promise<void>
  now?: () => number
  newKey?: () => string
}

const FREE_TRIES = 3

/** One open form: its idempotency key, whether a request is in flight, how long a 429 holds it. */
export class CreateOrgForm {
  readonly idempotencyKey: string
  private busy = false
  private holdUntil = 0
  private readonly now: () => number

  constructor(private readonly deps: CreateOrgDeps) {
    this.idempotencyKey = (deps.newKey ?? createIdempotencyKey)()
    this.now = deps.now ?? (() => Date.now())
  }

  get inFlight(): boolean {
    return this.busy
  }

  /** Seconds left of a 429's wait (0 when the form may send). */
  heldSeconds(): number {
    return Math.max(0, Math.ceil((this.holdUntil - this.now()) / 1000))
  }

  /**
   * `isMadeUp`: the URL name came from the name, and nobody typed it. When it is taken, the free one that the platform found is asked for at
   * once (QAL-1): somebody who never saw the word "URL name" has nothing to decide about it.
   */
  async submit(values: { name: string; slug: string; isMadeUp?: boolean }): Promise<CreateOrgOutcome> {
    if (this.busy || this.heldSeconds() > 0) return { kind: 'busy' }
    const faults = checkCreateOrg(values)
    if (faults.name || faults.slug) return { kind: 'invalid', faults }
    this.busy = true
    try {
      const org = await this.create(values.name.trim(), values.slug, values.isMadeUp ? FREE_TRIES : 0)
      try {
        await this.deps.setCurrentOrg(org.id)
      } catch {
        // Created all the same: its page switches to it (OrgRoute)
      }
      return { kind: 'created', slug: org.slug, orgId: org.id }
    } catch (error) {
      if (isHandledBySession(error)) return { kind: 'handled' }
      const problem = createOrgProblem(error)
      if (problem.retryAfterSeconds) this.holdUntil = this.now() + problem.retryAfterSeconds * 1000
      return { kind: 'failed', problem }
    } finally {
      this.busy = false
    }
  }

  /** `tries`: how often a free URL name takes the place of one that is taken; somebody else may take that one meanwhile. */
  private async create(name: string, slug: string, tries: number): Promise<{ id: string; slug: string }> {
    try {
      return (await this.deps.client.call('orgs.create', { body: { name, slug } }, { idempotencyKey: this.idempotencyKey })).org
    } catch (error) {
      const free = tries > 0 ? createOrgProblem(error).freeSlug : undefined
      if (!free) throw error
      return this.create(name, free, tries - 1)
    }
  }
}
