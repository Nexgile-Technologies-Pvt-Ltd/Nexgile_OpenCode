/** The documents that are shared with a guest, as the project holds them (`tree.ts`), with a search once there are many. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GuestDocument } from '@nexgile/platform-client'
import { nameProps } from '../shell/display'
import { ShellLink } from '../specs/components/parts'
import { GUEST_ROLE_KEYS, lastDay, LIST_STATE_KEYS, mayDo } from './model'
import type { GuestOrg } from './orgs'
import { guestDocumentPath } from './paths'
import { documentsIn, guestTree, sameAccess, withWords, type GuestGroup } from './tree'

/** From so many documents on somebody looks for one by its name. */
const SEARCH_FROM = 12

const HOME_MAY_KEYS = { approver: 'web.guest.home.may.approver', commenter: 'web.guest.home.may.commenter', viewer: 'web.guest.home.may.viewer' } as const

export function GuestTree({ id, title, items, org }: { id: string; title: string; items: readonly GuestDocument[]; org: Pick<GuestOrg, 'slug'> }) {
  const { t, i18n } = useTranslation()
  const field = useId()
  const [words, setWords] = useState('')
  const all = guestTree(items)
  const shown = withWords(all, words)
  const access = items.length > 1 ? sameAccess(items) : null
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2" data-guest-list={id}>
      <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
      {access && <p className="text-label-sm text-foreground/70" data-guest-may={access.role}>{t(HOME_MAY_KEYS[access.role], { date: lastDay(access.endsOn, i18n.language || 'en') })}</p>}
      {items.length >= SEARCH_FROM && (
        <div className="flex flex-col gap-1">
          <label htmlFor={field} className="text-label-sm font-medium">{t('web.guest.home.find')}</label>
          <input
            id={field}
            type="search"
            value={words}
            maxLength={200}
            onChange={event => setWords(event.target.value)}
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent sm:max-w-sm"
            data-guest-find=""
          />
        </div>
      )}
      {shown.length > 0 && (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {shown.map(group => <Group key={group.id} group={group} org={org} isAccessSaid={access !== null} isTop />)}
        </ul>
      )}
      <p role="status" className={shown.length === 0 ? 'text-label-sm text-foreground/70' : 'sr-only'} data-guest-find-none={shown.length === 0 ? '' : undefined}>
        {shown.length === 0 && t('web.guest.home.noMatch', { words: words.trim() })}
      </p>
    </section>
  )
}

function Group({ group, org, isAccessSaid, isTop = false }: { group: GuestGroup; org: Pick<GuestOrg, 'slug'>; isAccessSaid: boolean; isTop?: boolean }) {
  const access = isAccessSaid ? null : sameAccess(documentsIn(group))
  const said = isAccessSaid || access !== null
  return (
    <li className={`flex min-w-0 flex-col gap-1.5 ${isTop ? 'p-3 sm:p-4' : ''}`} data-guest-group={group.kind}>
      {group.kind === 'spec' ? (
        <>
          <p className="text-label font-medium wrap-anywhere"><span {...nameProps(group.title, 200)} /></p>
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-label-sm">
            {group.documents.map(item => <Document key={item.documentId} item={item} org={org} isAccessSaid={said} />)}
          </ul>
        </>
      ) : (
        <ul className="contents">
          <Document item={group.documents[0]!} org={org} isAccessSaid={said} isName />
        </ul>
      )}
      {access && <Access {...access} />}
      {group.below.length > 0 && (
        <ul className="ms-1 flex flex-col gap-4 border-s border-border ps-4 pt-1.5">
          {group.below.map(below => <Group key={below.id} group={below} org={org} isAccessSaid={said} />)}
        </ul>
      )}
    </li>
  )
}

function Access({ role, endsOn }: Pick<GuestDocument, 'role' | 'endsOn'>) {
  const { t, i18n } = useTranslation()
  return <p className="text-label-sm text-foreground/70">{t(GUEST_ROLE_KEYS[role])} · {t('web.guest.list.until', { date: lastDay(endsOn, i18n.language || 'en') })}</p>
}

/** `isName`: it stands for itself, not for one text of a spec. */
function Document({ item, org, isAccessSaid, isName = false }: { item: GuestDocument; org: Pick<GuestOrg, 'slug'>; isAccessSaid: boolean; isName?: boolean }) {
  const { t } = useTranslation()
  const state = item.approval ? t(LIST_STATE_KEYS[item.approval]) : item.written ? null : t('web.guest.home.notFinished')
  return (
    <li className="flex min-w-0 max-w-full flex-col gap-0.5" data-guest-row={item.documentId}>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <ShellLink
          href={guestDocumentPath(org.slug, item.documentId)}
          // the same word stands in every spec: heard alone it has to say which
          aria-label={item.specTitle ? `${item.title}: ${item.specTitle}` : undefined}
          className={`inline-flex min-h-6 min-w-0 items-center wrap-anywhere underline-offset-2 ${isName ? 'text-label font-medium' : ''} underline`}
          data-guest-document-link=""
        >
          <span {...nameProps(item.title, 200)} />
        </ShellLink>
        {state && <span className="text-label-sm text-foreground/70" data-guest-approval={item.approval ?? undefined} data-guest-not-finished={item.approval ? undefined : ''}>{state}</span>}
      </span>
      {!isAccessSaid && <Access role={mayDo(item)} endsOn={item.endsOn} />}
    </li>
  )
}
