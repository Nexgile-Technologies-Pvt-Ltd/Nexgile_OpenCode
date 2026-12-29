/**
 * "Shared with me" on the Specs home (EDT-7): the documents of other projects someone shared with the person, newest
 * first, each with its project, spec, file, the access given and who shared it; 20 at a time with Show more. Read
 * again on window focus, so a document shared a moment ago shows without a reload. Shown only when there is one (or
 * when the list could not be read).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SharedDocument } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { platform } from '../../shell/platform'
import { KeyBadge, RoleBadge, ShellLink, SpecsProblemNotice } from '../components/parts'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { sharedDocumentPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { sharedFileName, showsSharedFile } from './model'

const PAGE = 20

interface State {
  status: 'loading' | 'ready' | 'error'
  items: SharedDocument[]
  nextCursor: string | null
  error: unknown
  loadingMore: boolean
}

export function SharedWithMe({ orgId, orgSlug, client = platform, now = serverNow() }: { orgId: string; orgSlug: string; client?: SpecsClient; now?: number }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading', items: [], nextCursor: null, error: null, loadingMore: false })
  const round = useRef(0)

  const refresh = useCallback(async () => {
    const mine = ++round.current
    try {
      const page = await client.call('specs.shares.mine', { params: { orgId }, query: { limit: PAGE } })
      if (mine === round.current) setState({ status: 'ready', items: page.items, nextCursor: page.nextCursor, error: null, loadingMore: false })
    } catch (error) {
      // a failed read again keeps what is shown
      if (mine === round.current) setState(s => (s.status === 'ready' ? s : { ...s, status: 'error', error }))
    }
  }, [client, orgId])

  const more = async () => {
    const cursor = state.nextCursor
    if (!cursor || state.loadingMore) return
    const mine = ++round.current
    setState(s => ({ ...s, loadingMore: true }))
    try {
      const page = await client.call('specs.shares.mine', { params: { orgId }, query: { limit: PAGE, cursor } })
      if (mine !== round.current) return
      setState(s => ({ ...s, items: [...s.items, ...page.items.filter(i => !s.items.some(o => o.documentId === i.documentId))], nextCursor: page.nextCursor, loadingMore: false }))
    } catch (error) {
      if (mine === round.current) setState(s => ({ ...s, loadingMore: false, error }))
    }
  }

  useEffect(() => {
    void refresh()
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  if (state.status === 'loading' || (state.status === 'ready' && state.items.length === 0)) return null
  return (
    <section aria-labelledby="specs-shared-heading" className="flex flex-col gap-2" data-shared-with-me="">
      <h2 id="specs-shared-heading" className="text-label-lg font-semibold">{t('specs.shares.withMe.title')}</h2>
      <p className="text-label-sm text-foreground/70">{t('specs.shares.withMe.description')}</p>
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void refresh()} />}
      {state.items.length > 0 && (
        <ul className="flex flex-col gap-2" data-shared-list="">
          {state.items.map(item => <SharedRow key={item.documentId} item={item} orgSlug={orgSlug} now={now} />)}
        </ul>
      )}
      {state.status === 'ready' && state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} />}
      {state.nextCursor && (
        <div>
          <SecondaryButton onClick={() => void more()} disabled={state.loadingMore} aria-disabled={state.loadingMore} data-shared-more="">
            {state.loadingMore ? t('common.loading') : t('specs.project.activity.loadMore')}
          </SecondaryButton>
        </div>
      )}
    </section>
  )
}

function SharedRow({ item, orgSlug, now }: { item: SharedDocument; orgSlug: string; now: number }) {
  const { t, i18n } = useTranslation()
  const isNew = useNewScreens()
  const when = relativeTime(item.sharedAt, now, i18n.language || 'en') ?? ''
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-center sm:gap-4" data-shared-row={item.documentId}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ShellLink href={sharedDocumentPath(orgSlug, item.documentId)} className="min-w-0 break-words text-label-lg font-semibold underline-offset-2 hover:underline" data-shared-link="">
            <span {...nameProps(item.title, 200)} />
          </ShellLink>
          {showsSharedFile(item, isNew) && <span className="font-mono text-label-sm text-foreground/70" data-shared-file="">{sharedFileName(item)}</span>}
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-label-sm text-foreground/70">
          <span {...nameProps(item.projectName, 80)} />
          <KeyBadge projectKey={item.projectKey} />
          {item.specTitle && <span {...nameProps(item.specTitle, 80)} />}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-label-sm">
        <RoleBadge role={item.role} />
        <span className="text-foreground/70">
          {item.sharedByName ? t('specs.shares.withMe.sharedBy', { name: item.sharedByName }) : t('specs.shares.withMe.sharedBySomeone')}
          {when ? ' · ' : ''}
          {when && <time dateTime={item.sharedAt}>{when}</time>}
        </span>
      </div>
    </li>
  )
}
