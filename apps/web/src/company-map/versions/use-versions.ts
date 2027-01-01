/** What the tab Versions reads (CMP-7). */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { COMPANY_MAP_VALUE_ROUTES, COMPANY_MAP_VERSION_ROUTES, CompanyMapUses, CompanyMapVersionChanges, CompanyMapVersions, PlatformClient } from '@nexgile/platform-client'
import { type Read, useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { withFirstPage } from './place'

export type VersionsClient = Pick<PlatformClient<typeof COMPANY_MAP_VERSION_ROUTES & typeof COMPANY_MAP_VALUE_ROUTES>, 'call'>

/** An answer that comes in pages. */
export interface Paged<T> extends Omit<Read<T>, 'put' | 'isOther'> {
  /** Why the next page did not come. */
  moreError: unknown
  isMore: boolean
  more(): void
}

/** `join`: what was known, with the first page as it is now. */
function usePaged<T>(key: string, read: (next: string | null, signal?: AbortSignal) => Promise<T>, nextOf: (value: T) => string | null, add: (to: T, page: T) => T, join: (known: T | null, first: T) => T): Paged<T> {
  const first = useAnswer(key, (signal) => read(null, signal))
  const [known, setKnown] = useState<{ key: string; value: T } | null>(null)
  const step = useStep()
  /** What the next page was asked of: a failure of it says nothing about another one. */
  const [asked, setAsked] = useState<string | null>(null)
  const before = known?.key === key ? known.value : null
  const isThere = first.value !== null && !first.isOther
  const value = useMemo(() => (isThere ? join(before, first.value!) : null), [isThere, before, first.value]) // eslint-disable-line react-hooks/exhaustive-deps -- `join` is the same function each time
  const more = () => {
    const next = value && nextOf(value)
    if (!next) return
    setAsked(key)
    step.run(async () => {
      const page = await read(next)
      setKnown((now) => ({ key, value: add(now?.key === key ? now.value : value, page) }))
    })
  }
  return { value, error: first.error, reading: first.reading, again: first.again, more, isMore: step.busy && asked === key, moreError: asked === key ? step.error : null }
}

export function useVersions(client: VersionsClient, orgId: string, entry: string | null): Paged<CompanyMapVersions> {
  return usePaged(
    `${orgId} ${entry ?? ''}`,
    (before, signal) => client.call('companyMapVersions.list', { params: { orgId }, query: { ...(before && { before }), ...(entry && { entry }) } }, signal && { signal }),
    ({ next }) => next, (to, { versions, next }) => ({ versions: [...to.versions, ...versions], next }), withFirstPage,
  )
}

/** `to` null: what counts now. */
export function useChanges(client: VersionsClient, orgId: string, { from, to, entry }: { from: string | null; to: string | null; entry: string | null }): Paged<CompanyMapVersionChanges> {
  return usePaged(
    `${orgId} ${from ?? ''} ${to ?? ''} ${entry ?? ''}`,
    (after, signal) => client.call('companyMapVersions.changes', { params: { orgId }, query: { ...(from && { from }), ...(to && { to }), ...(entry && { entry }), ...(after && { after }) } }, signal && { signal }),
    ({ next }) => next, (all, { entries, next }) => ({ ...all, entries: [...all.entries, ...entries], next }),
    // another version counts by now: what was read after the first page is of the one before
    (known, first) => (known && known.to?.at === first.to?.at && known.from?.at === first.from?.at ? known : first),
  )
}

/** `names`: `number/turnover`. Without one nothing is asked. */
export function useUses(client: VersionsClient | null, orgId: string, names: readonly string[]): Read<CompanyMapUses> {
  const key = names.join()
  const read = useAnswer(client === null || key === '' ? null : `${orgId} ${key}`, (signal) => client!.call('companyMapVersions.uses', { params: { orgId }, query: { entries: key } }, { signal }))
  return read
}

/** False for a moment after something else is shown, so that whoever goes through a list asks no source for each of them. */
export function useRested(what: string, ms = 600): boolean {
  const [rested, setRested] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setRested(what), ms)
    return () => clearTimeout(timer)
  }, [what, ms])
  return rested === what
}

/** Calls at most once in `ms`, however often it is asked. */
export function useSeldom(run: () => void, ms = 400): () => void {
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (turn === 0) return
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  }, [turn]) // eslint-disable-line react-hooks/exhaustive-deps -- the last one that was asked for
  return useCallback(() => setTurn((last) => last + 1), [])
}
