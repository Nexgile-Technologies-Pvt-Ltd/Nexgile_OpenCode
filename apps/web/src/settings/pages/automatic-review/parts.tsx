/** What the cards of the page of the automatic review share (PRQ-2): a repository's name, a link to the code host, and a long list that shows some rows at a time. */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecsRepositoryProvider } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { nameProps } from '../../../shell/display'
import { hostNameKey } from '../../../shell/git-host-name'
import type { PagedListSnapshot } from '../../components/paged-list'
import { safeExternalUrl } from '../git-model'
import { folderOfRepository, isMatch, isOwnServer, nameOfRepository } from './review-model'

export const LINK = 'font-medium text-accent underline underline-offset-2 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** "shop-demo", and below it "GitHub · acme" or "GitLab, own server · acme". */
export function RepositoryName({ repository }: { repository: { fullName: string; provider: string; url?: string | null } }) {
  const { t } = useTranslation()
  const folder = folderOfRepository(repository.fullName)
  const host = t(hostNameKey(repository.provider as SpecsRepositoryProvider))
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="font-medium wrap-anywhere" title={repository.fullName}>{nameOfRepository(repository.fullName)}</span>
      <span className="text-secondary wrap-anywhere">{isOwnServer(repository) ? t('web.settings.review.ownServer', { host }) : host}{folder && <> · <span {...nameProps(folder, 100)} /></>}</span>
    </span>
  )
}

/** A page of the code host in a new tab; the bare words when its address is none. */
export function HostLink({ url, children, label, name }: { url: string | null; children: string; label: string; name?: string }) {
  const { t } = useTranslation()
  const href = url === null ? null : safeExternalUrl(url)
  if (href === null) return <span className="wrap-anywhere">{children}</span>
  return <a href={href} target="_blank" rel="noopener noreferrer" className={`${LINK} wrap-anywhere`} aria-label={`${label} ${t('cloud.share.newTab')}`} data-host-link={name}>{children}</a>
}

/** So many rows are drawn at first, and with each press: a company may have thousands of repositories, and the page has them all from one answer. */
const ROWS = 50

export interface LongList<T> {
  text: string
  search(text: string): void
  snapshot: PagedListSnapshot<T>
  more(): void
}

/** The rows of a list that is here whole: those that a search finds, and of them the first ones until somebody wants more. */
export function useLongList<T extends { fullName: string }>(rows: readonly T[]): LongList<T> {
  const [text, setText] = useState('')
  const [shown, setShown] = useMoreLines(ROWS)
  const found = useMemo(() => (text.trim() === '' ? rows : rows.filter((r) => isMatch(r, text))), [rows, text])
  const snapshot = useMemo<PagedListSnapshot<T>>(() => ({ status: 'ready', items: found.slice(0, shown), error: null, hasMore: found.length > shown, loadingMore: false }), [found, shown])
  return { text, snapshot, search: (next) => { setText(next); setShown(ROWS) }, more: () => setShown((n) => n + ROWS) }
}
