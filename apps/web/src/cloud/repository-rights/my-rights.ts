/**
 * CTL-5: what the signed-in person may not read here, and why (`repositoryRights.mine`; docs/cloud/repository-rights.md), for every page of Cowork that
 * names repositories: the choice of one, the pull requests, the list of the workspaces and the page of one that is closed for them. One reading for all of them,
 * and none while the organisation shows everybody the same list or the feature is switched off.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ClosedPlace, type MyRepositoryRights, type PlatformClient, type RepositoryRightsProblem } from '@nexgile/platform-client'
import type { GuideId } from '../../guides/guides'
import { busyWords, detailsOf, lastWords, reasonOf } from '../../shell/errors'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'

/** So long an answer counts for the next page that asks. The platform asks the Git hosts again by itself. */
export const FRESH_MS = 60_000

type Words = ReturnType<typeof lastWords>

/** Null: not read yet. `failed`: the platform did not say it, so nothing is known, and `why` after Look again. */
export type Reading = { rights: MyRepositoryRights; failed?: false } | { rights: null; failed: boolean; why?: Words } | null

/** What somebody who pressed Look again reads when nothing opened: `still`, or why nobody looked. */
export const outcomeOf = (reading: Reading, still: string): Words => (reading?.failed ? reading.why ?? { key: 'cloud.common.offline' } : { key: still })

type Client = Pick<PlatformClient, 'call'>

export class MyRights {
  private reading: Reading = null
  private readAt = 0
  private running: Promise<Reading> | null = null
  private next: Promise<Reading> | null = null
  /** Why the last question got no answer. What was known before it may still be shown. */
  private unanswered: Words | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly client: Client, private readonly orgId: string, private readonly now: () => number = Date.now) {}

  readonly getSnapshot = (): Reading => this.reading

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    void this.read()
    return () => this.listeners.delete(listener)
  }

  /** What is known, asked for when that is nothing or old. `anew`: a door was closed a moment ago, which nothing from before can say. */
  read(anew = false): Promise<Reading> {
    if (this.running) {
      if (!anew) return this.running
      // the answer that is on its way can be from before the door was closed
      this.next ??= this.running.then(() => {
        this.next = null
        return this.running ?? this.ask('repositoryRights.mine')
      })
      return this.next
    }
    if (!anew && this.reading?.rights && this.now() - this.readAt < FRESH_MS) return Promise.resolve(this.reading)
    return this.ask('repositoryRights.mine')
  }

  /** The Git hosts are asked again now: a right was given there a moment ago. Without an answer it is `failed`, whatever was known before. */
  async look(): Promise<Reading> {
    await this.running
    const reading = await this.ask('repositoryRights.look')
    return this.unanswered ? { rights: null, failed: true, why: this.unanswered } : reading
  }

  private ask(route: 'repositoryRights.mine' | 'repositoryRights.look'): Promise<Reading> {
    this.running = this.client.call(route, { params: { orgId: this.orgId } }).then(
      (rights): Reading => {
        this.readAt = this.now()
        this.unanswered = null
        return { rights }
      },
      // what was known stays: this page says more to a person, and closes nothing
      (error: unknown): Reading => {
        this.unanswered = busyWords(error) ?? lastWords(error)
        return this.reading?.rights ? this.reading : { rights: null, failed: true }
      },
    ).then((reading) => {
      this.running = null
      this.reading = reading
      for (const listener of [...this.listeners]) listener()
      return reading
    })
    return this.running
  }
}

const known = new Map<string, MyRights>()
export function myRightsOf(orgId: string, client: Client = platform): MyRights {
  const store = known.get(orgId) ?? new MyRights(client, orgId)
  known.set(orgId, store)
  return store
}

/** What an empty choice or list of repositories says: that none is connected is not true where the ones that a person may not read are left out. */
export function useNoneWords(orgId: string): typeof NONE | null {
  return useMyRights(orgId).rights && NONE
}
const NONE = { sentence: 'cloud.rights.none', title: 'cloud.rights.noneTitle', about: 'cloud.rights.noneAbout' }

const nobody = () => () => {}
const nothing = (): Reading => null

export interface MyRightsHere {
  /** The feature is on here. Whether the organisation uses it, `rights` says. */
  isAsked: boolean
  reading: Reading
  /** Null while nothing is known, and where everybody sees the same. */
  rights: MyRepositoryRights | null
  isLooking: boolean
  look(): Promise<Reading>
  readAnew(): Promise<Reading>
}

export function useMyRights(orgId: string): MyRightsHere {
  const isAsked = useSetFlag('cloud.repository_rights', orgId)
  const store = useMemo(() => myRightsOf(orgId), [orgId])
  const reading = useSyncExternalStore(isAsked ? store.subscribe : nobody, isAsked ? store.getSnapshot : nothing, nothing)
  const [isLooking, setLooking] = useState(false)
  const look = useCallback(async () => {
    setLooking(true)
    try {
      return await store.look()
    } finally {
      setLooking(false)
    }
  }, [store])
  // Whoever linked their account in another tab comes back to this one
  useEffect(() => {
    if (!isAsked) return
    const again = () => { if (document.visibilityState === 'visible') void store.read() }
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [isAsked, store])
  const readAnew = useCallback(() => store.read(true), [store])
  return { isAsked, reading, rights: reading?.rights?.by === 'person' ? reading.rights : null, isLooking, look, readAnew }
}

/** Why a door is closed for the person, as its refusal says it; null: it is another refusal. */
export function closedOf(error: unknown): ClosedPlace | null {
  if (reasonOf(error) !== 'repository_rights') return null
  const closed = ClosedPlace.safeParse(detailsOf(error).closed)
  return closed.success ? closed.data : null
}

/** The workspace of their own chats, when it is the one that is closed for them: the refusal names it. */
export function closedWorkspaceOf(error: unknown): string | null {
  const { workspaceId } = detailsOf(error)
  return closedOf(error) && typeof workspaceId === 'string' ? workspaceId : null
}

/** A linked account, or a newer sign-in to it, helps against this. */
export const helpsToLink = (why: RepositoryRightsProblem): boolean => why === 'not_linked' || why === 'ended' || why === 'sso'

export const GIT_ACCOUNTS_PATH = '/account/git-accounts'
export const RIGHTS_GUIDE_PATH = '/guides/repository-rights' satisfies `/guides/${GuideId}`
