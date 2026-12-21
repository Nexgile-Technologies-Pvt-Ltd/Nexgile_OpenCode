/**
 * The notification bell (WEB-15 step 7), in the shell's header and in the workspace page's top bar:
 * a button labelled "Notifications, N unread" with a badge (99+ above 99), and a menu with the 10
 * newest items of the current organisation, "Mark all as read" and "Open inbox". Radix's menu
 * (as the organisation switcher): the focus stays in it, arrow keys move, Escape closes it.
 *
 * A change of the count is read out by a polite live region. Titles and subjects are text.
 * It shows only once the tab knows who is signed in (it never asks for the session itself).
 */
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@nexgile/ui/ui/styled-dropdown'
import { navigateShell } from '../shell/router'
import { useKnownSession } from '../shell/session'
import { wordingOfSpace } from '../shell/space-wording'
import { subjectOf, titleKeyOf } from './catalogue'
import { badgeText, relativeTime } from './format'
import { useInboxStore } from './inbox-store'
import { inboxStore, itemLink, openItem } from './runtime'

/** Items the menu shows. */
export const BELL_ITEMS = 10

export function BellIcon({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  )
}

export interface NotificationBellProps {
  /** `topbar`: the shared app's 28 px ghost button; `shell`: the shell header's. */
  variant?: 'shell' | 'topbar'
}

export function NotificationBell({ variant = 'shell' }: NotificationBellProps) {
  const snap = useKnownSession()
  if (snap.state !== 'signed-in' || !snap.session) return null
  return <Bell orgId={snap.session.currentOrgId} memberships={snap.session.memberships} variant={variant} />
}

function Bell({ orgId, memberships, variant }: { orgId: string | null; memberships: readonly { orgId: string; personal?: boolean }[]; variant: 'shell' | 'topbar' }) {
  const { t, i18n } = useTranslation()
  const store = inboxStore({ orgId })
  const inbox = useInboxStore(store)!
  const count = inbox.unread ?? 0
  const badge = badgeText(inbox.unread)
  const [announce, setAnnounce] = useState('')
  const previous = useRef<number | null>(null)

  useEffect(() => {
    if (inbox.unread === null) return
    // The first count is not news; a change is read out once
    if (previous.current !== null && previous.current !== inbox.unread) setAnnounce(t('web.notifications.bell.announce', { count: inbox.unread }))
    previous.current = inbox.unread
  }, [inbox.unread, t])

  const now = new Date()
  const items = inbox.items.slice(0, BELL_ITEMS)
  const button =
    variant === 'topbar'
      ? 'relative flex size-7 items-center justify-center rounded-md text-foreground/70 hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent titlebar-no-drag'
      : 'relative flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-fill-hover sm:size-9'

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger className={button} aria-label={t('web.notifications.bell.label', { count })} data-notification-bell="" data-unread={count}>
          <BellIcon />
          {badge && (
            <span aria-hidden="true" data-notification-badge="" className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-accent-solid px-1 text-center text-[10px] font-semibold leading-4 text-on-accent">
              {badge}
            </span>
          )}
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent align="end" minWidth="min-w-72" className="w-[min(24rem,calc(100vw-2rem))] whitespace-normal" data-notification-menu="">
          <DropdownMenuPrimitive.Label className="px-2 pt-1 pb-0.5 text-label-sm font-semibold text-foreground">{t('web.notifications.bell.heading')}</DropdownMenuPrimitive.Label>
          {inbox.status === 'error' && items.length === 0 && <p className="px-2 py-2 text-label-sm text-foreground/60">{t('web.notifications.error.load')}</p>}
          {inbox.status !== 'error' && inbox.status !== 'ready' && <p className="px-2 py-2 text-label-sm text-foreground/60">{t('web.notifications.loading')}</p>}
          {inbox.status === 'ready' && items.length === 0 && <p className="px-2 py-2 text-label-sm text-foreground/60" data-notification-empty="">{t('web.notifications.empty')}</p>}
          {items.map(item => {
            const subject = subjectOf(item.payload)
            const when = relativeTime(item.createdAt, now, i18n.language || 'en')
            const unread = item.readAt === null
            return (
              <StyledDropdownMenuItem
                key={item.id}
                onSelect={() => openItem(item, store)}
                data-notification-item={item.id}
                data-unread={unread ? '' : undefined}
                data-has-link={itemLink(item) ? '' : undefined}
                className="items-start py-1.5"
              >
                <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${unread ? 'bg-accent-solid' : 'bg-transparent'}`} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={`text-label-sm ${unread ? 'font-semibold' : ''}`}>
                    {t(titleKeyOf(item.type), wordingOfSpace(memberships, item.orgId))}
                    {unread && <span className="sr-only">{`, ${t('web.notifications.unreadMark')}`}</span>}
                  </span>
                  {subject && <span className="truncate text-label-sm text-foreground/70" data-notification-subject="">{subject}</span>}
                  {when && <span className="text-label-sm text-foreground/50">{when}</span>}
                </span>
              </StyledDropdownMenuItem>
            )
          })}
          <StyledDropdownMenuSeparator />
          <StyledDropdownMenuItem disabled={count === 0} onSelect={() => void inbox.markAllRead()} data-notification-mark-all="">
            {t('web.notifications.markAllRead')}
          </StyledDropdownMenuItem>
          <StyledDropdownMenuItem onSelect={() => navigateShell('/inbox')} data-notification-open-inbox="">
            {t('web.notifications.bell.openInbox')}
          </StyledDropdownMenuItem>
        </StyledDropdownMenuContent>
      </DropdownMenu>
      <span role="status" aria-live="polite" className="sr-only" data-notification-announce="">
        {announce}
      </span>
    </>
  )
}
