import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey } from '@nexgile/platform-client'
import { toast } from '@/lib/host-toast'
import { navigate, routes } from '@/lib/navigate'
import { peekAppHost } from '@/host'
import { START_TEXT_MAX } from '../../home/draft'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { flagsStore } from '../../shell/flags'
import { currentPath, navigateShell, normalisePath, workspaceVisibility } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { canCreateWorkspace, canInstallApp, usagePath } from './agents-model'
import { chatDeps, starter } from './chat-launch'
import { useHomeChat } from './home-chat-state'
import { OUT_OF_LINE, type ChatStartState } from './chat-start'
import { HomeChatFrame } from './HomeChatFrame'
import { MessageInLine } from './MessageInLine'
import { NoModelNote, useMissingModel } from './NoModelNote'

/** The destination comes from sendFirstMessage, never from prompt text or a user-supplied link. */
function sessionOf(href: string) {
  const route = new URL(href, window.location.origin).searchParams.get('route')
  return /^allSessions\/session\/([^/]+)$/.exec(route ?? '')?.[1]
}

/** Called by the live chat once its transcript (or provider setup) can replace the pending turn. */
export function finishHomeChat(workspace: string, sessionId: string | null) {
  const chat = starter.getSnapshot()
  if (!chat?.request.fromHome || !chat.href || normalisePath(chat.href) !== workspace) return
  if (sessionId === null || sessionId === sessionOf(chat.href)) starter.forget()
}

/** Only the visible Cowork may enter the new session. Other products get a notification. */
export function useHomeChatEntry() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const userId = useKnownSession().session?.user.id
  const active = useSyncExternalStore(workspaceVisibility.subscribe, workspaceVisibility.isActive)
  const chat = useHomeChat(org.orgId, userId)
  const isWithoutModel = useMissingModel(org.orgId, chat?.isFirstChat === true) !== null
  const href = chat?.href
  const problem = chat?.problem
  useEffect(() => {
    if (active) {
      if (!href || !workspaceVisibility.isActive()) return
      if (normalisePath(href) !== currentPath()) {
        navigateShell(href, { replace: true })
      } else {
        // The connected app owns the query string and already has a live runner.
        const sessionId = sessionOf(href)
        if (sessionId && peekAppHost()) {
          navigate(routes.view.allSessions(sessionId), { replace: true, refreshSession: true })
        }
      }
      return
    }
    if (!href && (!problem || problem.silent || problem.key === OUT_OF_LINE)) return
    const notice = href
      ? toast.success(t(isWithoutModel ? 'cloud.start.readyNoModel' : 'cloud.start.ready'), { duration: Infinity, action: { label: t('cloud.start.open'), onClick: () => navigateShell(href) } })
      : toast.error(t('cloud.start.failed'))
    return () => { toast.dismiss(notice) }
  }, [active, href, problem, isWithoutModel, t])
  return chat
}

type ChatIdentity = { slug: string; orgId: string; userId: string }

/** The first turn in Cowork while its runner connects. The send belongs to the tab, never to this render. */
export function HomeChat({ chat, slug, orgId, userId, embedded }: ChatIdentity & { chat: ChatStartState; embedded?: boolean }) {
  const { t } = useTranslation()
  const { request, problem } = chat
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(request.text)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!chat.href) return
    // The message was accepted. Offer a way back to that same session if
    // the live app loses its connection, without offering to send it again.
    const timer = window.setTimeout(() => setSlow(true), 20_000)
    return () => window.clearTimeout(timer)
  }, [chat.href])
  const noModel = useMissingModel(orgId, chat.isFirstChat === true)
  const session = useKnownSession().session
  const member = session?.memberships.find(m => m.orgId === orgId)
  function retry() {
    if (!member || session?.user.id !== userId || member.suspended || !canCreateWorkspace(member)) return
    const next = editing ? { ...request, text, key: createIdempotencyKey() } : request
    if (starter.begin(next, chatDeps(orgId, slug, userId, flagsStore.isOn(orgId, 'cloud.workspace.create')))) setEditing(false)
  }
  return (
    <HomeChatFrame chat={chat} embedded={embedded} editing={editing}>
      {noModel && !problem && <NoModelNote orgSlug={slug} mayConnect={!!member && canInstallApp(member)} {...noModel}>{t('cloud.start.noModel.waits')}</NoModelNote>}
      {slow && chat.href && <a href={chat.href} className="text-label text-accent underline">{t('cloud.start.open')}</a>}
      {chat.line && !problem && <MessageInLine orgId={orgId} line={chat.line} onOut={() => starter.takeOut()} />}
      {problem && !problem.silent && (
        <div className="space-y-3">
          <p role="alert" className={`text-label ${problem.key === OUT_OF_LINE ? 'text-secondary' : 'text-destructive'}`}>
            {problem.key !== OUT_OF_LINE && <strong>{t('cloud.start.failed')}</strong>} {t(problem.key, problem.values)}
            {problem.usageLink && <> <a className="underline" href={usagePath(slug)}>{t('cloud.start.usage')}</a></>}
          </p>
          {editing && <textarea autoFocus rows={3} enterKeyHint="send" maxLength={START_TEXT_MAX} dir="auto" value={text} onChange={event => setText(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                retry()
              }
            }}
            aria-label={t('cloud.start.title')} className="w-full rounded-xl border border-[color:var(--border-control)] bg-background p-3" />}
          <div className="flex flex-wrap gap-2">
            <button type="button" data-chat-retry="" disabled={editing && !text.trim()} onClick={retry}
              className="rounded-lg bg-accent-solid px-4 py-2 text-label text-on-accent disabled:opacity-50">{t(editing ? 'cloud.cowork.send' : 'common.retry')}</button>
            {!editing && <button type="button" onClick={() => setEditing(true)} className="rounded-lg border border-border px-4 py-2 text-label">{t('cloud.start.change')}</button>}
          </div>
        </div>
      )}
    </HomeChatFrame>
  )
}
