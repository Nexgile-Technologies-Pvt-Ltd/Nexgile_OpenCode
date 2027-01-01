/**
 * What the web host adds to a workspace for sharing one of its chats, behind `cloud.shared_chats` (SHW-4, docs/cloud/share-a-chat.md): whether **Share** is there, the
 * panel beside the chat, and who reads along. The panel's code and words load when it is opened.
 */
import { lazy, Suspense, useEffect, useSyncExternalStore, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import type { HostChatShares } from '@/host/types'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import { ChatShareStore } from './share-store'

const SharePanel = lazy(withCoworkStrings(i18n, () => import('./SharePanel')))
const ReadingAlong = lazy(withCoworkStrings(i18n, () => import('./ReadingAlong')))

function Loading() {
  const { t } = useTranslation()
  return <p role="status" className="text-label-sm text-secondary">{t('web.shell.loading')}</p>
}

interface Place {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  orgSlug: string
  orgName: string
  workspaceId: string
  /** The right to work here: whoever has it shares the chats. */
  mayShare: boolean
}

export function hostChatShares({ client, orgId, orgSlug, orgName, workspaceId, mayShare }: Place): HostChatShares {
  const store = new ChatShareStore({ client, orgId, workspaceId })
  const place = { orgSlug, orgName }
  const useStore = () => useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const useIsOn = () => useSetFlag('cloud.shared_chats', orgId) && mayShare
  return {
    useIsOffered(chatId) {
      const isOn = useIsOn() && chatId !== undefined
      useStore()
      const isUnread = isOn && store.of(chatId) === null
      useEffect(() => { if (isUnread && chatId) void store.load(chatId) }, [chatId, isUnread])
      return isOn && store.isOffered(chatId)
    },
    Panel: function ShareThisChat({ chatId, isWorking }: ComponentProps<HostChatShares['Panel']>) {
      useStore()
      useEffect(() => store.watch(chatId), [chatId])
      const known = store.of(chatId)
      if (known === null || known === 'refused') return <Loading />
      return <Suspense fallback={<Loading />}><SharePanel key={chatId} chatId={chatId} isWorking={isWorking} share={known.share} most={known.most} store={store} place={place} /></Suspense>
    },
    Reading: function ReadsAlong({ chatId }: ComponentProps<HostChatShares['Reading']>) {
      const isOn = useIsOn()
      useStore()
      useEffect(() => (isOn ? store.watch(chatId) : undefined), [chatId, isOn])
      const known = isOn ? store.of(chatId) : null
      const reading = known === null || known === 'refused' ? [] : known.share?.reading ?? []
      return reading.length > 0 ? <Suspense fallback={null}><ReadingAlong reading={reading} /></Suspense> : null
    },
  }
}
