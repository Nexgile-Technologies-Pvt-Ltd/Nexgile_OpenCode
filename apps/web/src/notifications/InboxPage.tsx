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
import { memo, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { PageColumn, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { usePageHeadingFocus } from '../shell/page-heading'
import { useSession } from '../shell/session'
import { everySpaceWording, spaceWording } from '../shell/space-wording'
import { spaceName } from '../shell/spaces'
import { notificationTypeInfo, subjectOf, titleKeyOf } from './catalogue'
import { dayKey, dayLabel, relativeTime } from './format'
import { useInboxStore, type InboxItem, type InboxStore } from './inbox-store'
import { inboxStore, itemLink, openItem } from './runtime'

const ALL_ORGS = 'all'

const CATEGORY_GLYPHS: Record<string, string> = { agents: 'A', specs: 'S', organization: 'O', account: 'U', security: '!', billing: '$' }

export default function InboxPage() {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const { session } = useSession()
  const memberships = session?.memberships ?? []
  const [org, setOrg] = useState<string>(() => session?.currentOrgId ?? ALL_ORGS)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const orgId = org === ALL_ORGS || !memberships.some(m => m.orgId === org) ? null : org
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
    // While there is more, the button is still there and keeps the focus
    if (inbox.hasMore) return
    const target = list.current?.querySelectorAll<HTMLElement>('[data-inbox-item]')[from]?.querySelector<HTMLElement>('a[href], button')
    if (!target) return
    // It is where the button was, so usually in view: then the page does not scroll
    const box = target.getBoundingClientRect()
    target.focus({ preventScroll: box.top >= 0 && box.bottom <= window.innerHeight })
  }, [inbox.loadingMore, inbox.hasMore])

  const groups = useMemo(() => {
    const out: Array<{ key: string; label: string; items: InboxItem[] }> = []
    for (const item of inbox.items) {
      const key = dayKey(item.createdAt)
      const last = out[out.length - 1]
      if (last && last.key === key) last.items.push(item)
      else out.push({ key, label: dayLabel(item.createdAt, new Date(), locale, { today: t('web.notifications.inbox.today'), yesterday: t('web.notifications.inbox.yesterday') }), items: [item] })
    }
    return out
  }, [inbox.items, locale, t])

  const orgName = (id: string) => {
    const space = memberships.find(m => m.orgId === id)
    return space ? spaceName(space, t) : null
  }
  const every = everySpaceWording(memberships)

  return (
    <PageColumn wide>
      <div className="flex flex-wrap items-center gap-3">
        <h1 ref={heading} tabIndex={-1} className="mr-auto text-title font-semibold outline-none">{t('web.notifications.inbox.title')}</h1>
        <SecondaryButton onClick={() => void inbox.markAllRead()} disabled={!inbox.unread} data-inbox-mark-all="">
          {t('web.notifications.markAllRead')}
        </SecondaryButton>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label={t('web.notifications.inbox.filter')} className="inline-flex rounded-md border border-border p-0.5">
          {[false, true].map(only => (
            <button
              key={String(only)}
              type="button"
              aria-pressed={unreadOnly === only}
              onClick={() => setUnreadOnly(only)}
              data-inbox-filter={only ? 'unread' : 'all'}
              className={`rounded px-3 py-1 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${unreadOnly === only ? 'bg-foreground/10 font-medium text-foreground' : 'text-foreground/70 hover:bg-foreground/5'}`}
            >
              {only ? t('web.notifications.inbox.unread') : t('web.notifications.inbox.all')}
            </button>
          ))}
        </div>
        {memberships.length > 1 && (
          <label className="flex min-w-0 max-w-full items-center gap-2 text-label-sm">
            <span className="text-foreground/70">{t('web.notifications.inbox.organisation', every)}</span>
            <select
              value={orgId ?? ALL_ORGS}
              onChange={event => setOrg(event.target.value)}
              data-inbox-org=""
              className="h-8 min-w-0 rounded-md border border-border bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {memberships.map(m => (
                <option key={m.orgId} value={m.orgId}>{spaceName(m, t)}</option>
              ))}
              <option value={ALL_ORGS}>{t('web.notifications.inbox.allOrganisations', every)}</option>
            </select>
          </label>
        )}
      </div>

      {inbox.status === 'error' && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive">
          <span className="flex-1">{t('web.notifications.error.load')}</span>
          <SecondaryButton onClick={() => void inbox.reload()}>{t('web.notifications.retry')}</SecondaryButton>
        </div>
      )}
      {(inbox.status === 'loading' || inbox.status === 'idle') && <p role="status" className="text-label-sm text-foreground/60">{t('web.notifications.loading')}</p>}
      {inbox.status === 'ready' && inbox.items.length === 0 && (
        <p className="rounded-md border border-border px-4 py-8 text-center text-label-sm text-foreground/70" data-inbox-empty="">{t('web.notifications.empty')}</p>
      )}

      {groups.length > 0 && (
        <div ref={list} className="flex flex-col gap-4">
          {groups.map(group => (
            <section key={group.key} aria-labelledby={`inbox-day-${group.key}`} className="flex flex-col gap-2">
              <h2 id={`inbox-day-${group.key}`} className="text-label-sm font-semibold text-foreground/70">{group.label}</h2>
              <ul className="flex flex-col divide-y divide-border/60 rounded-md border border-border">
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
      <div className="flex min-h-8 justify-center">
        {inbox.hasMore && (
          <PrimaryButton ref={more} onClick={loadMore} aria-disabled={inbox.loadingMore} className={inbox.loadingMore ? 'cursor-wait opacity-50' : ''} data-inbox-more="">
            {inbox.loadingMore ? t('web.notifications.loading') : t('web.notifications.inbox.loadMore')}
          </PrimaryButton>
        )}
      </div>
    </PageColumn>
  )
}

/** The current minute (ms), updated each minute while the page is open. */
function useMinute(): number {
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / MINUTE) * MINUTE)
  useEffect(() => {
    const timer = setInterval(() => setMinute(Math.floor(Date.now() / MINUTE) * MINUTE), MINUTE / 4)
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
  const subject = subjectOf(item.payload)
  const unread = item.readAt === null
  const when = relativeTime(item.createdAt, new Date(minute), locale)
  const title = t(titleKeyOf(item.type), spaceWording({ personal }))
  const category = notificationTypeInfo(item.type)?.category ?? ''
  const onOpen = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    openItem(item, store)
  }
  return (
    <li className="flex items-start gap-3 px-3 py-2.5" data-inbox-item={item.id} data-unread={unread ? '' : undefined}>
      <span aria-hidden="true" className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-label-sm font-semibold text-foreground/70">
        {CATEGORY_GLYPHS[category] ?? '•'}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${unread ? 'bg-accent-solid' : 'bg-transparent'}`} />
          {link ? (
            <a href={link} onClick={onOpen} className={`min-w-0 text-label-sm text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${unread ? 'font-semibold' : ''}`} data-inbox-link="">
              {title}
            </a>
          ) : (
            <span className={`min-w-0 text-label-sm ${unread ? 'font-semibold' : ''}`}>{title}</span>
          )}
          {unread && <span className="sr-only">{t('web.notifications.unreadMark')}</span>}
        </div>
        {subject && <p className="break-words text-label-sm text-foreground/80" data-inbox-subject="">{subject}</p>}
        <p className="text-label-sm text-foreground/60">
          {[item.actor?.displayName ? t('web.notifications.inbox.by', { name: item.actor.displayName }) : null, fromOrg, when].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-1">
        {unread && (
          <button type="button" onClick={() => void store.markRead([item.id])} data-inbox-read="" aria-label={t('web.notifications.inbox.markReadOf', { title })} className="rounded px-2 py-1 text-label-sm text-foreground/80 hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {t('web.notifications.inbox.markRead')}
          </button>
        )}
        <button type="button" onClick={() => void store.archive(item.id)} data-inbox-archive="" aria-label={t('web.notifications.inbox.archiveOf', { title })} className="rounded px-2 py-1 text-label-sm text-foreground/80 hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          {t('web.notifications.inbox.archive')}
        </button>
      </div>
    </li>
  )
})
