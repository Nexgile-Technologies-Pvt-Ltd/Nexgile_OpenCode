import { lazy, Suspense, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { History } from 'lucide-react'
import { TextWithSigns } from '@nexgile/ui/hidden-sign'
import { navigate, routes } from '@/lib/navigate'
import type { HostWorkspaceMenu } from '@/host/types'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { workspacePath } from './agents-model'
import { chatBookFor } from './chat-books'
import type { ChatBook } from './direct-chat'
import { isPersonalWorkspace } from './personal-workspace'
import { workspacesStoreFor } from './workspaces-store'
import { CoworkFallback } from './HomeChatFrame'

// Renderer components may only initialise after the web host is installed.
const loadComposer = () => import('./DirectChat')
const DirectChat = lazy(loadComposer)

type Identity = { org: CurrentOrg; orgId: string; slug: string; userId: string; mayCreate: boolean; mayConnect: boolean }
export type Props = Identity & { book: ChatBook }

export function addDirectChat(menu: HostWorkspaceMenu, who: Identity) {
  const book = chatBookFor(who.userId, who.orgId)
  menu.preloadComposer = () => { void loadComposer().catch(() => { /* The mounted lazy component retries. */ }) }
  menu.Composer = () => (
    <Suspense fallback={<CoworkFallback orgId={who.orgId} userId={who.userId} />}>
      <DirectChat {...who} book={book} />
    </Suspense>
  )
  menu.ChatHistory = () => <ChatHistory {...who} book={book} />
  menu.focusComposer = () => book.select(null)
}

const CHAT_ROW = 'sidebar-entry truncate rounded-lg px-3 py-2 text-start text-label hover:bg-fill-hover aria-[current=page]:bg-accent-tint aria-[current=page]:font-semibold aria-[current=page]:text-accent'

function ChatHistory({ book, orgId, userId, slug }: Props) {
  const { t } = useTranslation()
  const { threads, active, pending } = useSyncExternalStore(book.subscribe, book.snapshot)
  const store = workspacesStoreFor(orgId)
  const { items } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const personal = items.find(ws => isPersonalWorkspace(ws, userId))
  return (
    <section aria-label={t('sidebar.recents')} className="flex min-w-0 flex-col gap-0.5 px-2" data-direct-history="">
      <h3 className="sidebar-group-label px-3 py-1">{t('sidebar.recents')}</h3>
      {!active && <button type="button" aria-current="page" disabled={!!pending}
        className={CHAT_ROW}
        onClick={() => { book.focus?.(); navigate(routes.view.allSessions()) }}>
        {pending?.text || t('cloud.cowork.newChat')}
      </button>}
      {threads.map(thread => {
        const title = thread.turns[0]?.question.split('\n')[0]
        return <button key={thread.id} type="button" disabled={!!pending} title={title}
          aria-current={active === thread.id ? 'page' : undefined}
          className={CHAT_ROW}
          onClick={() => {
            book.select(thread.id)
            navigate(routes.view.allSessions())
          }}><TextWithSigns text={title ?? ''} /></button>
      })}
      {personal?.lastActiveAt && personal.cowork?.canRun && (
        <a className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-label-sm text-secondary hover:bg-fill-hover"
          href={workspacePath(slug, personal.id)}><History className="size-4" />{t('cloud.cowork.direct.runnerHistory')}</a>
      )}
    </section>
  )
}
