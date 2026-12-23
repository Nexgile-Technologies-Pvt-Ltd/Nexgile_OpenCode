/**
 * What an organisation shared with a guest, `/shared/:orgSlug` (SGN-2.2): what waits for their approval first, then
 * the rest, each with what they may do and until when. Read again on window focus and every minute, so a document
 * given a moment ago shows, and one taken back goes.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GuestDocument } from '@nexgile/platform-client'
import { Notice } from '../pages/page-parts'
import { nameProps } from '../shell/display'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../specs/components/parts'
import type { SpecsClient } from '../specs/hooks/useSpecsProject'
import { sharedFileName } from '../specs/shares/model'
import { specsProblem } from '../specs/specs-errors'
import { GUEST_RECHECK_MS } from './recheck'
import { GUEST_ROLE_KEYS, lastDay, LIST_STATE_KEYS, splitDocuments, waitsForMe } from './model'
import type { GuestOrg } from './orgs'
import { guestDocumentPath } from './paths'

type Loaded = { status: 'loading' } | { status: 'ready'; items: GuestDocument[] } | { status: 'error'; error: unknown }

export function GuestHomePage({ org, client = platform }: { org: GuestOrg; client?: SpecsClient }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [list, setList] = useState<Loaded>({ status: 'loading' })
  const round = useRef(0)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const { items } = await client.call('guest.documents.list', { params: { orgId: org.orgId } })
      if (mine === round.current) setList({ status: 'ready', items })
    } catch (error) {
      if (mine !== round.current) return
      // the last access ended: an empty list says it
      if (specsProblem(error).gone) setList({ status: 'ready', items: [] })
      else setList(before => (before.status === 'ready' ? before : { status: 'error', error }))
    }
  }, [client, org.orgId])

  useEffect(() => {
    void load()
    const again = () => void load()
    const timer = setInterval(again, GUEST_RECHECK_MS)
    window.addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', again)
    }
  }, [load])

  const parts = splitDocuments(list.status === 'ready' ? list.items : [])
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 font-sans text-foreground sm:py-8" data-guest-home={org.slug}>
      <div className="flex flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className="break-words text-title font-semibold outline-none">{t('web.guest.home.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('web.guest.home.description', { org: org.name })}</p>
      </div>
      {list.status === 'loading' && <SkeletonRows rows={3} label={t('web.guest.home.loading')} />}
      {list.status === 'error' && <SpecsProblemNotice problem={specsProblem(list.error)} onRetry={() => void load()} />}
      {list.status === 'ready' && list.items.length === 0 && (
        <div data-guest-empty="">
          <Notice tone="info">{t('web.guest.home.empty', { org: org.name })}</Notice>
        </div>
      )}
      {parts.waiting.length > 0 && <DocumentList id="guest-waiting" title={t('web.guest.home.waiting')} items={parts.waiting} org={org} />}
      {parts.others.length > 0 && <DocumentList id="guest-others" title={t(parts.waiting.length > 0 ? 'web.guest.home.others' : 'web.guest.home.all')} items={parts.others} org={org} />}
    </div>
  )
}

export function DocumentList({ id, title, items, org }: { id: string; title: string; items: readonly GuestDocument[]; org: Pick<GuestOrg, 'slug'> }) {
  const { t, i18n } = useTranslation()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2" data-guest-list={id}>
      <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map(item => (
          <li key={item.documentId} className="flex flex-col gap-1 p-3 sm:p-4" data-guest-row={item.documentId}>
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <ShellLink href={guestDocumentPath(org.slug, item.documentId)} className="min-w-0 break-words text-label-lg font-semibold underline-offset-2 hover:underline" data-guest-document-link="">
                <span {...nameProps(item.specTitle ? `${item.specTitle}: ${item.title}` : item.title, 200)} />
              </ShellLink>
              <span className="break-all font-mono text-label-sm text-foreground/70">{sharedFileName(item)}</span>
            </p>
            <p className="text-label-sm text-foreground/70">
              {item.approval && <span className={waitsForMe(item.approval) ? 'font-medium text-foreground' : ''} data-guest-approval={item.approval}>{t(LIST_STATE_KEYS[item.approval])} · </span>}
              {t(GUEST_ROLE_KEYS[item.role])} · {t('web.guest.list.until', { date: lastDay(item.endsOn, i18n.language || 'en') })}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}
