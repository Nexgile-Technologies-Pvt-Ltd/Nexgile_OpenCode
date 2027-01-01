/** What the list and the page of pull requests read from the platform (PRQ-4). */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PullRequestCommitsAnswer, PullRequestEntry, PullRequestExplanation, PullRequestFile, PullRequestFilesAnswer, PullRequestListAnswer, PullRequestPageAnswer, PullRequestSearchAnswer } from '@nexgile/platform-client'
import { useAnswer, type Read } from '../use-answer'
import { useRows, type Rows } from '../use-rows'
import type { Asked } from './address'
import { createDifferences, type Difference, type Differences, type PullRequestClient } from './differences'
import { pullRequestRefusal } from './problems'

export type { PullRequestClient } from './differences'
export interface At {
  orgId: string
  repositoryId: string
  number: number
}

export type ListAbout = Omit<PullRequestListAnswer, 'items' | 'nextCursor'>
const idOf = ({ repository, number }: PullRequestEntry) => `${repository.id}/${number}`

/** The rows of the list, and what the platform says about all of them. */
export function useList(client: PullRequestClient, orgId: string, asked: Asked): Rows<PullRequestEntry> & { about: ListAbout | null } {
  const [about, setAbout] = useState<ListAbout | null>(null)
  const { view, repository, query, checks, review, sort } = asked
  const rows = useRows<PullRequestEntry>(
    JSON.stringify([view, repository, query, checks, review, sort]),
    async ({ cursor }, signal) => {
      const { items, nextCursor, ...rest } = await client.call(
        'pullRequests.list', { params: { orgId }, query: { view, sort, ...(repository && { repositoryId: repository }), ...(query && { query }), ...(checks && { checks }), ...(review && { review }), ...(cursor && { cursor }) } }, { signal },
      )
      if (!signal.aborted && !cursor) setAbout(rest)
      return { items, nextCursor }
    },
    idOf,
  )
  return { ...rows, about: rows.items === null ? null : about }
}

export const usePullRequest = (client: PullRequestClient, at: At): Read<PullRequestPageAnswer> =>
  useAnswer(`${at.repositoryId}/${at.number}`, (signal) => client.call('pullRequests.get', { params: at }, { signal }))
export const useCommits = (client: PullRequestClient, at: At, head: string | null): Read<PullRequestCommitsAnswer> =>
  useAnswer(head, (signal) => client.call('pullRequests.commits', { params: at, query: { head: head! } }, { signal }))
export const useFiles = (client: PullRequestClient, at: At, head: string | null): Read<PullRequestFilesAnswer> =>
  useAnswer(head, (signal) => client.call('pullRequests.files', { params: at, query: { head: head! } }, { signal }))
export const useExplanation = (client: PullRequestClient, at: At, head: string | null): Read<PullRequestExplanation> =>
  useAnswer(head, async (signal) => (await client.call('pullRequests.explanation', { params: at, query: { head: head! } }, { signal })).explanation)
/** What the words find in all differences; fewer than two letters ask nothing. */
export const useHits = (client: PullRequestClient, at: At, head: string | null, words: string): Read<PullRequestSearchAnswer> =>
  useAnswer(head !== null && words.length > 1 ? `${head} ${words}` : null, (signal) => client.call('pullRequests.search', { params: at, query: { head: head!, q: words } }, { signal }))
/** How many wait for this person, for the way back to the list. */
export const useWaiting = (client: PullRequestClient, orgId: string, isAsked: boolean): number =>
  useAnswer(isAsked ? orgId : null, async (signal) => (await client.call('pullRequests.list', { params: { orgId }, query: { view: 'waits' } }, { signal })).counts.waits).value ?? 0

export function useDifferences(client: PullRequestClient, { orgId, repositoryId, number }: At, head: string | null, onMoved: () => void): Differences | null {
  const moved = useRef(onMoved)
  moved.current = onMoved
  const all = useMemo(() => (head === null ? null : createDifferences({ client, at: { orgId, repositoryId, number }, head, onMoved: () => moved.current() })), [client, orgId, repositoryId, number, head])
  // what the page before asked for is of no use to anybody
  useEffect(() => () => all?.stop(), [all])
  return all
}
export function useDifference(all: Differences, file: number, isWanted: boolean): Difference {
  useEffect(() => { if (isWanted) all.want(file) }, [all, file, isWanted])
  return useSyncExternalStore(all.subscribe, () => all.of(file), () => all.of(file))
}

/**
 * Marks files as read or not. The mark stands on the page at once, and goes back when the platform refuses it. What one person presses quickly goes out in
 * its order, so the last press is what stays.
 */
export function useReadMarks(client: PullRequestClient, { orgId, repositoryId, number }: At, read: Read<PullRequestFilesAnswer>): { answer: PullRequestFilesAnswer | null; mark(files: readonly PullRequestFile[], isRead: boolean): Promise<boolean>; error: unknown } {
  const [waits, setWaits] = useState<ReadonlyMap<string, { digest: string; isRead: boolean; turn: number }>>(new Map())
  const [error, setError] = useState<unknown>(null)
  const last = useRef<Promise<void>>(Promise.resolve())
  const turns = useRef(0)
  const { value, isOther, put, again } = read
  const now = useRef({ value, isOther, put, again })
  now.current = { value, isOther, put, again }
  const answer = useMemo(() => {
    if (!value || waits.size === 0) return value
    return { ...value, files: value.files.map((file) => { const mine = waits.get(file.path); return mine && mine.digest === file.digest && mine.isRead !== file.isRead ? { ...file, isRead: mine.isRead } : file }) }
  }, [value, waits])
  const head = value?.head
  const mark = useCallback((files: readonly PullRequestFile[], isRead: boolean) => {
    if (!head || files.length === 0) return Promise.resolve(false)
    const turn = ++turns.current
    const changed = files.map(({ path, digest }) => ({ path, digest }))
    setError(null)
    setWaits((all) => new Map([...all, ...changed.map(({ path, digest }) => [path, { digest, isRead, turn }] as const)]))
    // a later press of the same file has its own
    const end = () => setWaits((all) => new Map([...all].filter(([, one]) => one.turn !== turn)))
    const kept = last.current.then(async () => {
      try {
        await client.call('pullRequests.readFiles', { params: { orgId, repositoryId, number }, body: { head, files: changed, isRead } })
        const { value: here, isOther: isOld, put: take } = now.current
        const marked = new Map(changed.map(({ path, digest }) => [path, digest]))
        if (here && !isOld && here.head === head) take({ ...here, files: here.files.map((file) => (marked.get(file.path) === file.digest ? { ...file, isRead } : file)) })
        end()
        return true
      } catch (failed) {
        end()
        setError(failed)
        if (pullRequestRefusal(failed).newHead !== undefined) now.current.again()
        return false
      }
    })
    last.current = kept.then(() => undefined)
    return kept
  }, [client, orgId, repositoryId, number, head])
  return { answer, mark, error }
}
