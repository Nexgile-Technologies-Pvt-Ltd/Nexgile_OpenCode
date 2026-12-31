/** The pages of a wiki, each under the one that it stands under, and the search in them. What is found stands in the place of the pages. */
import { Fragment, useDeferredValue, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import type { Wiki, WikiHit } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, FIELD, LINK } from '../looks'
import type { Read } from '../use-answer'
import { NotRead } from './parts'
import { markedOf, pathTo, treeOf, type TreePage } from './shape'
import { shortName } from '../repositories'

/** More pages than this are folded: only the ones on the way to the open page show what is below them. */
const ALL_OPEN = 40

function Pages({ pages, open, path, isFolded, hrefOf, depth = 0 }: { pages: readonly TreePage[]; open: string | null; path: readonly string[]; isFolded: boolean; hrefOf(page: string): string; depth?: number }) {
  const { t } = useTranslation()
  return (
    <ul role="list" className={`flex flex-col gap-0.5 ${depth > 0 ? 'ps-2' : ''}`}>
      {pages.map(({ slug, title, toLookAt, under }) => (
        <li key={slug}>
          <ShellLink
            href={hrefOf(slug)} aria-current={slug === open ? 'page' : undefined} dir="auto" data-page={slug}
            className={`flex min-h-8 items-center justify-between gap-2 !rounded-md px-2.5 py-1 text-label wrap-anywhere ${slug === open ? 'bg-accent-tint font-semibold text-accent' : 'hover:bg-fill-hover'}`}
          >
            <span className="min-w-0">{written(title)}</span>
            {toLookAt > 0 && <span className="shrink-0 rounded-full bg-info-tint px-1.5 text-label-sm font-medium text-info tabular-nums" title={t('web.wiki.tree.toLookAt', { count: toLookAt, number: formatNumber(toLookAt) })}><span aria-hidden="true">{formatNumber(toLookAt)}</span><span className="sr-only">, {t('web.wiki.tree.toLookAt', { count: toLookAt, number: formatNumber(toLookAt) })}</span></span>}
          </ShellLink>
          {under.length > 0 && (!isFolded || path.includes(slug)) && <Pages pages={under} open={open} path={path} isFolded={isFolded} hrefOf={hrefOf} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  )
}

function Hits({ hits, words, hrefOf }: { hits: readonly WikiHit[]; words: string; hrefOf(page: string, anchor: string | null): string }) {
  return (
    <ul role="list" className="flex flex-col">
      {hits.map(({ page, title, heading, anchor, text }, n) => (
        <li key={`${page}#${anchor}-${n}`} className="border-t border-border first:border-t-0">
          <ShellLink href={hrefOf(page, anchor || null)} dir="auto" className="flex flex-col gap-0.5 px-2.5 py-2 text-label-sm wrap-anywhere hover:bg-fill-hover" data-hit={page}>
            <span className="font-medium">{written(title)}{heading !== '' && heading !== title && <> · {written(heading)}</>}</span>
            <span className="line-clamp-3 text-secondary">{markedOf(written(text), words).map((part, at) => (part.isFound ? <mark key={at} className="bg-accent-tint-strong text-foreground">{part.text}</mark> : <Fragment key={at}>{part.text}</Fragment>))}</span>
          </ShellLink>
        </li>
      ))}
    </ul>
  )
}

export interface WikiTreeProps {
  wiki: Wiki
  open: string | null
  words: string
  onWords(words: string): void
  /** What is searched: the words that were typed, once the typing stopped. */
  asked: string
  hits: Read<WikiHit[]>
  allHref: string
  hrefOf(page: string, anchor?: string | null): string
}
export function WikiTree({ wiki, open, words, onWords, asked, hits, allHref, hrefOf }: WikiTreeProps) {
  const { t } = useTranslation()
  const pages = useMemo(() => treeOf(wiki.pages), [wiki.pages])
  const path = useMemo(() => pathTo(wiki.pages, open), [wiki.pages, open])
  const shown = useDeferredValue(hits.value)
  const isSearch = asked !== ''
  return (
    <>
      <nav aria-label={t('web.wiki.tree.label')} className={`${CARD} flex min-h-24 flex-col gap-1.5 overflow-y-auto overscroll-contain p-3 [scrollbar-width:thin]`} data-wiki-tree="">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 px-1">
          <p className="min-w-0 text-label font-semibold wrap-anywhere" title={written(wiki.repository.fullName)}>{shortName(wiki.repository.fullName)}</p>
          <ShellLink href={allHref} className={LINK} data-all-wikis="">{t('web.wiki.tree.all')}</ShellLink>
        </div>
        {isSearch ? (
          <div aria-busy={hits.isOther || undefined} className={hits.isOther && hits.value ? 'opacity-60' : ''} data-hits="">
            <p role="status" className="px-2.5 pb-1 text-label-sm text-secondary">{hits.value && !hits.isOther ? (hits.value.length === 0 ? t('web.wiki.search.nothing') : t('web.wiki.search.found', { count: hits.value.length, number: formatNumber(hits.value.length) })) : ''}</p>
            {hits.error !== null && <NotRead error={hits.error} reading={hits.reading} onRetry={hits.again} />}
            {!hits.value && hits.error === null && <LoadingRows label={t('web.wiki.search.reading')} />}
            {shown && <Hits hits={shown} words={asked} hrefOf={hrefOf} />}
          </div>
        ) : <Pages pages={pages} open={open} path={path} isFolded={wiki.pages.length > ALL_OPEN} hrefOf={hrefOf} />}
      </nav>
      <search className="relative flex shrink-0">
        <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary" />
        <input
          type="search" value={words} maxLength={200} dir="auto" aria-label={t('web.wiki.search.label')} placeholder={t('web.wiki.search.label')} data-search-wiki=""
          onChange={({ target }) => onWords(target.value)} className={`${FIELD} h-9 w-full rounded-lg ps-9`}
        />
      </search>
    </>
  )
}
