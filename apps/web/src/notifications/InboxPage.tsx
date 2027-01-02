/**
 * `/inbox` (WEB-15 step 7): the person's notifications, newest first, grouped by day. Filters
 * "Unread" and "All", and an organisation choice (the current one, or every organisation). Each
 * item shows its title (a link to its page when it has one), the subject, who caused it, when, a
 * read dot, "Mark as read" and "Archive". PLT-12 has no route to mark an item unread, so that is
 * not offered. "Load more" pages with the cursor; "Mark all as read" marks the chosen scope.
 * Notifications of an organisation the person left are not returned by PLT-12.
 *
 * "Load more" keeps the keyboard focus: while a page loads it is `aria-disabled`, not `disabled`
 * (a focused button that becomes disabled drops the focus to the page in every browser), and when
 * the last page takes the button away the focus goes to the first new item.
 */
import { serverNow } from '../server-clock'
import { LoadingRows } from '../shell/LoadingState'
import { memo, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Bot, Building2, CheckCheck, CreditCard, FileText, Inbox, Shield, UserRound, type LucideIcon } from 'lucide-react'
import { hasGoneOn } from '@nexgile/ui/focus-soon'
import { WholeAmounts } from '@nexgile/ui/whole-amounts'
import { useGuestOrgs } from '../guest/orgs'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { usePageHeadingFocus } from '../shell/page-heading'
import { useShellSearch } from '../shell/router'
import { useSession } from '../shell/session'
import { everySpaceWording, spaceWording, wordingOfSpace } from '../shell/space-wording'
import { spaceName } from '../shell/spaces'
import { useToday } from '../shell/use-now'
import { lineWords, linesOf, notificationTypeInfo, titleKeyOf, type NotificationCategory } from './catalogue'
import { badgeText, dayKey, dayLabel, relativeTime } from './format'
import { useInboxStore, type InboxItem, type InboxStore } from './inbox-store'
import { inboxStore, itemLink, openItem } from './runtime'

const ALL_ORGS = 'all'

const CATEGORY_ICONS: Record<NotificationCategory, LucideIcon> = {
  agents: Bot,
  specs: FileText,
  organization: Building2,
  account: UserRound,
  security: Shield,
  billing: CreditCard,
}

const ROW_ACTION = 'min-h-9 rounded-lg px-2.5 py-1 text-label-sm font-medium text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export default function InboxPage() {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const { session } = useSession()
  const memberships = session?.memberships ?? []
  // SGN-2.2: the organisations the person is a guest of have their own items here, whose links need them
  const guests = useGuestOrgs(session !== null).items
  // from a notice or the bell that counts every organisation (`INBOX_OF_ALL`)
  const asksForAll = new URLSearchParams(useShellSearch()).has('all')
  const [org, setOrg] = useState<string>(() => (asksForAll ? ALL_ORGS : (session?.currentOrgId ?? ALL_ORGS)))
  useEffect(() => {
    if (asksForAll) setOrg(ALL_ORGS)
  }, [asksForAll])
  const [unreadOnly, setUnreadOnly] = useState(false)
  const orgId = org === ALL_ORGS || ![...memberships, ...guests].some(m => m.orgId === org) ? null : org
  const store = useMemo(() => inboxStore({ orgId, unreadOnly }), [orgId, unreadOnly])
  const inbox = useInboxStore(store)!
  // "5 min ago" moves once a minute; a row renders again only when its item or the minute changes
  const minute = useMinute()
  const locale = i18n.language || 'en'
  const more = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // The index of the first item a "Load more" pressed with the focus on it adds
  const focusFrom = useRef<number | null>(null)

  const loadMore = () => {
    if (inbox.loadingMore) return
    focusFrom.current = document.activeElement === more.current ? inbox.items.length : null
    void store.loadMore()
  }
  useEffect(() => {
    const from = focusFrom.current
    if (from === null || inbox.loadingMore) return
    focusFrom.current = null
    // While there is more, the shell goes on at the first new item (`focusNewLinesIn`). What somebody went on to meanwhile keeps the focus
    if (inbox.hasMore || hasGoneOn()) return
    const target = list.current?.querySelectorAll<HTMLElement>('[data-inbox-item]')[from]?.querySelector<HTMLElement>('a[href], button')
    if (!target) return
    // It is where the button was, so usually in view: then the page does not scroll
    const box = target.getBoundingClientRect()
    target.focus({ preventScroll: box.top >= 0 && box.bottom <= window.innerHeight })
  }, [inbox.loadingMore, inbox.hasMore])

  const today = useToday()
  const groups = useMemo(() => {
    const out: Array<{ key: string; label: string; items: InboxItem[] }> = []
    for (const item of inbox.items) {
      const key = dayKey(item.createdAt)
      const last = out[out.length - 1]
      if (last && last.key === key) last.items.push(item)
      else out.push({ key, label: dayLabel(item.createdAt, new Date(serverNow()), locale, { today: t('web.notifications.inbox.today'), yesterday: t('web.notifications.inbox.yesterday') }), items: [item] })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new day is another "Today"
  }, [today, inbox.items, locale, t])

  const orgName = (id: string) => {
    const space = memberships.find(m => m.orgId === id)
    return space ? spaceName(space, t) : (guests.find(g => g.orgId === id)?.name ?? null)
  }
  const every = everySpaceWording(memberships)
  const elsewhere = orgId === null ? null : badgeText(inbox.elsewhere ?? 0)

  return (
    <div className="flex w-full min-w-0 max-w-full flex-col gap-4 px-4 pt-3 pb-5 font-sans text-foreground sm:gap-6 sm:px-8 sm:pt-6 sm:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-tight outline-none">{t('web.notifications.inbox.title')}</h1>
        <SecondaryButton className="min-h-11 gap-2 rounded-lg" onClick={() => void inbox.markAllRead()} disabled={!inbox.unread} data-inbox-mark-all="">
          <CheckCheck aria-hidden="true" className="size-4 shrink-0" />
          {t('web.notifications.markAllRead')}
        </SecondaryButton>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label={t('web.notifications.inbox.filter')} className="inline-flex gap-0.5 rounded-xl border border-border bg-sunken p-1">
          {[false, true].map(only => (
            <button
              key={String(only)}
              type="button"
              aria-pressed={unreadOnly === only}
              onClick={() => setUnreadOnly(only)}
              data-inbox-filter={only ? 'unread' : 'all'}
              className={`min-h-9 rounded-lg px-3.5 py-1 text-label font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${unreadOnly === only ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
            >
              {only ? t('web.notifications.inbox.unread') : t('web.notifications.inbox.all')}
            </button>
          ))}
        </div>
        {memberships.length + guests.length > 1 && (
          <label className="flex min-w-0 max-w-full items-center gap-2.5 text-label-sm">
            <span className="text-muted-foreground">{t('web.notifications.inbox.organisation', every)}</span>
            <select
              value={orgId ?? ALL_ORGS}
              onChange={event => setOrg(event.target.value)}
              data-inbox-org=""
              className="h-11 min-w-0 max-w-60 rounded-lg border border-[color:var(--border-control)] bg-raised px-3 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {memberships.map(m => (
                <option key={m.orgId} value={m.orgId}>{spaceName(m, t)}</option>
              ))}
              {guests.map(g => (
                <option key={g.orgId} value={g.orgId}>{g.name}</option>
              ))}
              <option value={ALL_ORGS}>{t('web.notifications.inbox.allOrganisations', every)}</option>
            </select>
          </label>
        )}
      </div>

      {elsewhere && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border bg-sunken px-4 py-2.5 text-label-sm" data-inbox-elsewhere="">
          <span className="min-w-0 wrap-anywhere">{t('web.notifications.elsewhere', { ...every, unread: elsewhere })}</span>
          <SecondaryButton className="min-h-9 rounded-lg" onClick={() => setOrg(ALL_ORGS)}>{t('web.notifications.inbox.allOrganisations', every)}</SecondaryButton>
        </div>
      )}
      {inbox.status === 'error' && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 bg-destructive-tint p-4 text-label-sm text-destructive">
          <span className="min-w-0 flex-1 basis-64">{t('web.notifications.error.load')}</span>
          <SecondaryButton onClick={() => void inbox.reload()}>{t('web.notifications.retry')}</SecondaryButton>
        </div>
      )}
      {(inbox.status === 'loading' || inbox.status === 'idle') && <LoadingRows label={t('web.notifications.loading')} />}
      {inbox.status === 'ready' && inbox.items.length === 0 && (
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-raised px-4 py-8 text-center shadow-lift-1 sm:gap-5 sm:py-12" data-inbox-empty="">
          <span className="grid size-11 place-items-center rounded-xl border border-accent/15 bg-accent-tint text-accent sm:size-14 sm:rounded-2xl">
            <Inbox aria-hidden="true" className="size-6" strokeWidth={1.75} />
          </span>
          <p className="text-xl font-semibold tracking-tight sm:text-2xl">{elsewhere ? t('web.notifications.emptyHere', wordingOfSpace(memberships, orgId)) : t('web.notifications.empty')}</p>
        </div>
      )}

      {groups.length > 0 && (
        <div ref={list} className="flex flex-col gap-5 sm:gap-6">
          {groups.map(group => (
            <section key={group.key} aria-labelledby={`inbox-day-${group.key}`} className="flex flex-col gap-2.5">
              <h2 id={`inbox-day-${group.key}`} className="text-label font-semibold text-muted-foreground">{group.label}</h2>
              <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-raised shadow-lift-1">
                {group.items.map(item => (
                  <InboxRow key={item.id} item={item} store={store} minute={minute} locale={locale} fromOrg={orgId === null ? orgName(item.orgId) : null} personal={memberships.some(m => m.orgId === item.orgId && m.personal === true)} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {/* Stays when the last page takes the button away: the page keeps its height, and a long list is not laid out
          again (WebKit took over 100 ms for that at 500 items) */}
      <div className="flex min-h-10 justify-center">
        {inbox.hasMore && (
          <PrimaryButton ref={more} onClick={loadMore} aria-disabled={inbox.loadingMore} className={`min-h-10 rounded-lg ${inbox.loadingMore ? 'cursor-wait opacity-50' : ''}`} data-inbox-more="">
            {inbox.loadingMore ? t('web.notifications.loading') : t('web.notifications.inbox.loadMore')}
          </PrimaryButton>
        )}
      </div>
    </div>
  )
}

/** The current minute (ms), updated each minute while the page is open. */
function useMinute(): number {
  const [minute, setMinute] = useState(() => Math.floor(serverNow() / MINUTE) * MINUTE)
  useEffect(() => {
    const timer = setInterval(() => setMinute(Math.floor(serverNow() / MINUTE) * MINUTE), MINUTE / 4)
    return () => clearInterval(timer)
  }, [])
  return minute
}

const MINUTE = 60_000

interface InboxRowProps {
  item: InboxItem
  store: InboxStore
  minute: number
  locale: string
  /** The organisation's name when the page lists every organisation. */
  fromOrg: string | null
  /** The item is of the person's personal space, so it reads as one (ADR 0014). */
  personal: boolean
}

/**
 * One item. Memoised: the store keeps each item's object until it changes, so "Load more" renders only the new page's
 * rows, never the ones already shown (500 loaded items stay under a 50 ms frame).
 */
const InboxRow = memo(function InboxRow({ item, store, minute, locale, fromOrg, personal }: InboxRowProps) {
  const { t } = useTranslation()
  const link = itemLink(item)
  const { subject, detail } = linesOf(item, lineWords(t, locale))
  const unread = item.readAt === null
  const when = relativeTime(item.createdAt, new Date(minute), locale)
  const title = t(titleKeyOf(item.type, item.payload), spaceWording({ personal }))
  const category = notificationTypeInfo(item.type)?.category
  const Icon = category ? CATEGORY_ICONS[category] : Bell
  const onOpen = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    openItem(item, store)
  }
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-3 py-3 max-[16rem]:flex max-[16rem]:flex-col sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:px-5 sm:py-4" data-inbox-item={item.id} data-unread={unread ? '' : undefined}>
      <span className={`relative grid size-9 place-items-center rounded-lg sm:size-10 ${unread ? 'bg-accent-tint text-accent' : 'bg-sunken text-muted-foreground'}`}>
        <Icon aria-hidden="true" className="size-[18px]" />
        {unread && <span aria-hidden="true" className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full border-2 border-raised bg-accent-solid" />}
      </span>
      <div className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
        <div>
          {link ? (
            <a href={link} onClick={onOpen} className={`min-w-0 rounded-sm text-label text-foreground underline-offset-4 hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${unread ? 'font-semibold' : 'font-medium'}`} data-inbox-link="">
              {title}
            </a>
          ) : (
            <span className={`min-w-0 text-label ${unread ? 'font-semibold' : 'font-medium'}`}>{title}</span>
          )}
          {unread && <span className="sr-only">{t('web.notifications.unreadMark')}</span>}
        </div>
        {subject && <p className="text-label-sm" data-inbox-subject="">{subject}</p>}
        {detail && <p className="text-label-sm" data-inbox-detail=""><WholeAmounts>{t(detail.key, detail.values)}</WholeAmounts></p>}
        <p className="text-label-sm text-muted-foreground">
          {[item.actor?.displayName ? t('web.notifications.inbox.by', { name: item.actor.displayName }) : null, fromOrg, when].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="col-start-2 flex min-w-0 flex-wrap gap-1 sm:col-start-3 sm:max-w-52 sm:justify-end">
        {unread && (
          <button type="button" onClick={() => void store.markRead([item.id])} data-inbox-read="" aria-label={t('web.notifications.inbox.markReadOf', { title })} className={ROW_ACTION}>
            {t('web.notifications.inbox.markRead')}
          </button>
        )}
        <button type="button" onClick={() => void store.archive(item.id)} data-inbox-archive="" aria-label={t('web.notifications.inbox.archiveOf', { title })} className={ROW_ACTION}>
          {t('web.notifications.inbox.archive')}
        </button>
      </div>
    </li>
  )
})
