/** The published creations of a person, and for administrators those of everybody (SHW-3): who opened each, when last, and when it ends. */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Globe } from 'lucide-react'
import { memberAllows, type ListedPublication, type PublicationList } from '@nexgile/platform-client'
import { PAGE_DESCRIPTION, PAGE_TITLE } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../settings/components/SettingsTable'
import { usePagedList, useSaidBeside } from '../../settings/components/use-paged-list'
import { useToldApartInOrg } from '../../settings/told-apart-in-org'
import { useSettled } from '../../settings/components/use-settled'
import { shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { canCreateWorkspace } from '../agents/agents-model'
import { BackToCowork } from '../BackToCowork'
import { LINK } from '../looks'
import { publishedPath } from './paths'
import { AUDIENCE_KEYS, dayWords, isHeldBack, publishProblem, visitWords } from './published-model'
import type { VisitClient } from './visit'

const SEARCH_MS = 300

export function PublishedList({ client }: { client: VisitClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const [whose, setWhose] = useState<'mine' | 'all'>('mine')
  const [text, setText] = useState('')
  const search = useSettled(text.trim(), SEARCH_MS)
  const [ending, setEnding] = useState<ListedPublication | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [read, list] = usePagedList<ListedPublication, PublicationList & { items: ListedPublication[] }>(`published:${org.orgId}:${whose}:${search}`, async (cursor) => {
    const page = await client.call('publications.list', { params: { orgId: org.orgId }, query: { whose, ...(search && { search }), ...(cursor && { cursor }) } })
    return { ...page, items: page.publications }
  })
  const items = useToldApartInOrg(org.orgId, read.items)
  const pages = { ...read, items }
  const beside = useSaidBeside(pages)
  const total = pages.page?.total ?? 0
  // In a personal space all of them are one's own
  const mayAll = (beside?.mayAll ?? false) && !org.personal
  const columns = useMemo<SettingsColumn<ListedPublication>[]>(() => [
    {
      key: 'page', header: t('cloud.published.list.page'), className: 'align-top min-w-0',
      cell: (one) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <ShellLink href={publishedPath(org.slug, one.id)} className={`${LINK} text-label wrap-anywhere`}>{shortName(one.title, 200)}</ShellLink>
          <span className="text-secondary wrap-anywhere">
            {whose === 'all' && one.createdBy ? t('cloud.published.list.madeBy', { name: shortName(one.createdBy.displayName ?? t('web.settings.previews.unnamed'), 60) }) : null}
            {whose === 'all' && one.createdBy ? ' · ' : ''}{one.workspaceName ? shortName(one.workspaceName, 60) : t('cloud.published.list.noWorkspace')}
          </span>
        </div>
      ),
    },
    {
      key: 'who', header: t('cloud.published.list.who'), className: 'align-top wrap-anywhere', wideOnly: true,
      cell: (one) => (
        <>
          {one.audience === 'people' ? t('cloud.share.for.people', { count: one.people.length }) : t(AUDIENCE_KEYS[one.audience], { org: org.name })}
          {isHeldBack(one) && <span className="block text-info">{t('cloud.published.list.held')}</span>}
        </>
      ),
    },
    { key: 'visits', header: t('cloud.published.list.visits'), className: 'align-top wrap-anywhere', cell: (one) => visitWords(one, locale, t) },
    { key: 'ends', header: t('cloud.published.list.ends'), className: 'align-top', wideOnly: true, cell: (one) => <time dateTime={one.expiresAt}>{dayWords(one.expiresAt, locale)}</time> },
    {
      key: 'end', header: <span className="sr-only">{t('cloud.published.end.button')}</span>, className: 'align-top text-end',
      cell: (one) => <SecondaryButton aria-label={t('cloud.published.end.of', { name: one.title })} onClick={() => setEnding(one)} data-list-unpublish={one.id}>{t('cloud.published.end.button')}</SecondaryButton>,
    },
  ], [locale, org.name, org.slug, t, whose])
  const isEmpty = pages.status === 'ready' && pages.items.length === 0
  return (
    <div className="mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4" data-published-list={whose}>
      <BackToCowork slug={org.slug} />
      <div className="flex min-w-0 flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.titles.published')}</h1>
        <p className={PAGE_DESCRIPTION}>
          {t('cloud.published.list.lead')}
          {memberAllows(org, 'org.update') && <>{' '}<ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/published-pages`} className="text-accent underline underline-offset-4">{t('cloud.published.publish.toRules')}</ShellLink></>}
        </p>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {mayAll && (
          <div role="group" aria-label={t('cloud.published.list.whose')} className="flex rounded-lg border border-border p-0.5">
            {(['mine', 'all'] as const).map((one) => (
              <button
                key={one} type="button" aria-pressed={whose === one} onClick={() => { setNotice(null); setWhose(one) }} data-published-whose={one}
                className="min-h-8 rounded-md px-3 text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:bg-fill-selected max-sm:min-h-11"
              >
                {t(one === 'mine' ? 'cloud.published.list.mine' : 'cloud.published.list.all')}
              </button>
            ))}
          </div>
        )}
        {!(isEmpty && text === '') && <ListSearch label={t('cloud.published.list.search')} value={text} onChange={setText} />}
        <p role="status" className="text-label-sm text-secondary" data-published-count={total}>{pages.status === 'ready' && total > 0 ? t(search ? 'web.settings.previews.found' : 'cloud.published.list.count', { count: total }) : ''}</p>
      </div>
      {notice && <Notice tone="info">{notice}</Notice>}
      <SettingsTable
        name="published" caption={t('cloud.published.list.caption')} columns={columns} snapshot={pages} rowKey={(one: ListedPublication) => one.id} rowLabel={(one) => one.title}
        emptyText={search ? t('web.settings.table.noMatch') : <ListEmpty icon={Globe} title={t('cloud.published.list.empty')}>{t(canCreateWorkspace(org) ? 'cloud.published.list.emptyHint' : 'cloud.published.list.emptyHintReader')}</ListEmpty>}
        onLoadMore={() => void list.loadMore()} onRetry={() => void (pages.status === 'error' ? list.load() : list.loadMore())}
      />
      {ending && (
        <ConfirmDialog
          name="unpublish" danger title={t('cloud.published.end.title', { name: ending.title })} description={<p>{t('cloud.published.end.text')}</p>}
          confirmLabel={t('cloud.published.end.button')} busyLabel={t('cloud.published.end.busy')} onClose={() => setEnding(null)} describe={publishProblem}
          onConfirm={async () => {
            await client.call('publications.end', { params: { orgId: org.orgId, publicationId: ending.id } })
            setEnding(null)
            setNotice(t('cloud.published.said.ended', { name: shortName(ending.title, 80) }))
            void list.refresh()
          }}
        />
      )}
    </div>
  )
}
