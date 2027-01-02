/**
 * The list of all work in the web app (CLI-8, docs/cloud/all-work.md): the workspaces of every organisation of the person who is signed in.
 *
 * The page's own organisation is asked as every page asks. The others are asked without the tab's answers to a refusal: one that wants its
 * people to sign in through its own provider must not take the tab away from a page of another organisation. The list says it instead.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { answerRefusal, CloudWork, type CloudWorkPace, type PlatformRefusal } from '@nexgile/shared/all-work/cloud'
import type { PlatformClient } from '@nexgile/platform-client'
import { codeOf, reasonOf, statusOf } from '../../shell/errors'
import { createWebPlatformClient, platform } from '../../shell/platform'
import type { Membership } from '../../shell/session'
import { agentsProblem } from '../agents/agents-errors'

export type WorkClient = Pick<PlatformClient, 'call'>
type Pace = Exclude<CloudWorkPace, 'off'>

export function refusalOf(error: unknown): PlatformRefusal | null {
  const [status, code] = [statusOf(error), codeOf(error)]
  return status && code ? { status, code, reason: reasonOf(error) } : null
}

/** What keeps a workspace from starting, or anybody from answering: nothing arrived, and it is not about the role of the person. */
const NOT_ABOUT_THE_PERSON = new Set(['feature_disabled', 'workspace_suspended', 'quota_exceeded', 'capacity_full', 'rate_limited'])

/** Why an answer did not arrive, in words. */
export function answerWords(error: unknown): { key: string; values?: Record<string, string | number> } {
  return NOT_ABOUT_THE_PERSON.has(codeOf(error) ?? '') ? agentsProblem(error) : { key: `allWork.refused.${answerRefusal(refusalOf(error))}` }
}

let others: WorkClient | null = null
const quiet = (): WorkClient => (others ??= createWebPlatformClient({ onUnauthorized() {} }))

export class WebWork {
  private version = 0
  private readonly listeners = new Set<() => void>()
  readonly cloud: CloudWork

  constructor(private readonly orgId: string, own: WorkClient, other: () => WorkClient = own === platform ? quiet : () => own) {
    const asks = (asked: string) => (asked === orgId ? own : other())
    this.cloud = new CloudWork({
      list: (orgId, query, signal) => asks(orgId).call('allWork.list', { params: { orgId }, query }, { signal, retry: false }),
      waiting: async (orgId, signal) => (await asks(orgId).call('allWork.waiting', { params: { orgId } }, { signal, retry: false })).waiting,
      // Somebody pressed a button: what stands in the way of it, such as a sign-in, is shown as everywhere
      answer: async ({ orgId, workspaceId }, body) => (await own.call('allWork.answer', { params: { orgId, workspaceId }, body }, { retry: false })).result,
      refusal: refusalOf,
      changed: () => {
        this.version += 1
        for (const listener of [...this.listeners]) listener()
      },
    })
  }

  setMemberships(memberships: readonly Membership[]): void {
    // The page's own first, as the person came from there
    const open = memberships.filter(({ suspended }) => !suspended).sort((one, other) => Number(other.orgId === this.orgId) - Number(one.orgId === this.orgId))
    this.cloud.setOrganisations(open.map(({ orgId: id, slug, name }) => ({ id, slug, name })))
  }

  /** `pace`: how a tab that is looked at asks. One in the background only counts. */
  start(pace: Pace): () => void {
    const follow = () => this.cloud.setPace(document.hidden ? 'count' : pace)
    follow()
    document.addEventListener('visibilitychange', follow)
    return () => {
      document.removeEventListener('visibilitychange', follow)
      this.cloud.setPace('off')
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly snapshot = (): number => this.version
}

export function useCloudWork(orgId: string, memberships: readonly Membership[], pace: Pace, client: WorkClient = platform): CloudWork {
  const work = useMemo(() => new WebWork(orgId, client), [orgId, client])
  useSyncExternalStore(work.subscribe, work.snapshot, work.snapshot)
  useEffect(() => work.setMemberships(memberships), [work, memberships])
  useEffect(() => work.start(pace), [work, pace])
  return work.cloud
}

/** The number alone, for the pages with a way to the list. */
export function countWork(orgId: string, memberships: readonly Membership[], say: (waiting: number) => void): () => void {
  const work = new WebWork(orgId, platform)
  work.setMemberships(memberships)
  const forget = work.subscribe(() => say(work.cloud.waiting))
  const stop = work.start('count')
  return () => {
    forget()
    stop()
  }
}

/** The number on the icon of the installed app. Browsers without one do not have this. */
export function useAppBadge(count: number): void {
  useEffect(() => {
    const icon = navigator as Navigator & { setAppBadge?(count: number): Promise<void>; clearAppBadge?(): Promise<void> }
    void (count ? icon.setAppBadge?.(count) : icon.clearAppBadge?.())?.catch(() => {})
  }, [count])
}
