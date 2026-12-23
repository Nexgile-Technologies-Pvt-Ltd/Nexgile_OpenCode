/**
 * The variants of the project whose page this is (SCP-10, `specs.variants.get`): shared by the bar above a document, the
 * dialog for a rule, the checks, the downloads and the tests. Read when the first of them asks, again after a change of
 * the list and when the window gets the focus back. One store per project for the page's life; nothing is offered while it
 * is not read, or when the read is refused.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { PlatformClient, SpecVariants } from '@nexgile/platform-client'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { flagsStore, useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { onProjectEvent } from '../versions/store'
import { VARIANTS_FLAG } from './flag'

/** Several events, one read. */
export const VARIANTS_SETTLE_MS = 300
const NONE: ProjectVariants = []

type Client = Pick<PlatformClient, 'call'>
export interface ProjectVariantsOptions {
  client: Client
  orgId: string
  projectId: string
  onEvent?: typeof onProjectEvent
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
  settleMs?: number
}

export function createProjectVariants({ client, orgId, projectId, onEvent = onProjectEvent, win = typeof window === 'undefined' ? null : window, settleMs = VARIANTS_SETTLE_MS }: ProjectVariantsOptions) {
  /** Stays the same object while nothing in it changes. */
  let variants = NONE
  let version = -1
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let followers = 0
  let stopWatch: (() => void) | null = null
  const listeners = new Set<() => void>()
  /** What a read or a change answered. */
  const take = (read: Pick<SpecVariants, 'enabled' | 'dimensions' | 'version'>) => {
    const now = read.enabled ? read.version : -1
    if (now === version) return
    version = now
    variants = read.enabled && read.dimensions.length > 0 ? read.dimensions : NONE
    for (const listener of [...listeners]) listener()
  }
  const refresh = async (): Promise<void> => {
    const mine = ++asked
    try {
      const read = await client.call('specs.variants.get', { params: { orgId, projectId } })
      if (mine === asked) take(read)
    } catch {
      // refused, offline or slow: what is known stays until the next read
    }
  }
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = null
      void refresh()
    }, settleMs)
  }
  const watch = (): (() => void) => {
    win?.addEventListener('focus', soon)
    const stop = onEvent(orgId, projectId, (event) => {
      if (event.type === 'variants.changed') soon()
    })
    return () => {
      win?.removeEventListener('focus', soon)
      stop()
      if (timer) clearTimeout(timer)
      timer = null
    }
  }
  return {
    variants: () => variants,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    refresh,
    /** The list as a save answered it: nothing older that is still on its way counts. */
    saved(value: SpecVariants) {
      asked += 1
      take(value)
    },
    /** Reads it and keeps it up to date until the last one that asked for it calls the function returned. */
    follow(): () => void {
      followers += 1
      if (followers === 1) {
        stopWatch = watch()
        void refresh()
      }
      let isOver = false
      return () => {
        if (isOver) return
        isOver = true
        followers -= 1
        if (followers > 0) return
        stopWatch?.()
        stopWatch = null
      }
    },
  }
}
export type ProjectVariantsStore = ReturnType<typeof createProjectVariants>

const stores = new Map<string, ProjectVariantsStore>()
export function projectVariantsFor(client: Client, orgId: string, projectId: string): ProjectVariantsStore {
  const key = `${orgId}:${projectId}`
  let store = stores.get(key)
  if (!store) stores.set(key, (store = createProjectVariants({ client, orgId, projectId })))
  return store
}
/** The stores are made again (a hot reload, tests). */
export const resetProjectVariants = (): void => stores.clear()

/**
 * The variants of a project; none while the switch is off, and where nobody asks (`projectId` null: a document that is
 * only shared with the person, a guest, somebody with a part of the project).
 */
export function useProjectVariants(orgId: string, projectId: string | null, client: Client = platform): ProjectVariants {
  const isOn = useFlag(VARIANTS_FLAG, projectId === null ? null : orgId) && projectId !== null
  const store = projectId === null ? null : projectVariantsFor(client, orgId, projectId)
  useEffect(() => (isOn ? store?.follow() : undefined), [isOn, store])
  const read = () => store?.variants() ?? NONE
  const known = useSyncExternalStore((listener) => store?.subscribe(listener) ?? (() => {}), read, read)
  return isOn ? known : NONE
}

/** For the checks of a document: its project's variants, and `changed` when they are others. Null where nobody may read them. */
export function followProjectVariants(client: Client, target: { orgId: string; projectId?: string | undefined; part?: boolean | undefined }, changed: () => void): { variants(): ProjectVariants; stop(): void } | null {
  if (!target.projectId || target.part || !flagsStore.isOn(target.orgId, VARIANTS_FLAG)) return null
  const store = projectVariantsFor(client, target.orgId, target.projectId)
  const stopListening = store.subscribe(changed)
  const stopFollowing = store.follow()
  return {
    variants: store.variants,
    stop: () => {
      stopListening()
      stopFollowing()
    },
  }
}
