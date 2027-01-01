/**
 * The list of all work (CLI-8, docs/cloud/all-work.md) in a window: the way to it from everywhere, and in the desktop app its entries, which
 * the main process keeps. The web app has a page of its own for it, so there its host says how many wait and opens it.
 */
import { useCallback, useEffect, useMemo } from 'react'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { withChange } from '@nexgile/shared/all-work/change'
import { addressQueryOf } from '@nexgile/shared/all-work/cloud'
import type { WorkItem } from '@nexgile/shared/all-work/types'
import { allWorkAtom, nextWaitingAskedAtom } from '@/atoms/all-work'
import { projectOpenThreadAtom, projectPageOpenTabsAtom } from '@/atoms/project-page'
import { useAppShellContext } from '@/context/AppShellContext'
import { peekAppHost } from '@/host'
import * as storage from '@/lib/local-storage'
import { navigate, navigateFromHere, routes } from '@/lib/navigate'
import { useChannelAvailable } from './useChannelAvailable'

const neverWaiting = (): number | null => null

export interface AllWorkPlace {
  waiting: number
  /** `goesToNext`: to the next one that waits. */
  open(goesToNext?: boolean): void
}

/** Null: there is no such list here. */
export function useAllWork(): AllWorkPlace | null {
  const host = peekAppHost()?.allWork
  // The host is set once, before the app mounts
  const useWaiting = host?.useWaiting ?? neverWaiting
  const hosts = useWaiting()
  const own = useAtomValue(allWorkAtom)
  const ask = useSetAtom(nextWaitingAskedAtom)
  const open = useCallback((goesToNext = false) => {
    if (host) return host.open(goesToNext)
    navigate(routes.view.allWork())
    if (goesToNext) ask(before => before + 1)
  }, [host, ask])
  const waiting = host ? hosts : own.isOffered ? own.waiting : null
  return useMemo(() => (waiting === null ? null : { waiting, open }), [waiting, open])
}

/** Once for each window of the desktop app. */
export function useWatchAllWork(): void {
  const isThere = useChannelAvailable('allWork:list')
  const store = useStore()
  useEffect(() => {
    const api = window.electronAPI
    if (!isThere || peekAppHost()?.allWork || typeof api?.getAllWork !== 'function') return
    let isOver = false
    const read = () => void api.getAllWork(false).then(list => { if (!isOver) store.set(allWorkAtom, list) }, () => {})
    const off = api.onAllWorkChanged(change => {
      const next = withChange(store.get(allWorkAtom), change)
      if (next) store.set(allWorkAtom, next)
      else read()
    })
    read()
    return () => {
      isOver = true
      off()
    }
  }, [isThere, store])
}

/** Half of the time after which the main process takes a page for closed. */
const STILL_OPEN_MS = 30_000

/** While a page shows the list, and somebody can see it, it is kept as fresh as that needs. */
export function useFreshAllWork(): void {
  const store = useStore()
  useEffect(() => {
    let isOver = false
    const say = () => {
      if (document.hidden) return
      void window.electronAPI.getAllWork(true).then(list => { if (!isOver) store.set(allWorkAtom, list) }, () => {})
    }
    say()
    const timer = setInterval(say, STILL_OPEN_MS)
    document.addEventListener('visibilitychange', say)
    return () => {
      isOver = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', say)
    }
  }, [store])
}

/** Opens a chat or a thread of the list, in this window: that of the computer, or of a cloud workspace, which is added to this computer when it is not there yet. */
export function useOpenWork(): (item: WorkItem, showsChanges?: boolean) => Promise<void> {
  const { t } = useTranslation()
  const { workspaces, activeWorkspaceId, onSelectWorkspace, onRefreshWorkspaces } = useAppShellContext()
  const setPanes = useSetAtom(projectOpenThreadAtom)
  const setTabs = useSetAtom(projectPageOpenTabsAtom)
  return useCallback(async (item, showsChanges = false) => {
    const api = window.electronAPI
    const { at, kind, id, project } = item
    const goFromHere = navigateFromHere()
    try {
      let workspace = at.side === 'cloud'
        ? workspaces.find(({ cloud }) => cloud?.workspaceId === at.workspaceId)
        : workspaces.find(one => one.id === at.workspaceId)
      if (at.side === 'cloud' && !workspace) {
        workspace = await api.addCloudWorkspace({ orgId: at.orgId, orgName: at.orgName, workspaceId: at.workspaceId, name: at.workspaceName })
        await onRefreshWorkspaces?.()
      }
      if (!workspace) return void toast.error(t('allWork.refused.gone'))
      if (workspace.id !== activeWorkspaceId) {
        // The window opens a workspace where it was left. This is where it goes now
        storage.set(storage.KEYS.workspaceUrl, `?ws=${encodeURIComponent(workspace.slug)}&${addressQueryOf(item, showsChanges)}`, workspace.slug)
        return void await onSelectWorkspace(workspace.id)
      }
      if (kind === 'chat' || !project) return void goFromHere(routes.view.allSessions(id))
      const found = await api.getProject(workspace.id, project.id) as { config: { slug: string } } | null
      if (!found) return void toast.error(t('allWork.refused.gone'))
      const { slug } = found.config
      setPanes(before => ({ ...before, [slug]: { threadId: id, ...(showsChanges ? { changes: true } : {}) } }))
      setTabs(before => ({ ...before, [slug]: 'chat' }))
      void api.threads.markRead(workspace.id, slug, [id]).catch(() => {})
      goFromHere(routes.view.projects(slug))
    } catch (error) {
      toast.error(t('allWork.notOpened'), { description: error instanceof Error ? error.message : undefined })
    }
  }, [workspaces, activeWorkspaceId, onSelectWorkspace, onRefreshWorkspaces, setPanes, setTabs, t])
}
