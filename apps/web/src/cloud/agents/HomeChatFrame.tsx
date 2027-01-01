import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, LoaderCircle } from 'lucide-react'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { useHomeChat } from './home-chat-state'
import { previewHomeMessage } from './direct-home'
import type { ChatStartState } from './chat-start'
import './home-chat.css'

/** Available synchronously on the first paint, even when the destination route is still downloading. */
export function CoworkFallback({ orgId, userId }: { orgId: string; userId: string }) {
  const { t } = useTranslation()
  const chat = useHomeChat(orgId, userId)
  const message = previewHomeMessage(userId + '/' + orgId)
  if (message) return (
    <section className="home-chat" aria-label={t('web.shell.products.agents')}>
      <div className="home-chat-pane">
        <h1 className="home-chat-heading">{t('cloud.cowork.newChat')}</h1>
        <div className="home-chat-turn">
          <p dir="auto" className="home-chat-bubble" data-home-message="">{message}</p>
          <p role="status" className="flex items-center gap-2 text-label text-secondary">
            <LoaderCircle className="size-4 text-accent motion-safe:animate-spin" aria-hidden="true" />
            {t('cloud.cowork.waitingForReply')}
          </p>
        </div>
      </div>
    </section>
  )
  return chat ? <HomeChatFrame chat={chat} /> : <LoadingScreen />
}

type FrameProps = { chat: ChatStartState; embedded?: boolean; editing?: boolean; children?: ReactNode }

export function HomeChatFrame({ chat, embedded, editing, children }: FrameProps) {
  const { t } = useTranslation()
  const { request, problem } = chat
  const status = chat.step !== 'message' ? 'cloud.cowork.sending'
    : chat.href ? 'cloud.cowork.waitingForReply' : 'cloud.cowork.sendingMessage'
  const frame = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    // Leave the real sidebar visible as soon as Cowork renders it. It can
    // arrive after the first paint while the runner is loading the transcript.
    const element = frame.current
    const app = element?.closest('[data-cowork-host]')?.querySelector('[data-workspace-app]')
    if (!element || !app || embedded) return
    let resize: ResizeObserver | undefined
    const attach = () => {
      const sidebar = app.querySelector<HTMLElement>('[data-panel-role="sidebar"]')
      if (!sidebar) return
      mount.disconnect()
      const align = () => {
        const rect = sidebar.getBoundingClientRect()
        const bounds = element.getBoundingClientRect()
        const right = sidebar.closest('[data-sidebar-position]')?.getAttribute('data-sidebar-position') === 'right'
        element.style.paddingLeft = right || !rect.width ? '0px' : `${rect.right - bounds.left}px`
        element.style.paddingRight = right && rect.width ? `${bounds.right - rect.left}px` : '0px'
      }
      align()
      resize = new ResizeObserver(align)
      resize.observe(sidebar)
    }
    const mount = new MutationObserver(attach)
    mount.observe(app, { childList: true, subtree: true })
    attach()
    return () => {
      mount.disconnect()
      resize?.disconnect()
    }
  }, [embedded])
  return (
    <section ref={frame} className="home-chat" aria-label={t('web.shell.products.agents')} data-chat-start={problem ? 'failed' : chat.step}>
      <div className="home-chat-pane">
        <h1 className="home-chat-heading">{t('cloud.cowork.newChat')}</h1>
        <div className="home-chat-turn">
          {!editing && <p dir="auto" className="home-chat-bubble" data-home-message="">{request.text}</p>}
          {request.files.length > 0 && (
            <ul className="flex flex-wrap justify-end gap-2 text-label-sm" aria-label={t('cloud.start.with')}>
              {request.files.map((file, index) => <li key={index} className="flex min-w-0 items-center gap-1"><FileText className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{file.name}</span></li>)}
            </ul>
          )}
          {!problem && !chat.line && (chat.reply ? (
            <p role="status" dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]" data-home-reply="">{chat.reply}</p>
          ) : (
            <p role="status" className="flex items-center gap-2 text-label text-secondary">
              <LoaderCircle aria-hidden="true" className="size-4 text-accent motion-safe:animate-spin" />
              {t(status)}
            </p>
          ))}
          {children}
        </div>
      </div>
    </section>
  )
}
