/**
 * paginate(): every item of a list route, page after page, following `nextCursor` until it is null.
 *
 *   for await (const member of paginate(client, 'orgs.members.list', { params: { orgId } })) { … }
 *
 * `maxPages` (default 100) stops a runaway list; a server that answers the cursor it was given stops too.
 */
import type { z } from 'zod'
import type { RouteTable } from './define.ts'
import type { CallOptions, JsonRouteId, PlatformClient, RouteInput } from './client.ts'
import type { Routes } from './routes.ts'

export const DEFAULT_MAX_PAGES = 100

/** Routes whose response is a `Page` (`items` and `nextCursor`) and whose query takes a `cursor`. */
export type PaginatedRouteId<T extends RouteTable> = {
  [K in JsonRouteId<T>]: T[K] extends { response: infer S extends z.ZodType; query: infer Q extends z.ZodType }
    ? z.output<S> extends { items: readonly unknown[]; nextCursor: string | null }
      ? z.input<Q> extends { cursor?: string } | undefined
        ? K
        : never
      : never
    : never
}[JsonRouteId<T>]

/** The type of one item of a paginated route. */
export type PageItem<R> = R extends { response: infer S extends z.ZodType } ? (z.output<S> extends { items: ReadonlyArray<infer I> } ? I : never) : never

export interface PaginateOptions extends Pick<CallOptions, 'signal'> {
  /** Stop after this many pages (default 100). */
  maxPages?: number
}

export async function* paginate<T extends RouteTable = Routes, R extends PaginatedRouteId<T> = PaginatedRouteId<T>>(
  client: PlatformClient<T>,
  id: R,
  input: RouteInput<T[R]>,
  options: PaginateOptions = {},
): AsyncGenerator<PageItem<T[R]>, void, undefined> {
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new TypeError('paginate: maxPages must be a whole number of at least 1')
  const given = input as { params?: unknown; query?: Record<string, unknown>; body?: unknown }
  let cursor = given.query?.cursor as string | undefined
  for (let page = 0; page < maxPages; page++) {
    const query = { ...(given.query ?? {}), ...(cursor !== undefined ? { cursor } : {}) }
    const next = { ...given, query } as RouteInput<T[R]>
    const result = (await client.call(id, next, options.signal ? { signal: options.signal } : {})) as { items: PageItem<T[R]>[]; nextCursor: string | null }
    for (const item of result.items) yield item
    if (result.nextCursor === null || result.nextCursor === cursor) return
    cursor = result.nextCursor
  }
}
