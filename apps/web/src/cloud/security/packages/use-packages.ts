/** What the page "Are we affected?" reads (SCN-4): what is there of packages and weaknesses, the answer to a question, and the repositories with what was read of them. */
import { useCallback, useMemo, useRef } from 'react'
import { PACKAGE_ANSWER_LIMITS as L, type PackageAnswer, type PackageOverview, type PackageRepository } from '@nexgile/platform-client'
import { type Read, useAnswer } from '../../use-answer'
import { type ReadPages, usePages } from '../../use-pages'
import { useStep } from '../../use-step'
import type { SecurityClient } from '../use-findings'

export const useOverview = (client: SecurityClient, orgId: string): Read<PackageOverview> =>
  useAnswer(orgId, (signal) => client.call('security.packages.get', { params: { orgId } }, { signal }))

export interface ReadAnswer extends Read<PackageAnswer> {
  more(): void
  isReadingMore: boolean
  moreFailed: boolean
}

/** The answer with as many rows as were asked for. Reading it again keeps them: no row that somebody looks at goes away. */
export function usePackageAnswer(client: SecurityClient, orgId: string, question: string): ReadAnswer {
  const key = question === '' ? null : question
  const pages = useRef<{ of: string | null; count: number }>({ of: null, count: 1 })
  const ask = useCallback((cursor: string | null, signal?: AbortSignal) => client.call('security.packages.ask', { params: { orgId }, query: { q: question, limit: L.perPage, ...(cursor && { cursor }) } }, signal && { signal }), [client, orgId, question])
  const read = useAnswer<PackageAnswer>(key, async (signal) => {
    if (pages.current.of !== key) pages.current = { of: key, count: 1 }
    let all = await ask(null, signal)
    for (let n = 1; n < pages.current.count && all.nextCursor; n++) all = joined(all, await ask(all.nextCursor, signal))
    return all
  })
  const step = useStep()
  const { value, isOther, put } = read
  const more = () => step.run(async () => {
    if (!value?.nextCursor || isOther) return
    const next = await ask(value.nextCursor)
    if (pages.current.of !== key) return
    pages.current.count += 1
    put(joined(value, next))
  })
  return { ...read, more, isReadingMore: step.busy, moreFailed: step.error !== null }
}
const joined = (all: PackageAnswer, next: PackageAnswer): PackageAnswer => ({ ...next, seconds: all.seconds, items: [...all.items, ...next.items] })

export type RepositoryRow = PackageRepository & { id: string }
export const rowOf = (one: PackageRepository): RepositoryRow => ({ ...one, id: one.repository.id })

export function useRepositories(client: SecurityClient, orgId: string, { query, isUnread }: { query: string; isUnread: boolean }): ReadPages<RepositoryRow> {
  const filter = useMemo(() => ({ limit: 20, ...(query && { q: query }), ...(isUnread && { unread: 'true' as const }) }), [query, isUnread])
  return usePages(`${orgId} ${JSON.stringify(filter)}`, filter.limit, async (cursor, signal) => {
    const page = await client.call('security.packages.repositories', { params: { orgId }, query: { ...filter, ...(cursor && { cursor }) } }, { signal })
    return { ...page, items: page.items.map(rowOf) }
  })
}
