/**
 * What an organisation shared with a guest, `/shared/:orgSlug` (SGN-2.2): what waits for their approval first, then
 * the rest, each with what they may do and until when. Change requests that they are to decide (SCP-3) come before the
 * documents; the ones they decided stay listed below. Read again on window focus and every minute, so a document
 * given a moment ago shows, and one taken back goes.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GuestChangeRequestList, GuestDocument } from '@nexgile/platform-client'
import { Notice } from '../pages/page-parts'
import { nameProps } from '../shell/display'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { shownState } from '../specs/change-requests/model'
import { ChangeStateBadge } from '../specs/change-requests/parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../specs/components/parts'
import type { SpecsClient } from '../specs/hooks/useSpecsProject'
import { projectPath } from '../specs/paths'
import { sharedFileName } from '../specs/shares/model'
import { specsProblem } from '../specs/specs-errors'
import { GUEST_RECHECK_MS } from './recheck'
import { GUEST_ROLE_KEYS, lastDay, LIST_STATE_KEYS, splitDocuments, waitsForMe } from './model'
import type { GuestOrg, GuestOrgProject } from './orgs'
import { guestChangePath, guestDocumentPath } from './paths'

type Change = GuestChangeRequestList['items'][number]
type Loaded = { status: 'loading' } | { status: 'ready'; items: GuestDocument[]; changes: Change[] } | { status: 'error'; error: unknown }

export function GuestHomePage({ org, client = platform }: { org: GuestOrg; client?: SpecsClient }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [list, setList] = useState<Loaded>({ status: 'loading' })
  const round = useRef(0)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const params = { orgId: org.orgId }
      const [{ items }, changes] = await Promise.all([
        client.call('guest.documents.list', { params }),
        // the documents show also when these cannot be read
        client.call('guest.changeRequests.list', { params }).then((r) => r.items, () => null),
      ])
      if (mine === round.current) setList((before) => ({ status: 'ready', items, changes: changes ?? (before.status === 'ready' ? before.changes : []) }))
    } catch (error) {
      if (mine !== round.current) return
      // the last access ended: an empty list says it
      if (specsProblem(error).gone) setList({ status: 'ready', items: [], changes: [] })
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
  const changes = list.status === 'ready' ? list.changes : []
  const toDecide = changes.filter((c) => c.state === 'in_review')
  const decided = changes.filter((c) => c.state !== 'in_review')
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 font-sans text-foreground sm:py-8" data-guest-home={org.slug}>
      <div className="flex flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className="break-words text-title font-semibold outline-none">{t('web.guest.home.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('web.guest.home.description', { org: org.name })}</p>
      </div>
      {list.status === 'loading' && <SkeletonRows rows={3} label={t('web.guest.home.loading')} />}
      {list.status === 'error' && <SpecsProblemNotice problem={specsProblem(list.error)} onRetry={() => void load()} />}
      {(org.projects?.length ?? 0) > 0 && <ProjectList items={org.projects!} org={org} />}
      {list.status === 'ready' && list.items.length === 0 && !org.projects?.length && (
        <div data-guest-empty="">
          <Notice tone="info">{t('web.guest.home.empty', { org: org.name })}</Notice>
        </div>
      )}
      {toDecide.length > 0 && <ChangeList id="guest-changes" title={t('web.guest.home.changes')} items={toDecide} org={org} />}
      {parts.waiting.length > 0 && <DocumentList id="guest-waiting" title={t('web.guest.home.waiting')} items={parts.waiting} org={org} />}
      {parts.others.length > 0 && <DocumentList id="guest-others" title={t(parts.waiting.length > 0 ? 'web.guest.home.others' : 'web.guest.home.all')} items={parts.others} org={org} />}
      {decided.length > 0 && <ChangeList id="guest-decided" title={t('web.guest.home.decided')} items={decided} org={org} />}
    </div>
  )
}

/** SGN-10: the projects they have a role on, which open as they do for a member. */
export function ProjectList({ items, org }: { items: readonly GuestOrgProject[]; org: Pick<GuestOrg, 'slug'> }) {
  const { t, i18n } = useTranslation()
  return (
    <section aria-labelledby="guest-projects" className="flex flex-col gap-2" data-guest-list="guest-projects">
      <h2 id="guest-projects" className="text-label-lg font-semibold">{t('specs.guests.home.projects')}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map(item => (
          <li key={item.id} className="flex flex-col gap-1 p-3 sm:p-4" data-guest-project={item.key}>
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <ShellLink href={projectPath(org.slug, item.key)} className="min-w-0 break-words text-label-lg font-semibold underline-offset-2 hover:underline" data-guest-project-link="">
                <span {...nameProps(item.name, 200)} />
              </ShellLink>
              <span className="font-mono text-label-sm text-foreground/70">{item.key}</span>
            </p>
            <p className="text-label-sm text-foreground/70">{t(GUEST_ROLE_KEYS[item.role])} · {t('web.guest.list.until', { date: lastDay(item.endsOn, i18n.language || 'en') })}</p>
          </li>
        ))}
      </ul>
    </section>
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

export function ChangeList({ id, title, items, org }: { id: string; title: string; items: readonly Change[]; org: Pick<GuestOrg, 'slug'> }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2" data-guest-list={id}>
      <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map(item => (
          <li key={item.id} className="flex flex-col gap-1 p-3 sm:p-4" data-guest-change-row={item.key}>
            <ShellLink href={guestChangePath(org.slug, item.id)} className="w-fit min-w-0 max-w-full text-label-lg font-semibold underline-offset-2 wrap-anywhere hover:underline" data-guest-change-link="">
              <span {...nameProps(item.title, 200)} />
            </ShellLink>
            <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-foreground/70">
              <span className="font-mono">{item.key}</span>
              <ChangeStateBadge state={shownState(item)} />
              <span className="min-w-0 wrap-anywhere" dir="auto">{item.projectName}</span>
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}
