/**
 * The test sets of features that use AI in the project whose page this is (DSI-7, `specs.aiTestSets.list`): shared by the
 * checks of a document, the choice of quality targets and the dialog **AI behaviour**. Read when the first of them asks, again
 * after a test set or a run changed and when the window gets the focus back. One store per project for the page's life. While it is not read, or
 * when the read is refused, nothing is known (`null`), which is not the same as none.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { AiTestSetSummary, PlatformClient } from '@nexgile/platform-client'
import { aiBehaviorOf, isAiTargetName, type AiTestSetFacts } from '@nexgile/spec-model/ai-behavior'
import { readQualityNote } from '@nexgile/spec-model/quality-note'
import { flagsStore, useFlag } from '../../../shell/flags'
import { platform } from '../../../shell/platform'
import { onProjectEvent } from '../../versions/store'

export const AI_FEATURES_FLAG = 'specs.ai_features'
/** Several events, one read. */
export const TEST_SETS_SETTLE_MS = 300
const CHANGES = /^specs\.ai_test_(set|result)\./

type Client = Pick<PlatformClient, 'call'>
export interface ProjectTestSetsOptions {
  client: Client
  orgId: string
  projectId: string
  onEvent?: typeof onProjectEvent
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
  settleMs?: number
}

export function createProjectTestSets({ client, orgId, projectId, onEvent = onProjectEvent, win = typeof window === 'undefined' ? null : window, settleMs = TEST_SETS_SETTLE_MS }: ProjectTestSetsOptions) {
  /** Stays the same object while nothing in it changes. */
  let sets: readonly AiTestSetSummary[] | null = null
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let followers = 0
  let stopWatch: (() => void) | null = null
  const listeners = new Set<() => void>()
  const refresh = async (): Promise<void> => {
    const mine = ++asked
    try {
      const { items } = await client.call('specs.aiTestSets.list', { params: { orgId, projectId } })
      if (mine !== asked || (sets && JSON.stringify(sets) === JSON.stringify(items))) return
      sets = items
      for (const listener of [...listeners]) listener()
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
      if (CHANGES.test(event.verb)) soon()
    })
    return () => {
      win?.removeEventListener('focus', soon)
      stop()
      if (timer) clearTimeout(timer)
      timer = null
    }
  }
  return {
    sets: () => sets,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Reads them and keeps them up to date until the last one that asked for it calls the function returned. */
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
export type ProjectTestSets = ReturnType<typeof createProjectTestSets>

const stores = new Map<string, ProjectTestSets>()
function testSetsFor(client: Client, orgId: string, projectId: string): ProjectTestSets {
  const key = `${orgId}:${projectId}`
  let store = stores.get(key)
  if (!store) stores.set(key, (store = createProjectTestSets({ client, orgId, projectId })))
  return store
}
/** The stores are made again (tests). */
export const resetProjectTestSets = (): void => stores.clear()

/** The project's test sets; null while they are not known, are turned off, or nobody asks (`projectId` null: a guest, or somebody with a part of the project). */
export function useProjectTestSets(orgId: string, projectId: string | null, client: Client = platform): readonly AiTestSetSummary[] | null {
  const isOn = [useFlag(AI_FEATURES_FLAG, projectId === null ? null : orgId), useFlag('specs.tests', projectId === null ? null : orgId)].every(Boolean) && projectId !== null
  const store = projectId === null ? null : testSetsFor(client, orgId, projectId)
  useEffect(() => (isOn ? store?.follow() : undefined), [isOn, store])
  const read = () => store?.sets() ?? null
  const known = useSyncExternalStore((listener) => store?.subscribe(listener) ?? (() => {}), read, read)
  return isOn ? known : null
}

/** Whether a requirements document says something about an AI: only then are the project's test sets read. */
export const usesAi = (markdown: string): boolean =>
  aiBehaviorOf(markdown) !== null || markdown.split('\n').some((line) => line.includes('_') && isAiTargetName(readQualityNote(line.trim())?.name ?? ''))

const factsOf = (sets: readonly AiTestSetSummary[]): AiTestSetFacts[] => sets.map((s) => ({ name: s.name, cases: s.cases, latest: s.latest && { model: s.latest.model, counts: s.latest.counts } }))

/**
 * For the checks of a requirements document: what they ask about the project's test sets, once `facts` is asked for (most documents say
 * nothing about AI), and `changed` when it is something else. Null where nobody may read them.
 */
export function followTestSets(client: Client, target: { orgId: string; projectId?: string | undefined; part?: boolean | undefined }, changed: () => void): { facts(): AiTestSetFacts[] | null; stop(): void } | null {
  if (!target.projectId || target.part || !flagsStore.isOn(target.orgId, AI_FEATURES_FLAG) || !flagsStore.isOn(target.orgId, 'specs.tests')) return null
  const store = testSetsFor(client, target.orgId, target.projectId)
  let stops: Array<() => void> = []
  return {
    facts: () => {
      if (stops.length === 0) stops = [store.subscribe(changed), store.follow()]
      const sets = store.sets()
      return sets && factsOf(sets)
    },
    stop: () => {
      for (const stop of stops) stop()
    },
  }
}
