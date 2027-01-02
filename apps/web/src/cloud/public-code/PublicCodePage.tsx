/**
 * New code against public code, `/o/:orgSlug/agents/searches/public-code` (SCN-7, docs/cloud/public-code-check.md): what the organisation wants, what it is compared
 * with, and each check that was made, with a file for the legal department.
 */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download, Search, Settings } from 'lucide-react'
import { LICENCE_KINDS, PUBLIC_CODE_LIMITS as L, type PublicCodeCheck, type PublicCodeOverview } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { hintRoom } from '../../languages/hint-room'
import { browserTimeZone, formatDate, formatDateTime, formatNumber, formatRelative } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { spreadsheetQuery } from '../../specs/spreadsheet'
import { CARD, FIELD, LABEL, LINK } from '../looks'
import { repositoriesOf } from '../repositories'
import { RightsNote } from '../repository-rights/RightsNote'
import { searchesPath } from '../searches/address'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { WeakCodeGuide } from '../WeakCodeGuide'
import { askedOf, checksPath, filterOf, isFiltered, type AskedChecks } from './asked'
import { ActionMark, HitView, NotRead, OutcomeMark, Refused } from './parts'
import { publicCodeProblem } from './problems'
import { PublicCodeSettings } from './PublicCodeSettings'
import { RemoveServiceDialog, ServiceDialog } from './ServiceDialogs'
import { useChecks, useOverview, type PublicCodeClient } from './use-public-code'
import { againstWords, byWeight, counted, KIND_KEYS, setWords, STATE_KEYS, WHY_KEYS } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const REFRESH_MS = 60_000
const PAGE = 'mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5'

/** What happens with a passage, for each kind of licence. */
function Rules({ overview: { settings, mayManage }, onSettings }: { overview: PublicCodeOverview; onSettings(): void }) {
  const { t } = useTranslation()
  const { rules, allowed, isOn, waitsForCheck } = settings
  return (
    <section aria-labelledby="public-code-rules" className={`${CARD} flex min-w-0 flex-col p-4`} data-rules={isOn ? 'on' : 'off'}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="public-code-rules" className="text-label-lg font-semibold">{t('web.publicCode.rules.title')}</h2>
        {mayManage && <SecondaryButton onClick={onSettings} aria-haspopup="dialog" className="gap-2" data-open-settings=""><Settings aria-hidden="true" className="size-4" />{t('web.publicCode.settings.button')}</SecondaryButton>}
      </div>
      <p className="mt-1 text-label" data-on={isOn}>{t(isOn ? 'web.publicCode.rules.on' : 'web.publicCode.rules.off')}{!isOn && !mayManage && ` ${t('web.publicCode.card.whoTurnsOn')}`}</p>
      <dl className="mt-2 flex min-w-0 flex-col">
        {LICENCE_KINDS.map((kind) => (
          <div key={kind} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border py-2" data-kind={kind}>
            <dt className="min-w-0 text-label">{t(KIND_KEYS[kind].name)}</dt><dd><ActionMark action={rules[kind]} /></dd>
          </div>
        ))}
      </dl>
      <ul role="list" className="flex flex-col gap-1 border-t border-border pt-2 text-label-sm text-secondary">
        <li>{t(waitsForCheck ? 'web.publicCode.rules.waits' : 'web.publicCode.rules.waitsNot')}</li>
        {allowed.length > 0 && <li className="wrap-anywhere">{t('web.publicCode.rules.allowed')} {allowed.map((name) => written(name)).join(', ')}</li>}
      </ul>
    </section>
  )
}

/** What new code is compared with: our own set, and the service that somebody entered. */
function Against({ overview: { set, setProblem, settings: { service }, mayManage }, onService, onRemove }: { overview: PublicCodeOverview; onService(): void; onRemove(): void }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="public-code-against" className={`${CARD} flex min-w-0 flex-col gap-3 p-4`}>
      <h2 id="public-code-against" className="text-label-lg font-semibold">{t('web.publicCode.against.title')}</h2>
      <div className="flex min-w-0 flex-col gap-0.5" data-set={set?.made ?? setProblem ?? 'no_set'}>
        <h3 className="text-label font-medium">{t('web.publicCode.set.title')}</h3>
        <p className="text-label-sm text-secondary">{set ? setWords(t, set) : t(setProblem === 'set_unreadable' ? 'web.publicCode.why.set_unreadable' : 'web.publicCode.set.missing')}</p>
        {set && <p className="text-label-sm text-secondary">{t('web.publicCode.set.stays')}</p>}
      </div>
      <div className="flex min-w-0 flex-col items-start gap-1 border-t border-border pt-3" data-service={service === null ? 'none' : (service.problem ?? 'fine')}>
        <h3 className="text-label font-medium">{t('web.publicCode.service.heading')}</h3>
        {service === null ? <p className="text-label-sm text-secondary">{t('web.publicCode.service.none')}</p> : (
          <>
            <p className="max-w-full text-label-sm wrap-anywhere"><code className="font-mono">{written(service.address)}</code></p>
            <p className="text-label-sm text-secondary wrap-anywhere">{service.agreedBy?.displayName ? t('web.publicCode.service.agreedBy', { name: written(service.agreedBy.displayName), day: formatDate(service.agreedAt) }) : t('web.publicCode.service.agreedAt', { day: formatDate(service.agreedAt) })}</p>
            {service.problem && <p className="text-label-sm text-destructive" data-service-problem="">{t(WHY_KEYS[service.problem])}</p>}
          </>
        )}
        {mayManage && (
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" onClick={onService} aria-haspopup="dialog" className={`${LINK} min-h-6`} data-open-service="">{t(service === null ? 'web.publicCode.service.enter' : 'web.publicCode.service.change')}</button>
            {service !== null && <button type="button" onClick={onRemove} aria-haspopup="dialog" className={`${LINK} min-h-6`} data-remove-service="">{t('web.publicCode.service.stop')}</button>}
          </p>
        )}
      </div>
    </section>
  )
}

function Entry({ check }: { check: PublicCodeCheck }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { pullRequest, hits, whys } = check
  const isLink = pullRequest !== null && /^https?:\/\//i.test(pullRequest.url)
  return (
    <li className="flex min-w-0 flex-col gap-1 border-t border-border px-4 py-3" data-check={check.id} data-state={check.state}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 text-label font-medium wrap-anywhere">
          {written(check.repository.fullName)} {pullRequest && (isLink ? <a href={pullRequest.url} target="_blank" rel="noopener noreferrer" className={LINK} data-pull-request="">#{pullRequest.number}</a> : <span>#{pullRequest.number}</span>)}
        </h3>
        <OutcomeMark check={check} />
      </div>
      <p className="text-label-sm text-secondary wrap-anywhere">
        <span>{written(check.branch)}{check.commit && ` · ${check.commit.slice(0, 8)}`}</span> · <time dateTime={check.createdAt} title={formatDateTime(check.createdAt)}>{formatRelative(check.createdAt)}</time> · {counted(t, 'web.publicCode.list.lines', check.lines)}
      </p>
      <p className="text-label-sm text-secondary wrap-anywhere" data-against="">{check.state !== 'checked' && `${t(STATE_KEYS[check.state])} `}{whys.map((why) => `${t(WHY_KEYS[why])} `)}{againstWords(t, check)}</p>
      {hits.length > 0 && (
        <details data-hits={hits.length}>
          <summary className={`${LINK} inline-flex min-h-6 cursor-pointer items-center`}>{counted(t, 'web.publicCode.list.places', hits.length)}</summary>
          <ul role="list" className="mt-1 flex flex-col">{byWeight(hits).map((hit, n) => <HitView key={n} hit={hit} />)}</ul>
          {hits.length >= L.hits && <p className="text-label-sm text-secondary">{t('web.publicCode.list.placesCut', { number: formatNumber(L.hits) })}</p>}
        </details>
      )}
    </li>
  )
}

/** The name has letters, numbers and lines only, so nothing in it is written in another way. */
const fileNameOf = (answer: Response): string => /filename\*=UTF-8''([\w.-]+)/i.exec(answer.headers.get('content-disposition') ?? '')?.[1] ?? 'public-code-checks.csv'

function Checks({ client, orgId, asked, onAsked, onOff }: { client: PublicCodeClient; orgId: string; asked: AskedChecks; onAsked(next: AskedChecks): void; onOff(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(asked.words, (typed) => onAsked({ ...asked, words: typed }))
  const repositories = useAnswer(orgId, (signal) => repositoriesOf(client, orgId, signal))
  const rows = useChecks(client, orgId, asked)
  const { items, again, error } = rows
  usePeriodicRefresh(again, REFRESH_MS)
  const file = useStep()
  const save = () => file.run(async () => {
    try {
      const answer = await client.download('publicCode.file', { params: { orgId }, query: { ...filterOf(asked), ...spreadsheetQuery(), timeZone: browserTimeZone() ?? 'UTC' } })
      saveBlobAs(await answer.blob(), fileNameOf(answer))
    } catch (error) {
      if (publicCodeProblem(error).isOff) onOff()
      throw error
    }
  })
  const choices = repositories.value ?? []
  const isListed = asked.repository === null || choices.some((one) => one.id === asked.repository)
  return (
    <section aria-labelledby="public-code-checks" className={`${CARD} flex flex-col`} data-checks={items?.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-3">
        <h2 id="public-code-checks" className="text-label-lg font-semibold">{t('web.publicCode.list.title')}</h2>
        <SecondaryButton onClick={save} disabled={file.busy || !items?.length} aria-busy={file.busy || undefined} className="gap-2" data-save-file=""><Download aria-hidden="true" className="size-4" />{t('web.publicCode.list.save')}</SecondaryButton>
      </div>
      <search className="flex min-w-0 flex-wrap items-end gap-3 px-4 py-3" data-check-filters="">
        <span className="relative flex w-full min-w-0 sm:w-72" style={hintRoom(t('web.publicCode.list.find'))}>
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
          <input type="search" value={words} maxLength={200} dir="auto" aria-label={t('web.publicCode.list.find')} placeholder={t('web.publicCode.list.find')} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8`} data-find="" />
        </span>
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1 sm:max-w-60">
          <label htmlFor={`${id}-show`} className={LABEL}>{t('web.publicCode.list.show')}</label>
          <select id={`${id}-show`} value={asked.show} onChange={({ target }) => onAsked({ ...asked, show: askedOf(`?show=${target.value}`).show })} className={`${FIELD} h-9 w-full`} data-show="">
            <option value="all">{t('web.publicCode.list.showAll')}</option><option value="hits">{t('web.publicCode.list.showHits')}</option><option value="not_checked">{t('web.publicCode.list.showNotChecked')}</option>
          </select>
        </div>
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1 sm:max-w-72">
          <label htmlFor={`${id}-repository`} className={LABEL}>{t('web.searches.repository')}</label>
          <select id={`${id}-repository`} value={asked.repository ?? ''} onChange={({ target }) => onAsked({ ...asked, repository: target.value || null })} className={`${FIELD} h-9 w-full`} data-choose-repository="">
            <option value="">{t('web.publicCode.list.anyRepository')}</option>
            {!isListed && <option value={asked.repository!}>{t('web.publicCode.list.thisRepository')}</option>}
            {choices.map((one) => <option key={one.id} value={one.id}>{written(one.name)}</option>)}
          </select>
        </div>
      </search>
      <div className="px-4 pb-3 empty:hidden"><RightsNote orgId={orgId} onlyProblems onLooked={() => { repositories.again(); again() }} /></div>
      <div className="px-4 empty:hidden"><Refused error={file.error} /></div>
      {error !== null && <div className="px-4 pb-4"><NotRead error={error} reading={rows.reading} onRetry={again} /></div>}
      {items === null && error === null && <div className="px-4 pb-4"><LoadingRows label={t('web.publicCode.reading')} /></div>}
      {items?.length === 0 && !rows.isOther && (
        <p className="flex flex-wrap gap-x-3 border-t border-border px-4 py-5 text-label text-secondary" data-no-checks="">
          {t(isFiltered(asked) ? 'web.publicCode.list.noneSuch' : 'web.publicCode.list.none')}
          {isFiltered(asked) && <button type="button" onClick={() => onAsked(askedOf(''))} className={LINK} data-show-all="">{t('web.publicCode.list.clear')}</button>}
        </p>
      )}
      {items && items.length > 0 && <ul role="list" aria-busy={rows.isOther || undefined} className={`flex flex-col ${rows.isOther ? 'opacity-60' : ''}`}>{items.map((check) => <Entry key={check.id} check={check} />)}</ul>}
      {rows.isMore && !rows.isOther && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
          <SecondaryButton onClick={rows.more} disabled={rows.reading} data-more="">{t('web.publicCode.list.more')}</SecondaryButton>
          <Refused error={rows.moreError} />
        </div>
      )}
    </section>
  )
}

/** `isOwnPage`: the searches of whole repositories are turned off, so this is all that stands behind Searches. */
export function PublicCodePage({ client, isOwnPage }: { client: PublicCodeClient; isOwnPage: boolean }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const search = useShellSearch()
  const asked = useMemo(() => askedOf(search), [search])
  const read = useOverview(client, orgId)
  const { value: overview, again, error } = read
  usePeriodicRefresh(again, REFRESH_MS)
  const [dialog, setDialog] = useState<'settings' | 'service' | 'remove' | null>(null)
  const [said, setSaid] = useState('')
  const [isOff, setOff] = useState(false)
  const onOff = useCallback(() => setOff(true), [])
  if (isOff || (error !== null && publicCodeProblem(error).isOff)) return <FeatureDisabledPage flag="cloud.public_code_check" />
  const saved = (next: PublicCodeOverview) => {
    read.put(next)
    setDialog(null)
    setSaid(t('web.publicCode.said'))
  }
  const base = `/o/${encodeURIComponent(slug)}/agents`
  const common = { client, orgId, onClose: () => setDialog(null), onSaved: saved, onOld: again }
  const nobodyCompares = overview !== null && overview.settings.isOn && overview.set === null && overview.settings.service === null
  return (
    <div className={PAGE} data-public-code-page="" data-ready={overview !== null && !read.isOther ? '' : undefined}>
      <ShellLink href={isOwnPage ? base : searchesPath(slug)} className={PROJECT_BACK} data-back=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t(isOwnPage ? 'web.searches.back' : 'web.searches.title')}</ShellLink>
      <header className="flex min-w-0 flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.publicCode.title')}</h1>
        <p className={PAGE_DESCRIPTION}>{t('web.publicCode.intro')}</p>
      </header>
      <p role="status" className="sr-only" data-said="">{said}</p>
      {nobodyCompares && <Notice tone="info"><span data-nobody-compares="">{t('web.publicCode.set.none')}</span></Notice>}
      {error !== null && <NotRead error={error} reading={read.reading} onRetry={again} />}
      {overview === null && error === null && <div className={`${CARD} p-5`}><LoadingRows label={t('web.publicCode.reading')} /></div>}
      {overview && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
          <Rules overview={overview} onSettings={() => setDialog('settings')} />
          <Against overview={overview} onService={() => setDialog('service')} onRemove={() => setDialog('remove')} />
        </div>
      )}
      {(overview !== null || error !== null) && <Checks client={client} orgId={orgId} asked={asked} onAsked={(next) => navigateShell(checksPath(slug, next), { replace: true })} onOff={onOff} />}
      <WeakCodeGuide part="publicCode" />
      {dialog === 'settings' && overview && <PublicCodeSettings {...common} settings={overview.settings} />}
      {dialog === 'service' && overview && <ServiceDialog {...common} settings={overview.settings} />}
      {dialog === 'remove' && overview?.settings.service && <RemoveServiceDialog {...common} host={written(new URL(overview.settings.service.address).host)} />}
    </div>
  )
}
