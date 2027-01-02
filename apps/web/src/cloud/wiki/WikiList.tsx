/** The repositories of an organisation with their wikis. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, CircleAlert, CircleCheck, CircleDashed, PenLine, Search, Settings, type LucideIcon } from 'lucide-react'
import type { WikiEntry } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { hintRoom } from '../../languages/hint-room'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { KnowledgeGuide } from '../KnowledgeGuide'
import { CARD, FIELD, GUIDE_LINK, LINK } from '../looks'
import { useNoneWords } from '../repository-rights/my-rights'
import { RightsNote } from '../repository-rights/RightsNote'
import { wikiPath } from './address'
import { NotRead } from './parts'
import { PROBLEM_KEYS, wikiRefusal } from './problems'
import { shortCommit } from './shape'
import { useOrgWikis, useWikiRows, type WikiClient } from './use-wiki'
import { OrgWikiSettingsDialog } from './WikiSettingsDialogs'
import { useDrawnEachMinute } from '../../shell/use-now'

const REFRESH_MS = 60_000
const WRITING_MS = 5_000

const STATE: Readonly<Record<WikiEntry['state'], { icon: LucideIcon; look: string; key: string }>> = {
  none: { icon: CircleDashed, look: 'text-secondary', key: 'web.wiki.state.none' },
  writing: { icon: PenLine, look: 'text-accent', key: 'web.wiki.state.writing' },
  ready: { icon: CircleCheck, look: 'text-success', key: 'web.wiki.state.ready' },
  failed: { icon: CircleAlert, look: 'text-destructive', key: 'web.wiki.state.failed' },
}

function Entry({ entry, href }: { entry: WikiEntry; href: string }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { icon: Icon, look, key } = STATE[entry.state]
  return (
    <li className="relative flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-3 first:border-t-0 hover:bg-fill-hover" data-wiki={entry.repository.id} data-state={entry.state}>
      <ShellLink href={href} className="min-w-0 flex-1 basis-60 text-label font-medium outline-none wrap-anywhere after:absolute after:inset-0 focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset">{written(entry.repository.fullName)}</ShellLink>
      {entry.toLookAt > 0 && <span className="rounded-full bg-info-tint px-2 py-0.5 text-label-sm font-medium text-info">{t('web.wiki.tree.toLookAt', { count: entry.toLookAt, number: formatNumber(entry.toLookAt) })}</span>}
      <span className="text-label-sm text-secondary sm:w-56 sm:text-end">
        {entry.pages > 0 && t('web.wiki.list.pages', { count: entry.pages, number: formatNumber(entry.pages) })}
        {entry.commit && entry.checkedAt && <span title={formatDateTime(entry.checkedAt)}> · {shortCommit(entry.commit)}, {formatRelative(entry.checkedAt)}</span>}
      </span>
      <span className={`inline-flex items-center gap-1.5 text-label-sm font-medium sm:w-36 ${look}`}><Icon aria-hidden="true" className="size-4 shrink-0" />{t(key)}</span>
    </li>
  )
}

export function WikiList({ client, isWrongAddress, onOff }: { client: WikiClient; isWrongAddress: boolean; onOff(error: unknown): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const forThem = useNoneWords(orgId)
  const heading = usePageHeadingFocus()
  const [asked, setAsked] = useState('')
  const [words, setWords] = useTypedSearch(asked, setAsked)
  const rows = useWikiRows(client, orgId, asked)
  const org = useOrgWikis(client, orgId)
  const [isOpen, setOpen] = useState(false)
  const [said, setSaid] = useState('')
  const { items, again } = rows
  const orgAgain = org.again
  usePeriodicRefresh(() => { again(); orgAgain() }, items?.some(({ state }) => state === 'writing') ? WRITING_MS : REFRESH_MS)
  const error = rows.error ?? org.error
  useEffect(() => { if (error !== null) onOff(error) }, [error, onOff])
  const isNone = items?.length === 0 && !rows.isOther
  const problem = org.value?.problem ?? null
  return (
    <>
      <ShellLink href={`/o/${encodeURIComponent(slug)}/agents`} className={PROJECT_BACK} data-back-to-cowork=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.wiki.list.back')}</ShellLink>
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.wiki.list.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('web.wiki.list.about')}</p>
        </div>
        {org.value?.may.manage && <SecondaryButton onClick={() => setOpen(true)} aria-haspopup="dialog" className="min-h-10 gap-2" data-wikis-settings=""><Settings aria-hidden="true" className="size-4" />{t('web.wiki.org.button')}</SecondaryButton>}
      </header>
      <p role="status" className="sr-only" data-said="">{said}</p>
      {isWrongAddress && <Notice>{t('web.wiki.gone.about')}</Notice>}
      <RightsNote orgId={orgId} onlyProblems onLooked={again} />
      {problem && items && items.length > 0 && (
        <Notice tone="info">
          {t(PROBLEM_KEYS[problem], { day: '' })}
          {org.value?.may.manage && <> <ShellLink href={`/o/${encodeURIComponent(slug)}/settings/ai`} className={LINK} data-ai-settings="">{t('web.wiki.side.aiSettings')}</ShellLink></>}
        </Notice>
      )}
      <section aria-label={t('web.wiki.list.title')} className={`${CARD} flex flex-col`}>
        {(items === null || items.length > 0 || asked !== '' || words !== '') && (
          <search className="relative m-3 flex sm:m-4 sm:w-80" style={hintRoom(t('web.wiki.list.find'))}>
            <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
            <input type="search" value={words} maxLength={100} dir="auto" aria-label={t('web.wiki.list.find')} placeholder={t('web.wiki.list.find')} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8`} data-find-wiki="" />
          </search>
        )}
        {rows.error !== null && <div className="px-4 pb-4"><NotRead error={rows.error} reading={rows.reading} onRetry={again} /></div>}
        {items === null && rows.error === null && <div className="px-4 pb-4"><LoadingRows label={t('web.wiki.list.reading')} /></div>}
        {isNone && (asked !== ''
          ? <p role="status" className="border-t border-border px-4 py-6 text-label text-secondary" data-nothing-found="">{t('web.wiki.list.nothing')}</p>
          : (
            <div className="flex flex-col items-start gap-3 px-5 py-8" data-no-repository="">
              <h2 className="text-label-lg font-semibold">{t(forThem?.title ?? 'web.wiki.none.title')}</h2>
              <p className="max-w-3xl text-label text-secondary">{t(forThem?.about ?? 'web.wiki.none.about')}</p>
              {org.value?.may.manage && !forThem && <ShellLink href={`/o/${encodeURIComponent(slug)}/settings/git`} className={GUIDE_LINK}>{t('web.wiki.none.connect')}</ShellLink>}
            </div>
          ))}
        {items && items.length > 0 && <ul role="list" aria-busy={rows.isOther || undefined} className={`flex flex-col border-t border-border ${rows.isOther ? 'opacity-60' : ''}`} data-wikis={items.length}>{items.map((entry) => <Entry key={entry.repository.id} entry={entry} href={wikiPath(slug, entry.repository.id)} />)}</ul>}
        {rows.isMore && !rows.isOther && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
            <SecondaryButton onClick={rows.more} disabled={rows.reading} data-more="">{t('web.wiki.list.more')}</SecondaryButton>
            {rows.moreError !== null && <span role="alert" className="text-label-sm text-destructive">{t(wikiRefusal(rows.moreError).key, wikiRefusal(rows.moreError).values)}</span>}
          </div>
        )}
      </section>
      <KnowledgeGuide part="wiki" />
      {isOpen && <OrgWikiSettingsDialog client={client} orgId={orgId} read={org} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); setSaid(t('web.wiki.settings.saved')) }} />}
    </>
  )
}
