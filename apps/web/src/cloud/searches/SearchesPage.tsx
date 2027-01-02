/**
 * The page Searches of Cowork, `/o/:orgSlug/agents/searches?repository=…` and `/o/:orgSlug/agents/searches/:searchId` (SCN-2, docs/cloud/code-searches.md):
 * whole repositories searched, by hand or on a schedule: for weaknesses, and (SCN-5) for slow places, code that nobody uses, behaviour without a test, and
 * barriers. What is found stands on the page Security, each kind in its own view. Beside them stands whether new code is
 * copied from public code (SCN-7), with a page of its own behind `/agents/searches/public-code`.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { CODE_SEARCH_AREAS, memberAllows, type CodeSearch, type CodeSearchKind } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore, useSetFlags } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { KeptInCode } from '../../settings/kept-in-code/KeptInCode'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, FIELD, GUIDE_LINK, LABEL, LINK } from '../looks'
import { isPublicCode } from '../public-code/asked'
import { AttackTestCard } from '../attack-tests/AttackTestCard'
import { PublicCodeCard } from '../public-code/PublicCodeCard'
import { PublicCodePage } from '../public-code/PublicCodePage'
import type { PublicCodeClient } from '../public-code/use-public-code'
import { repositoriesOf } from '../repositories'
import { useNoneWords } from '../repository-rights/my-rights'
import { RightsNote } from '../repository-rights/RightsNote'
import { securityPath } from '../security/asked'
import { isGone, useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { WeakCodeGuide } from '../WeakCodeGuide'
import { placeOf, searchesPath } from './address'
import { LookFor } from './LookFor'
import { NotRead, Refused } from './parts'
import { NOT_READY_KEYS, searchRefusal } from './problems'
import { NoSearchYet, SearchCard } from './SearchCard'
import { SearchHistory } from './SearchHistory'
import { bodyOf, SearchSettings } from './SearchSettings'
import { ContinueDialog, StartDialog } from './StartDialog'
import { firstOf, isAtWork, type OneKind, useLastRepository, useSearch, useSearchesOf, withSearch, type SearchesClient } from './use-searches'
import { isAlwaysAll, KIND_KEYS, plannedWords, STATUS_KEYS } from './words'

const REFRESH_MS = 60_000
const REFRESH_WORKS_MS = 5_000
const PAGE = 'mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5'

type Dialog = { kind: 'start' | 'settings'; search: OneKind['search'] } | { kind: 'continue'; search: CodeSearch }

function OpenSearches({ client, rest, hasPublicCode, hasAttackTests }: { client: SearchesClient & PublicCodeClient; rest: string; hasPublicCode: boolean; hasAttackTests: boolean }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const id = useId()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const mayConnect = memberAllows(org, 'git.installation.manage')
  const forThem = useNoneWords(orgId)
  const place = placeOf(rest, useShellSearch())
  const heading = usePageHeadingFocus()
  const repositories = useAnswer(orgId, (signal) => repositoriesOf(client, orgId, signal))
  const last = useLastRepository(client, orgId, place.searchId === null && place.repositoryId === null)
  const opened = useSearch(client, orgId, place.searchId)
  const only = repositories.value?.length === 1 ? repositories.value[0]!.id : null
  const openedOne = opened.isOther ? null : opened.value
  const repositoryId = place.searchId ? (openedOne?.repository.id ?? null) : (place.repositoryId ?? last.value?.repositoryId ?? only)
  const read = useSearchesOf(client, orgId, repositoryId)
  const of = repositoryId === null ? null : read.value
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [said, setSaid] = useState('')
  const [step, planning] = [useStep(), useStep()]

  const shown = place.searchId ? openedOne : of && firstOf(of.searches)
  const works = [shown, ...(of?.searches.map(({ latest }) => latest) ?? [])].some((one) => one !== null && isAtWork(one))
  const [ofAgain, openedAgain] = [read.again, opened.again]
  const refresh = useCallback(() => { ofAgain(); openedAgain() }, [ofAgain, openedAgain])
  usePeriodicRefresh(refresh, works ? REFRESH_WORKS_MS : REFRESH_MS)

  // a link that asks for a new search opens its dialog once, and going back does not open it again
  const { starting } = place
  useEffect(() => {
    if (!starting || !of || read.isOther) return
    navigateShell(searchesPath(slug, { repositoryId: of.repository.id }), { replace: true })
    const mayStartNow = of.mayStart && of.notReady === null && of.searches.some(({ search, latest, notReady }) => search === starting && notReady === null && !(latest && isAtWork(latest)))
    if (mayStartNow) setDialog({ kind: 'start', search: starting })
  }, [starting, of, read.isOther, slug])

  const [off, setOff] = useState<string | null>(null)
  const onOff = useCallback((error: unknown) => {
    const flag = error === null ? undefined : searchRefusal(error).off
    if (!flag) return
    setOff(flag)
    void flagsStore.load(orgId)
  }, [orgId])
  const errors = [repositories.error, last.error, opened.error, read.error, step.error, planning.error]
  const anyOff = errors.find((error) => error !== null && searchRefusal(error).off)
  useEffect(() => { if (anyOff) onOff(anyOff) }, [anyOff, onOff])
  if (off === 'cloud.weakness_search' || off === 'cloud.findings') return <FeatureDisabledPage flag={off} />

  const take = (search: CodeSearch) => {
    if (of) read.put(withSearch(of, search))
    if (place.searchId === search.id) opened.put(search)
    setSaid(t('web.searches.said', { search: t(KIND_KEYS[search.search].name), status: t(STATUS_KEYS[search.status]) }))
  }
  const begun = (search: CodeSearch) => {
    take(search)
    setDialog(null)
    // beside another one that is at work, the new one has a page of its own
    const isFirst = !of || firstOf(withSearch(of, search).searches)?.id === search.id
    if (!isFirst || (place.searchId !== null && place.searchId !== search.id)) leadOn(searchesPath(slug, isFirst ? { repositoryId: search.repository.id } : { searchId: search.id }))
  }
  const stop = (search: CodeSearch) => step.run(async () => {
    try {
      take(await client.call('codeSearches.stop', { params: { orgId, searchId: search.id } }))
    } catch (error) {
      if (searchRefusal(error).isOld) refresh()
      throw error
    }
  })
  const takeSettings = (kind: OneKind['search'], settings: OneKind['settings']) => {
    if (of) read.put({ ...of, searches: of.searches.map((one) => (one.search === kind ? { ...one, settings } : one)) })
    setSaid(t('web.searches.planned.said', { kind: t(KIND_KEYS[kind].name), planned: plannedWords(t, settings, kind) }))
  }
  const plan = ({ search, settings }: OneKind, isOn: boolean) => planning.run(async () => {
    try {
      takeSettings(search, await client.call('codeSearches.settings', { params: { orgId, repositoryId: of!.repository.id, search }, body: { ...bodyOf(settings), atNight: isOn, eachMonth: isOn && !isAlwaysAll(search), beforeVersion: false } }))
    } catch (error) {
      if (searchRefusal(error).isOld) refresh()
      throw error
    }
  })
  const choices = repositories.value ?? []
  const isListed = repositoryId === null || choices.some((one) => one.id === repositoryId)
  const kindOf = (search: OneKind['search']) => of?.searches.find((one) => one.search === search)
  /** What our own searches of this kind found and is open. */
  const findingsOf = (search: CodeSearchKind, repository: string) => securityPath(slug, { ...(search !== 'weaknesses' && { area: CODE_SEARCH_AREAS[search] }), repository, source: 'own_scan' })
  const settingsPage = (page: string) => `/o/${encodeURIComponent(slug)}/settings/${page}`
  const isBusy = step.busy || planning.busy
  const clear = () => { step.clear(); planning.clear() }
  const isNone = repositories.value?.length === 0 && repositoryId === null
  const isLoading = repositoryId === null ? place.searchId !== null ? opened.error === null : (last.reading || repositories.reading) && last.value === null : of === null && read.error === null
  const openError = place.searchId && opened.error !== null ? opened.error : null
  return (
    <div className={PAGE} data-searches-page="" data-ready={!isLoading && (repositoryId === null || !read.isOther) ? '' : undefined}>
      <ShellLink href={`/o/${encodeURIComponent(slug)}/agents`} className={PROJECT_BACK} data-back-to-cowork=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.searches.back')}</ShellLink>
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.searches.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('web.searches.intro')}</p>
        </div>
        {!isNone && (
          <div className="flex w-full min-w-0 flex-col gap-1 sm:w-72">
            <label htmlFor={`${id}-repository`} className={LABEL}>{t('web.searches.repository')}</label>
            <select id={`${id}-repository`} value={repositoryId ?? ''} disabled={repositories.value === null} onChange={({ target }) => { clear(); navigateShell(searchesPath(slug, { repositoryId: target.value, starting })) }} className={`${FIELD} h-9 w-full`} data-choose-repository="">
              {repositoryId === null && <option value="">{t('web.searches.choose')}</option>}
              {!isListed && of && <option value={of.repository.id}>{written(of.repository.fullName)}</option>}
              {choices.map((one) => <option key={one.id} value={one.id}>{written(one.name)}</option>)}
            </select>
          </div>
        )}
      </header>
      <p role="status" className="sr-only" data-said="">{said}</p>
      <KeptInCode page="security" kinds={['security-searches']} />
      {place.isWrong && <Notice>{t('web.searches.refused.gone')}</Notice>}
      <RightsNote orgId={orgId} onlyProblems onLooked={repositories.again} />
      {repositories.error !== null && <NotRead error={repositories.error} reading={repositories.reading} onRetry={repositories.again} />}
      {openError !== null && (isGone(openError)
        ? <div className={`${CARD} flex flex-col items-start gap-2 p-5`} data-search-gone=""><h2 className="text-label-lg font-semibold">{t('web.searches.gone.title')}</h2><p className="text-label text-secondary">{t('web.searches.gone.about')}</p><ShellLink href={searchesPath(slug)} className={LINK}>{t('web.searches.gone.all')}</ShellLink></div>
        : <NotRead error={openError} reading={opened.reading} onRetry={opened.again} />)}
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      {of?.notReady && (
        <Notice tone="info">
          <span data-not-ready={of.notReady}>{t(NOT_READY_KEYS[of.notReady])}</span>
          {of.mayManage && of.notReady === 'no_ai_connection' && <> <ShellLink href={settingsPage('ai')} className={LINK} data-ai-settings="">{t('web.searches.aiSettings')}</ShellLink></>}
        </Notice>
      )}
      {isLoading && !shown && <div className={`${CARD} p-5`}><LoadingRows label={t('web.searches.reading')} /></div>}
      {isNone && (
        <div className={`${CARD} flex flex-col items-start gap-3 px-5 py-8`} data-no-repository="">
          <h2 className="text-label-lg font-semibold">{t(forThem?.title ?? 'web.searches.noRepository.title')}</h2>
          <p className="max-w-3xl text-label text-secondary">{t(forThem?.about ?? (mayConnect ? 'web.searches.noRepository.about' : 'web.searches.noRepository.ask'))}</p>
          {!forThem && mayConnect && <ShellLink href={settingsPage('git')} className={GUIDE_LINK}>{t('web.searches.noRepository.connect')}</ShellLink>}
        </div>
      )}
      {!isLoading && !isNone && repositoryId === null && !place.searchId && last.error === null && <p className={`${CARD} px-5 py-6 text-label text-secondary`} data-choose-first="">{t('web.searches.chooseFirst')}</p>}
      {last.error !== null && <NotRead error={last.error} reading={last.reading} onRetry={last.again} />}
      {(of || shown || hasPublicCode || hasAttackTests) && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
          {shown ? (
            <SearchCard
              search={shown} busy={isBusy} isOther={read.isOther && !place.searchId} findingsHref={findingsOf(shown.search, shown.repository.id)} aiSettingsHref={of?.mayManage ? settingsPage('ai') : null}
              onStop={() => stop(shown)} onContinue={() => { clear(); setDialog({ kind: 'continue', search: shown }) }} refused={dialog === null && <Refused error={step.error} />}
            />
          ) : of && <NoSearchYet repository={of.repository.fullName} mayStart={of.mayStart} isOff={read.isOther || of.notReady !== null} onStart={() => setDialog({ kind: 'start', search: 'weaknesses' })} />}
          <div className="flex min-w-0 flex-col gap-4 empty:hidden">
            {of && (
              <LookFor of={of} busy={isBusy} isOther={read.isOther} shownId={shown?.id ?? null} findingsHrefOf={(search) => findingsOf(search, of.repository.id)} searchHrefOf={(searchId) => searchesPath(slug, { searchId })} onPlanned={plan} onSettings={({ search }) => { clear(); setDialog({ kind: 'settings', search }) }} onStart={({ search }) => { clear(); setDialog({ kind: 'start', search }) }}>
                {dialog === null && <Refused error={planning.error} />}
              </LookFor>
            )}
            {hasAttackTests && <AttackTestCard client={client} />}
            {hasPublicCode && <PublicCodeCard client={client} orgId={orgId} slug={slug} />}
          </div>
        </div>
      )}
      {!isNone && !openError && !(isLoading && repositoryId === null) && <SearchHistory key={repositoryId ?? 'all'} client={client} orgId={orgId} repositoryId={repositoryId} shownId={shown?.id ?? null} news={of?.searches.map(({ latest }) => `${latest?.id}.${latest?.status}`).join() ?? ''} hrefOf={(row) => searchesPath(slug, { searchId: row.id })} onOff={onOff} />}
      <WeakCodeGuide part="searches" />
      {dialog?.kind === 'start' && of && kindOf(dialog.search) && <StartDialog client={client} orgId={orgId} repository={of.repository} kind={kindOf(dialog.search)!} onClose={() => setDialog(null)} onStarted={begun} onOld={refresh} />}
      {dialog?.kind === 'settings' && of && kindOf(dialog.search) && <SearchSettings client={client} orgId={orgId} repository={of.repository} kind={kindOf(dialog.search)!} onClose={() => setDialog(null)} onSaved={(settings) => { takeSettings(dialog.search, settings); setDialog(null) }} onOld={refresh} />}
      {dialog?.kind === 'continue' && <ContinueDialog client={client} orgId={orgId} search={dialog.search} onClose={() => setDialog(null)} onStarted={begun} onOld={refresh} />}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function SearchesPage({ params, client = platform }: ShellPageProps & { client?: SearchesClient & PublicCodeClient }) {
  const { orgId } = useCurrentOrg()
  const rest = params['*'] ?? ''
  const isOn = useSetFlags(orgId)
  const hasPublicCode = isOn('cloud.public_code_check')
  const hasSearches = isOn('cloud.weakness_search') && isOn('cloud.findings')
  if (isPublicCode(rest) && !hasPublicCode) return <FeatureDisabledPage flag="cloud.public_code_check" />
  // SCN-7 stands alone where nobody searches whole repositories
  if (hasPublicCode && (isPublicCode(rest) || !hasSearches)) return <PublicCodePage key={orgId} client={client} isOwnPage={!hasSearches} />
  return <OpenSearches key={orgId} client={client} rest={rest} hasPublicCode={hasPublicCode} hasAttackTests={isOn('cloud.attack_tests') && isOn('cloud.findings')} />
}
