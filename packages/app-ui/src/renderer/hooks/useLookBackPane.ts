/** **Look back** for one chat (WIS-6, docs/cloud/look-back.md): whether there is one to look at, and its panel beside the chat. */
import * as React from 'react'
import { useSetAtom, useStore } from 'jotai'
import type { Place } from '@nexgile/shared/look-back/types'
import { chatScrollTargetAtom } from '@/atoms/artifact-panel'
import { lookBackPaneAtom } from '@/atoms/look-back'
import type { SessionMeta } from '@/atoms/sessions'
import { useFeatureOn } from '@/host'
import { navigate, routes } from '@/lib/navigate'
import { hasMessagesMeta } from '@/utils/session'

/** A chat without a message has nothing to look back at. */
export function useCanLookBack(item: Pick<SessionMeta, 'id' | 'hidden' | 'isProcessing' | 'messageCount' | 'lastFinalMessageId'> | undefined): boolean {
  const isOn = useFeatureOn('cloud.look_back')
  return isOn && !!item && !item.hidden && (!!item.isProcessing || !!item.messageCount || hasMessagesMeta(item as SessionMeta))
}

/** Opens the panel beside the chat, and the chat with it. */
export function useOpenLookBack(): (sessionId: string) => void {
  const open = useSetAtom(lookBackPaneAtom)
  const store = useStore()
  return React.useCallback((sessionId: string) => {
    open(sessionId)
    // The panel stands in the chat's page
    queueMicrotask(() => { if (store.get(lookBackPaneAtom) === sessionId) navigate(routes.view.allSessions(sessionId)) })
  }, [open, store])
}

/** Brings a step of a chat into view, in whichever place its transcript is open. */
export function useShowStep(): (sessionId: string, place: Place) => void {
  const show = useSetAtom(chatScrollTargetAtom)
  return React.useCallback((sessionId, { id, call }) => show({ sessionId, step: { id, ...(call ? { call } : {}) } }), [show])
}
