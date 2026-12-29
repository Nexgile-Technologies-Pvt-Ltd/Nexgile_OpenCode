/**
 * What the tabs of the panel say of themselves while another one is open (PGE-3): how many comments and suggestions are open, that an
 * answer of the agent was not read, and how many versions are new since the person was here last. Words that were typed and not sent
 * are never out of sight: their tab has a pencil, and a comment has a card over every tab that leads back to it.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { useAgentDrawer } from '../agent/chat/drawer-state'
import { chatStoreFor, hasUnsentQuestion, subscribeToChatStores, unreadChats } from '../agent/chat/store'
import { openThread } from '../comments/attach'
import { useLineBeside } from '../comments/BesideTheLine'
import { sessionDrafts, unsentIn } from '../comments/model'
import { useDocumentComments } from '../comments/useFindings'
import { useMarksInDocument } from '../suggestions/marks-in-document'
import { useNewVersions } from '../versions/seen-history'
import { useDocumentAlerts } from './DocumentAlerts'
import { useDocumentFrame, useFrameTabs } from './DocumentFrame'
import { eventsProjectOf, type SpecDocumentContext } from './registries'
import { useSideTabMark } from './SideTabMarks'

/** `hasHistory`: this person may read the versions. */
export function SideCounters({ ctx, hasHistory }: { ctx: SpecDocumentContext; hasHistory: boolean }) {
  return (
    <>
      <CommentsMark ctx={ctx} />
      <AgentMark />
      {hasHistory && <HistoryMark ctx={ctx} />}
    </>
  )
}

function CommentsMark({ ctx }: { ctx: SpecDocumentContext }) {
  const { t } = useTranslation()
  const { documentId } = ctx
  const isShown = useFrameTabs().shown === 'comments'
  const reveal = useDocumentFrame()?.reveal
  const store = useDocumentComments(ctx)
  useSyncExternalStore(store.subscribe, store.version, store.version)
  const threads = store.list()
  const open = useMemo(() => threads.filter(({ status }) => status === 'open').length, [threads])
  const suggested = useMarksInDocument(ctx.editor).size
  // The box keeps what is typed without telling anybody; it is out of sight only after another tab was opened
  const drafts = useMemo(() => sessionDrafts(), [])
  const isBeside = useLineBeside(ctx, store) !== null
  const found = isShown ? null : unsentIn(drafts, documentId, threads, store.newThread() !== null)
  const unsent = isBeside && found === (store.newThread() ? 'new' : store.selected()) ? null : found
  const words = [
    open > 0 && t('specs.frame.mark.comments', { count: open }),
    suggested > 0 && t('specs.frame.mark.suggestions', { count: suggested }),
    unsent !== null && t('specs.frame.mark.unsentComment'),
  ].filter(Boolean).join('. ')
  useSideTabMark('comments', { count: open + suggested, isUnsent: unsent !== null, words })
  useDocumentAlerts('unsent-comment', [
    unsent !== null && {
      id: 'unsent-comment',
      weight: 80,
      kind: 'info',
      title: t('specs.frame.alert.unsent.title'),
      text: t('specs.frame.alert.unsent.text'),
      main: {
        label: t('specs.frame.alert.unsent.main'),
        onPress: () => {
          if (unsent !== 'new') openThread(store, unsent)
          else reveal?.('comments')
          focusSoon(() => document.querySelector<HTMLElement>(unsent === 'new' ? '[data-new-comment] textarea' : `[data-comment-thread-view="${CSS.escape(unsent)}"] textarea`))
        },
      },
    },
  ])
  return null
}

function AgentMark() {
  const { t } = useTranslation()
  const isShown = useFrameTabs().shown === 'agent'
  const { project } = useAgentDrawer()
  const [orgId, projectId] = [project?.orgId ?? '', project?.projectId ?? '']
  // The list of the chats says which one was not read; whoever never opened the agent has none
  useEffect(() => {
    if (projectId !== '') chatStoreFor(platform, { orgId, projectId })
  }, [orgId, projectId])
  const unread = useSyncExternalStore(subscribeToChatStores, () => unreadChats(orgId, projectId), () => 0)
  const isUnsent = useSyncExternalStore(subscribeToChatStores, () => hasUnsentQuestion(orgId, projectId), () => false)
  const words = [unread > 0 && t('specs.frame.mark.answers', { count: unread }), isUnsent && t('specs.frame.mark.unsentQuestion')].filter(Boolean).join('. ')
  useSideTabMark('agent', isShown || project === null ? null : { isNew: unread > 0, isUnsent, words })
  return null
}

function HistoryMark({ ctx }: { ctx: SpecDocumentContext }) {
  const { t } = useTranslation()
  const userId = useSession().session?.user.id ?? ''
  const { count, isMore } = useNewVersions(platform, { orgId: ctx.orgId, projectId: eventsProjectOf(ctx), documentId: ctx.documentId, userId, isSeen: useFrameTabs().shown === 'history' })
  useSideTabMark('history', { count, isMore, isNew: count > 0, words: t(isMore ? 'specs.frame.mark.versionsOrMore' : 'specs.frame.mark.versions', { count }) })
  return null
}
