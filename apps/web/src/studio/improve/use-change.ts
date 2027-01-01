/** The change that is open on a page, whether it is reached from a group of the newest look (QUA-5) or from a finding (EVA-7): how it goes, and every step that a person can take with it. */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProposedEdit } from '@nexgile/agent-spec/improve'
import type { StudioImproveChange, StudioImproveChangeLook, StudioImproveChangeNew } from '@nexgile/platform-client'
import { reasonOf } from '../../shell/errors'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { untilGone } from '../studio-errors'
import { useKept } from '../tests/use-kept'
import { isOpen } from './improve'
import { improveProblem } from './words'

/** So often something that is under way is looked at again. */
export const AGAIN_MS = 2_000

export function useAgain(isWanted: boolean, again: () => void, ms: number): void {
  useEffect(() => {
    if (!isWanted) return
    const timer = setInterval(again, ms)
    return () => clearInterval(timer)
  }, [isWanted, again, ms])
}

/** Another branch of the project: a new one, or one that is there, with the version that the person sees. */
export type Into = { name: string } | { branchId: string; version: number }
export type Begins = { usd: string; ways: number; own?: ProposedEdit[] }

interface Asked {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** As the page around it knows it. Null: none was tried. */
  known: Pick<StudioImproveChange, 'id' | 'state'> | null
  /** What a new one is for. Null: none can be tried now. */
  about: Pick<StudioImproveChangeNew, 'lookId' | 'group' | 'findingId' | 'version'> | null
  /** Reads the page around it again. */
  pageAgain(): void
  /** Reads the project again: it has another version. */
  onReload(): Promise<void>
  onSay(words: string | null): void
}

export function useChange({ client, params, known, about, pageAgain, onReload, onSay }: Asked) {
  const { t } = useTranslation()
  const { orgId, projectId } = params
  const changeId = known?.id ?? null
  const ask = useCallback((signal: AbortSignal) => client.call('studio.improve.get', { params: { orgId, projectId, changeId: changeId! } }, { signal }), [client, orgId, projectId, changeId])
  const answer = useKept(changeId === null ? null : ask)
  // the answer about the one before stays until the next one is there, but it is not that of this one
  const look: StudioImproveChangeLook | null = answer.value?.change.id === changeId ? answer.value : null
  const isTrying = look !== null && isOpen(look.change)
  const { again: lookAgain } = answer
  useAgain(isTrying, lookAgain, AGAIN_MS)
  // the page says how it ended a moment before or after the change itself does
  const isBehind = look !== null && known?.state !== look.change.state
  useAgain(isBehind && !isTrying, pageAgain, AGAIN_MS)
  const isSaidOver = known !== null && !isOpen(known) && isTrying
  useEffect(() => { if (isSaidOver) lookAgain() }, [isSaidOver, lookAgain])

  const [dialog, setDialog] = useState<'own' | 'no' | 'into' | null>(null)
  const once = useOnce()
  const refresh = () => {
    pageAgain()
    if (changeId !== null) lookAgain()
  }
  const doing = useStep(refresh, improveProblem)
  const begin = async (asked: Begins) => {
    const body = { ...about!, ...asked }
    await once(body, (idempotencyKey) => client.call('studio.improve.start', { params: { orgId, projectId }, body }, { idempotencyKey }))
    pageAgain()
  }
  // somebody saved a version since: what the project shows is that one
  const isOldPage = reasonOf(doing.error) === 'changed'
  useEffect(() => { if (isOldPage) void onReload() }, [isOldPage, onReload])
  return {
    look, error: answer.error, lookAgain, refresh, doing, once, dialog, setDialog,
    propose: (asked: Begins) => void doing.run('propose', async () => {
      onSay(null)
      await begin(asked)
      onSay(t('studio.improve.did.started'))
    }),
    /** With a person's own words. It throws, so that their dialog says what is wrong. */
    tryOwn: async (own: ProposedEdit[], usd: string) => {
      await begin({ own, usd, ways: 1 })
      setDialog(null)
      onSay(t('studio.improve.did.started'))
    },
    stop: (orderId: string) => void doing.run('stop', async () => {
      await client.call('studio.improve.stop', { params: { orgId, projectId, orderId } })
      refresh()
      onSay(t('studio.improve.did.stopped'))
    }),
    take: () => void doing.run('take', async () => {
      onSay(null)
      const { version } = await client.call('studio.improve.take', { params: { orgId, projectId, changeId: changeId! }, body: { newestVersion: look!.newestVersion } })
      refresh()
      await onReload()
      onSay(t('studio.improve.did.taken', { version }))
    }),
    /** Into another branch (END-2). It throws, so that the dialog says what is wrong. */
    takeInto: async (into: Into, name: string) => {
      onSay(null)
      try {
        const { version } = await client.call('studio.improve.take', { params: { orgId, projectId, changeId: changeId! }, body: { newestVersion: look!.newestVersion, into } })
        setDialog(null)
        refresh()
        onSay(t('studio.improve.did.takenInto', { version, branch: name }))
      } catch (error) {
        refresh()
        if (reasonOf(error) === 'changed') void onReload()
        throw error
      }
    },
    refuse: async (why: string) => {
      await client.call('studio.improve.refuse', { params: { orgId, projectId, changeId: changeId! }, body: { why } })
      setDialog(null)
      refresh()
      onSay(t('studio.improve.did.refused'))
    },
    allow: (decisionId: string) => void doing.run('allow', async () => {
      await untilGone(client.call('studio.improve.allow', { params: { orgId, projectId, decisionId } }))
      refresh()
      onSay(t('studio.improve.did.allowed'))
    }),
  }
}
export type OpenChange = ReturnType<typeof useChange>
