/**
 * The notification bell (WEB-15 step 7), in the shell's header and in the workspace page's top bar:
 * a button labelled "Notifications, N unread" with a badge (99+ above 99), and a menu with the 10
 * newest items of the current organisation, "Mark all as read" and "Open inbox". Radix's menu
 * (as the organisation switcher): the focus stays in it, arrow keys move, Escape closes it.
 *
 * A change of the count is read out by a polite live region. Titles and subjects are text.
 * It shows only once the tab knows who is signed in (it never asks for the session itself).
 */
import { activeLanguage, dateTimeFormat } from '../format'
import { serverNow } from '../server-clock'
import { LoadingRows } from '../shell/LoadingState'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@nexgile/ui/ui/styled-dropdown'
import { ArrowRight, Building2, CheckCheck, Inbox } from 'lucide-react'
import { WholeAmounts } from '@nexgile/ui/whole-amounts'
import { useGuestOrgs } from '../guest/orgs'
import { guestSlugHere } from '../shell/product-area'
import { HEADER_MENU_ACTION, HEADER_MENU_PANEL, HEADER_MENU_SEPARATOR } from '../shell/header-menu'
import { useScrollableMenu } from '../shell/menu-scroll'
import { navigateShell, useShellPath } from '../shell/router'
import { useKnownSession } from '../shell/session'
import { everySpaceWording, wordingOfSpace } from '../shell/space-wording'
import { lineWords, linesOf, titleKeyOf } from './catalogue'
import { badgeText, INBOX_OF_ALL, relativeTime } from './format'
import { useInboxStore } from './inbox-store'
import { inboxStore, itemLink, openItem } from './runtime'
import { PAUSE_HOURS, pauseNotifications, resumeNotifications, usePausedUntil } from './paused'
import { useReadByVisit } from './visited'

/** The time of day at which a pause ends, as the person writes it. */
const timeOf = (at: number): string => dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(at)

/** Items the menu shows. */
export const BELL_ITEMS = 10

export function BellIcon({ className = 'size-4', isPaused = false }: { className?: string; isPaused?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      {isPaused && <path d="m3 3 18 18" data-notifications-paused="" />}
    </svg>
  )
}

export interface NotificationBellProps {
  /** `topbar`: the shared app's 28 px ghost button; `shell`: the shell header's. */
  variant?: 'shell' | 'topbar'
}

export function NotificationBell({ variant = 'shell' }: NotificationBellProps) {
  const snap = useKnownSession()
  // SGN-2.2: on a guest's page, what that organisation sent; the links of a guest's items need its name
  // SGN-10: and on the pages of a project they have a role on
  const path = useShellPath()
  const signedIn = snap.state === 'signed-in' && snap.session !== null
  const guestSlug = signedIn ? guestSlugHere(path, snap.session?.memberships ?? []) : null
  const guests = useGuestOrgs(signedIn && (guestSlug !== null || snap.session?.memberships.length === 0)).items
  if (snap.state !== 'signed-in' || !snap.session) return null
  const guestOrgId = guestSlug === null ? undefined : guests.find(g => g.slug === guestSlug)?.orgId
  return <Bell userId={snap.session.user.id} orgId={guestOrgId ?? snap.session.currentOrgId} memberships={snap.session.memberships} variant={variant} />
}

function Bell({ userId, orgId, memberships, variant }: { userId: string; orgId: string | null; memberships: readonly { orgId: string; personal?: boolean }[]; variant: 'shell' | 'topbar' }) {
  const { t, i18n } = useTranslation()
  const store = inboxStore({ orgId })
  const menu = useScrollableMenu()
  const inbox = useInboxStore(store)!
  useReadByVisit(store, itemLink)
  const count = inbox.unread ?? 0
  const badge = badgeText(inbox.unread)
  // whoever works for several sees here only the one whose page is open, so the bell says that another one waits too (END-5)
  const unreadElsewhere = badgeText(inbox.elsewhere ?? 0)
  const elsewhere = unreadElsewhere && t('web.notifications.elsewhere', { ...everySpaceWording(memberships), unread: unreadElsewhere })
  const [announce, setAnnounce] = useState('')
  const until = usePausedUntil(userId)
  const pauseEnd = until === null ? null : timeOf(until)
  const previous = useRef<number | null>(null)

  useEffect(() => {
    if (inbox.unread === null) return
    // The first count is not news; a change is read out once
    if (previous.current !== null && previous.current !== inbox.unread) setAnnounce(t('web.notifications.bell.announce', { count: inbox.unread }))
    previous.current = inbox.unread
  }, [inbox.unread, t])

  const now = new Date(serverNow())
  const items = inbox.items.slice(0, BELL_ITEMS)
  const name = pauseEnd === null ? t('web.notifications.bell.label', { unread: badge ?? 0 }) : t('web.notifications.bell.labelPaused', { unread: badge ?? 0, time: pauseEnd })
  const button =
    variant === 'topbar'
      ? 'relative flex size-7 items-center justify-center rounded-md text-foreground/70 hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent titlebar-no-drag'
      : 'relative flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent sm:size-9'

  return (
    <>
      <DropdownMenu {...menu.root}>
        <DropdownMenuTrigger ref={menu.trigger} autoMirrorHoverToOpen={variant === 'topbar'} className={button} aria-label={elsewhere ? `${name}. ${elsewhere}` : name} data-notification-bell="" data-unread={count}>
          <BellIcon isPaused={pauseEnd !== null} />
          {badge && (
            <span aria-hidden="true" data-notification-badge="" className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-accent-solid px-1 text-center text-[0.625rem] font-semibold leading-4 text-on-accent">
              {badge}
            </span>
          )}
          {!badge && elsewhere && <span aria-hidden="true" data-notification-elsewhere-dot="" className="absolute right-1 top-1 size-2 rounded-full bg-accent-solid ring-2 ring-background" />}
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent {...menu.content} align="end" sideOffset={8} collisionPadding={12} minWidth="min-w-0" className={`${HEADER_MENU_PANEL} w-[22rem] whitespace-normal`} data-notification-menu="">
          <DropdownMenuPrimitive.Label className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2.5 pt-1.5 pb-2.5 text-label font-semibold text-foreground">
            <span>{t('web.notifications.bell.heading')}</span>
            {count > 0 && <span className="rounded-md bg-accent-tint px-2 py-0.5 text-caption font-medium text-accent">{t('web.notifications.bell.announce', { count })}</span>}
          </DropdownMenuPrimitive.Label>
          {inbox.emailIsHeldBack && (
            <StyledDropdownMenuItem className="mb-1 rounded-lg bg-destructive/5 px-2.5 py-2 text-label-sm font-medium text-destructive wrap-anywhere" onSelect={() => navigateShell('/account/notifications')} data-notification-held-back="">
              {t('web.notifications.bell.heldBack')}
            </StyledDropdownMenuItem>
          )}
          {inbox.status === 'error' && items.length === 0 && <p className="rounded-xl bg-sunken px-3 py-4 text-center text-label-sm text-muted-foreground">{t('web.notifications.error.load')}</p>}
          {inbox.status !== 'error' && inbox.status !== 'ready' && <LoadingRows rows={2} label={t('web.notifications.loading')} />}
          {inbox.status === 'ready' && items.length === 0 && (
            <div className="flex shrink-0 flex-col items-center gap-2.5 rounded-xl bg-sunken px-3 py-5 text-center" data-notification-empty="">
              <span aria-hidden="true" className="grid size-9 place-items-center rounded-xl bg-accent-tint text-accent">
                <Inbox className="size-4" />
              </span>
              <p className="text-label-sm font-medium text-muted-foreground">{elsewhere ? t('web.notifications.emptyHere', wordingOfSpace(memberships, orgId)) : t('web.notifications.empty')}</p>
            </div>
          )}
          {items.length > 0 && (
            <DropdownMenuPrimitive.Group className="min-h-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
              {items.map(item => {
                const { subject, detail } = linesOf(item, lineWords(t, i18n.language || 'en'))
                const when = relativeTime(item.createdAt, now, i18n.language || 'en')
                const unread = item.readAt === null
                return (
                  <StyledDropdownMenuItem
                    key={item.id}
                    onSelect={() => openItem(item, store)}
                    data-notification-item={item.id}
                    data-unread={unread ? '' : undefined}
                    data-has-link={itemLink(item) ? '' : undefined}
                    className="mb-1 items-start gap-2.5 rounded-lg px-2.5 py-2 last:mb-0 data-[highlighted]:hover:inset-ring-1 data-[highlighted]:hover:inset-ring-border data-[unread]:bg-accent-tint data-[unread]:data-[highlighted]:hover:inset-ring-accent"
                  >
                    <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${unread ? 'bg-accent-solid' : 'bg-transparent'}`} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 wrap-anywhere">
                      <span className={`text-label-sm ${unread ? 'font-semibold' : 'font-medium'}`}>
                        {t(titleKeyOf(item.type, item.payload), wordingOfSpace(memberships, item.orgId))}
                        {unread && <span className="sr-only">{`, ${t('web.notifications.unreadMark')}`}</span>}
                      </span>
                      {subject && <span className="truncate text-label-sm text-muted-foreground" title={subject} data-notification-subject="">{subject}</span>}
                      {detail && <span className="text-label-sm text-muted-foreground" data-notification-detail=""><WholeAmounts>{t(detail.key, detail.values)}</WholeAmounts></span>}
                      {when && <span className="text-caption text-muted-foreground">{when}</span>}
                    </span>
                  </StyledDropdownMenuItem>
                )
              })}
            </DropdownMenuPrimitive.Group>
          )}
          {elsewhere && (
            <StyledDropdownMenuItem className={`${HEADER_MENU_ACTION} mt-1 wrap-anywhere`} onSelect={() => navigateShell(INBOX_OF_ALL, { byLink: true })} data-notification-elsewhere="">
              <Building2 aria-hidden="true" className="text-muted-foreground" />
              <span className="min-w-0 flex-1">{elsewhere}</span>
              <ArrowRight aria-hidden="true" className="size-3.5 text-muted-foreground rtl:rotate-180" />
            </StyledDropdownMenuItem>
          )}
          <StyledDropdownMenuSeparator className={HEADER_MENU_SEPARATOR} />
          {pauseEnd === null ? (
            <DropdownMenuPrimitive.Group className="flex shrink-0 flex-wrap items-center gap-1 pl-2.5" data-notification-pause="">
              <span className="min-w-0 grow text-label-sm text-muted-foreground" aria-hidden="true">{t('web.notifications.pause.for')}</span>
              {PAUSE_HOURS.map((hours) => (
                <StyledDropdownMenuItem
                  key={hours}
                  className={`${HEADER_MENU_ACTION} shrink-0 border border-border`}
                  aria-label={t('web.notifications.pause.name', { count: hours })}
                  onSelect={() => setAnnounce(t('web.notifications.pause.said', { time: timeOf(pauseNotifications(userId, hours)) }))}
                >
                  {t('web.notifications.pause.hours', { count: hours })}
                </StyledDropdownMenuItem>
              ))}
            </DropdownMenuPrimitive.Group>
          ) : (
            <div className="flex shrink-0 items-center gap-2 pl-2.5" data-notification-pause="on">
              <DropdownMenuPrimitive.Label className="min-w-0 grow text-label-sm text-muted-foreground">
                <span className="block font-medium text-foreground">{t('web.notifications.pause.until', { time: pauseEnd })}</span>
                {t('web.notifications.pause.hint')}
              </DropdownMenuPrimitive.Label>
              <StyledDropdownMenuItem
                className={`${HEADER_MENU_ACTION} shrink-0 border border-border`}
                onSelect={() => {
                  resumeNotifications()
                  setAnnounce(t('web.notifications.pause.ended'))
                }}
              >
                {t('web.notifications.pause.resume')}
              </StyledDropdownMenuItem>
            </div>
          )}
          <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] gap-1">
            <StyledDropdownMenuItem className={`${HEADER_MENU_ACTION} group/mark gap-1.5 wrap-anywhere`} disabled={count === 0} onSelect={() => void inbox.markAllRead()} data-notification-mark-all="">
              <CheckCheck aria-hidden="true" className="text-muted-foreground group-data-[disabled]/mark:text-disabled" />
              {t('web.notifications.markAllRead')}
            </StyledDropdownMenuItem>
            <StyledDropdownMenuItem className={`${HEADER_MENU_ACTION} max-w-36 gap-1.5 bg-accent-tint text-accent wrap-anywhere hover:bg-accent-tint-strong focus:bg-accent-tint-strong`} onSelect={() => navigateShell('/inbox', { byLink: true })} data-notification-open-inbox="">
              {t('web.notifications.bell.openInbox')}
              <ArrowRight aria-hidden="true" className="size-3.5 text-current rtl:rotate-180" />
            </StyledDropdownMenuItem>
          </div>
        </StyledDropdownMenuContent>
      </DropdownMenu>
      <span role="status" aria-live="polite" className="sr-only" data-notification-announce="">
        {announce}
      </span>
    </>
  )
}
