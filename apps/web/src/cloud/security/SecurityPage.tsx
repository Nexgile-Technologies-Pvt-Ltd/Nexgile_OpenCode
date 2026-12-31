/**
 * The page Security of Cowork, `/o/:orgSlug/agents/security` and `/o/:orgSlug/agents/security/:findingId` (SCN-1, docs/cloud/security-findings.md):
 * what is weak in the code of an organisation, from every source, once. On a wide screen the finding stands beside the list, else in its place.
 * What is searched and which finding is open stand in the address.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download, FileUp, Radar, ScanSearch, Search, Settings } from 'lucide-react'
import { CODE_FINDING_LIMITS as L, CODE_FINDING_SEVERITIES, CODE_FINDING_SOURCE_KINDS, CODE_FINDING_STATES, isEndedCoworkThread, type CodeFindingGroup, type CodeFindingNumbers, type CodeFindingRow, type CodeFindingState } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { hintRoom } from '../../languages/hint-room'
import { formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore, useFlagOffByDefault } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { useMedia } from '../../specs/hooks/use-media'
import { searchesPath } from '../searches/address'
import { askedOf, isFiltered, isId, SCANNERS, scannersPath, securityPath, type Asked, type GroupsBy } from './asked'
import { TakeFile, WriteFile } from './FileDialogs'
import { FindingDetail, type DetailStep } from './FindingDetail'
import { COLUMNS, FindingList } from './FindingList'
import { FindingSettings } from './FindingSettings'
import { Groups } from './Groups'
import { CARD, FIELD, FOCUS, LABEL, LINK, NotRead, Refused } from './parts'
import { securityProblem } from './problems'
import { canRepair, RepairDialog } from './RepairDialog'
import { RepairInGroups } from './RepairInGroups'
import { SayAccepted, SayAssignee, SayNoProblem, SaySeverity, type Said } from './SayDialogs'
import { ScannersPage } from './ScannersPage'
import { useStep } from '../use-step'
import { useFinding, useFindingList, useGroups, useNumbers, type SecurityClient } from './use-findings'
import { isAnyOpen, useRepairGroups } from './use-groups'
import { areaWord, foundByWord, kindWord, severityWord, stateWord, untilRepairedWords, weekWords } from './words'

const REFRESH_MS = 60_000
/** While an agent works on the finding that is shown. */
const REFRESH_WORKS_MS = 8_000
const WIDE = '(min-width: 72rem)'
const PAGE = 'mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-6'

function Numbers({ numbers, hrefOf }: { numbers: CodeFindingNumbers; hrefOf(asked: Partial<Asked>): string }) {
  const { t } = useTranslation()
  const { open, accepted } = numbers
  const inAll = open.critical + open.high + open.medium + open.low
  const serious = open.critical > 0 && open.high === 0 ? 'critical' : 'high'
  const cards: ReadonlyArray<{ name: string; title: string; number: number; says: string; href: string }> = [
    { name: 'high', title: t('web.security.numbers.high'), number: open.critical + open.high, says: weekWords(t, numbers), href: hrefOf(open.critical > 0 && open.high > 0 ? {} : { severity: serious }) },
    { name: 'open', title: t('web.security.numbers.open'), number: inAll, says: t('web.security.numbers.inRepositories', { count: numbers.repositories, number: formatNumber(numbers.repositories) }), href: hrefOf({}) },
    { name: 'repaired', title: t('web.security.numbers.repaired'), number: numbers.repaired30, says: untilRepairedWords(t, numbers.hoursUntilRepaired), href: hrefOf({ state: 'repaired' }) },
    { name: 'no-problem', title: t('web.security.state.not_a_problem'), number: numbers.notAProblem, says: accepted > 0 ? t('web.security.numbers.quietAndAccepted', { count: accepted, number: formatNumber(accepted) }) : t('web.security.numbers.quiet'), href: hrefOf({ state: 'not_a_problem' }) },
  ]
  return (
    <ul role="list" className="grid min-w-0 grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4" data-finding-numbers="">
      {cards.map(({ name, title, number, says, href }) => (
        <li key={name} className={`${CARD} relative flex flex-col gap-0.5 px-3 py-2.5 hover:bg-fill-hover sm:px-4 sm:py-3`} data-number={name}>
          <ShellLink href={href} className="text-label-sm text-secondary outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-accent">{title}</ShellLink>
          <span className="text-title font-semibold tabular-nums" data-count="">{formatNumber(number)}</span>
          <span className="text-label-sm text-secondary">{says}</span>
        </li>
      ))}
    </ul>
  )
}

const CHIP = `inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-label-sm font-medium ${FOCUS}`
function Chip({ isOn, onPress, children, name }: { isOn: boolean; onPress(): void; children: ReactNode; name: string }) {
  return <button type="button" aria-pressed={isOn} onClick={onPress} className={`${CHIP} ${isOn ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-background hover:bg-fill-hover'}`} data-chip={name}>{children}</button>
}

function Filters({ asked, numbers, onAsked }: { asked: Asked; numbers: CodeFindingNumbers | null; onAsked(next: Asked): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(asked.query, (query) => onAsked({ ...asked, query }))
  // the numbers are of all open ones: beside another filter they would be wrong
  const isPlain = !isFiltered({ ...asked, severity: null, area: null }) && asked.query === ''
  const count = (number: number) => isPlain && <span className="tabular-nums">{formatNumber(number)}</span>
  const areas = (numbers?.areas ?? []).filter(({ area, open }) => open > 0 || area === asked.area)
  const showsAreas = areas.length > 1 || areas.some(({ area }) => area !== 'security')
  const choice = (name: string, label: string, value: string | null, options: ReadonlyArray<readonly [string, string]>, onChange: (value: string | null) => void) => (
    <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className={LABEL}>{label}</label>
      <select id={`${id}-${name}`} value={value ?? ''} onChange={({ target }) => onChange(target.value || null)} className={`${FIELD} h-9 w-full`} data-filter={name}>
        {options.map(([one, says]) => <option key={one} value={one}>{says}</option>)}
      </select>
    </div>
  )
  const any = ['', t('web.security.filter.any')] as const
  return (
    <search className="flex min-w-0 flex-col gap-3" data-finding-filters="">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="relative flex w-full min-w-0 sm:w-72" style={hintRoom(t('web.security.filter.find'))}>
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
          <input type="search" value={words} maxLength={200} dir="auto" aria-label={t('web.security.filter.find')} placeholder={t('web.security.filter.find')} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8`} data-find="" />
        </span>
        {CODE_FINDING_SEVERITIES.filter((one) => asked.severity === one || (numbers?.open[one] ?? 0) > 0).map((one) => (
          <Chip key={one} name={one} isOn={asked.severity === one} onPress={() => onAsked({ ...asked, severity: asked.severity === one ? null : one })}>{severityWord(t, one)} {count(numbers?.open[one] ?? 0)}</Chip>
        ))}
        {showsAreas && areas.map(({ area, open }) => (
          <Chip key={area} name={area} isOn={asked.area === area} onPress={() => onAsked({ ...asked, area: asked.area === area ? null : area })}>{areaWord(t, area)} {count(open)}</Chip>
        ))}
      </div>
      <details className="group min-w-0" open={asked.state !== null || asked.repository !== null || asked.source !== null || asked.who !== null || asked.by !== null || undefined}>
        <summary className={`${LINK} inline-flex min-h-8 cursor-pointer items-center`} data-more-filters="">{t('web.security.filter.more')}</summary>
        <div className="mt-2 flex min-w-0 flex-wrap gap-3">
          {choice('state', t('web.security.filter.state'), asked.state, [['', t('web.security.filter.open')], ...CODE_FINDING_STATES.map((one) => [one, stateWord(t, one)] as const), ['all', t('web.security.filter.all')]], (state) => onAsked({ ...asked, state: state as CodeFindingState | null }))}
          {choice('repository', t('web.security.filter.repository'), asked.repository, [any, ...(numbers?.found ?? []).map((one) => [one.id, isPlain ? `${written(one.fullName)} (${formatNumber(one.open)})` : written(one.fullName)] as const)], (repository) => onAsked({ ...asked, repository }))}
          {choice('source', t('web.security.filter.foundBy'), asked.source, [any, ...CODE_FINDING_SOURCE_KINDS.map((kind) => [kind, foundByWord(t, { kind, name: '', ref: null })] as const)], (source) => onAsked({ ...asked, source: source as Asked['source'] }))}
          {choice('who', t('web.security.filter.who'), asked.who, [any, ['me', t('web.security.filter.me')], ['nobody', t('web.security.filter.nobody')]], (who) => onAsked({ ...asked, who: who as Asked['who'] }))}
          {choice('by', t('web.security.filter.by'), asked.by, [['', t('web.security.filter.notGrouped')], ['repository', t('web.security.filter.byRepository')], ['alike', t('web.security.filter.byAlike')]], (by) => onAsked({ ...asked, by: by as GroupsBy | null }))}
        </div>
      </details>
    </search>
  )
}

type Dialog = { kind: 'take' | 'write' | 'settings' } | { kind: 'repair'; rows: readonly CodeFindingRow[] } | { kind: 'severity' | 'assignee' } | { kind: 'not_a_problem' | 'accepted'; rows: readonly Pick<CodeFindingRow, 'id' | 'version'>[]; isOne: boolean }

function OpenSecurity({ client, openId, isWrongAddress }: { client: SecurityClient; openId: string | null; isWrongAddress: boolean }) {
  const { t } = useTranslation()
  const { orgId, slug, personal } = useCurrentOrg()
  const myId = useKnownSession().session?.user.id ?? null
  const search = useShellSearch()
  const asked = useMemo(() => askedOf(search), [search])
  const isWide = useMedia(WIDE)
  const isAlone = openId !== null && !isWide
  const hasSearches = useFlagOffByDefault('cloud.weakness_search', orgId) === 'on'
  const numbers = useNumbers(client, orgId)
  const read = useFindingList(client, orgId, asked.by || isAlone ? null : asked)
  const groups = useGroups(client, orgId, isAlone ? { ...asked, by: null } : asked)
  const repairs = useRepairGroups(client, orgId, !isAlone)
  const { list } = read
  const rows = asked.by ? undefined : list?.items
  const shownId = openId ?? (isWide ? rows?.[0]?.id ?? null : null)
  const detail = useFinding(client, orgId, shownId)
  const detailNow = useRef(detail)
  detailNow.current = detail
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState('')
  const step = useStep()
  const heading = usePageHeadingFocus()
  const detailHeading = useRef<HTMLHeadingElement>(null)

  // the finding that somebody opened gets the focus once it is there; the one that is only shown beside the list does not take it
  const wasOpen = useRef<string | null>(null)
  const isThere = detail.value?.id === openId
  useLayoutEffect(() => {
    if (openId === null) wasOpen.current = null
    else if (isThere && wasOpen.current !== openId) {
      wasOpen.current = openId
      detailHeading.current?.focus({ preventScroll: isWide })
    }
  }, [openId, isThere, isWide])

  const { put, again: listAgain } = read
  const [numbersAgain, detailAgain, groupsAgain] = [numbers.again, detail.again, groups.again]
  const [offerAgain, batchesAgain] = [repairs.offer.again, repairs.batches.again]
  const refresh = useCallback(() => { listAgain(); numbersAgain(); detailAgain(); groupsAgain(); offerAgain(); batchesAgain() }, [listAgain, numbersAgain, detailAgain, groupsAgain, offerAgain, batchesAgain])
  const works = detail.value?.repair
  const isAtWork = isAnyOpen(repairs.batches.value) || (works?.ended === null && works.thread && (!works.pullRequest || !isEndedCoworkThread(works.thread.state)))
  usePeriodicRefresh(refresh, isAtWork ? REFRESH_WORKS_MS : REFRESH_MS)
  // what is chosen belongs to what is searched
  useEffect(() => setChosen(new Set()), [search])
  const chosenRows = (rows ?? []).filter((row) => chosen.has(row.id))

  const anyError = [read.error, numbers.error, detail.error, groups.error, repairs.offer.error].find((error) => error !== null && securityProblem(error).isOff)
  useEffect(() => {
    if (anyError) void flagsStore.load(orgId)
  }, [anyError, orgId])
  if (anyError) return <FeatureDisabledPage flag="cloud.findings" />

  const [mayWrite, mayRepair] = [numbers.value?.mayWrite ?? false, numbers.value?.mayRepair ?? false]
  const scan = mayWrite && hasSearches && searchesPath(slug, { repositoryId: asked.repository, isStarting: true })
  const onAsked = (next: Asked) => navigateShell(securityPath(slug, next), { replace: true })
  const hrefOf = (id: string) => securityPath(slug, asked, id)
  const after = (answer: readonly CodeFindingRow[], words: string) => {
    put(answer)
    // the next press is about what the platform answered now, not about what is read again a moment later
    const { value: shown, put: putDetail } = detailNow.current
    const row = answer.find(({ id }) => id === shown?.id)
    if (shown && row && row.version >= shown.version) putDetail({ ...shown, ...row })
    numbersAgain()
    detailAgain()
    offerAgain()
    setSaid(words)
  }
  /** What the platform refused because it is old is read again, so that the next press is about what is there. */
  const freshOnOld = async <T,>(work: Promise<T>): Promise<T> => {
    try {
      return await work
    } catch (error) {
      if (securityProblem(error).isOld) refresh()
      throw error
    }
  }
  const say = async (about: readonly Pick<CodeFindingRow, 'id' | 'version'>[], what: Said) => {
    const { items } = await freshOnOld(client.call('security.findings.state', { params: { orgId }, body: { ...what, findings: about.map(({ id, version }) => ({ id, version })) } }))
    after(items, t('web.security.say.done', { count: items.length, number: formatNumber(items.length), state: stateWord(t, what.state) }))
  }
  /** One thread after the other: when one is refused, those before it work already. */
  const repair = async (repairs: readonly CodeFindingRow[][], note: string) => {
    let started = 0
    for (const part of repairs) {
      const { items } = await freshOnOld(client.call('security.repairs.start', { params: { orgId }, body: { findings: part.map(({ id, version }) => ({ id, version })), ...(note && { note }) } }))
      started += items.length
      after(items, t('web.security.repair.done', { count: started, number: formatNumber(started) }))
    }
  }
  const finding = detail.value
  const assign = async (userId: string | null) => {
    const next = await freshOnOld(client.call('security.findings.assign', { params: { orgId, findingId: finding!.id }, body: { userId, version: finding!.version } }))
    after([rowOf(next)], t(userId ? 'web.security.say.assignee.done' : 'web.security.say.assignee.doneNobody'))
  }
  /** The finding that somebody does something with stays, also when it is no longer the first of the list. */
  const stay = () => {
    if (openId !== null || !finding) return
    wasOpen.current = finding.id
    navigateShell(hrefOf(finding.id), { replace: true })
  }
  const onStep = (what: DetailStep) => {
    if (!finding) return
    stay()
    step.clear()
    if (what === 'assignee' || what === 'severity') setDialog({ kind: what })
    else if (what === 'repair') setDialog({ kind: 'repair', rows: [finding] })
    else if (what === 'not_a_problem' || what === 'accepted') setDialog({ kind: what, rows: [finding], isOne: true })
    else step.run(() => say([finding], { state: what }))
  }
  const sayChosen = (state: 'confirmed' | 'new') => step.run(async () => { await say(chosenRows, { state }); setChosen(new Set()) })
  const isEmpty = !asked.by && list !== null && list.total === 0 && !read.isOther
  const isNever = isEmpty && !isFiltered(asked) && numbers.value !== null && !numbers.value.isAsked
  const { notShown } = numbers.value ?? { notShown: null }
  const chosenName = chosenRows.map(({ id }) => id).sort().join('.').slice(0, 200)

  const side = (
    <>
      {detail.error !== null && (securityProblem(detail.error).key === 'web.security.problem.gone'
        ? <div className={`${CARD} flex flex-col items-start gap-2 p-5`} data-finding-gone=""><h2 ref={detailHeading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('web.security.gone.title')}</h2><p className="text-label text-secondary">{t('web.security.gone.about')}</p></div>
        : <NotRead error={detail.error} reading={detail.reading} onRetry={detail.again} />)}
      {!finding && detail.error === null && shownId !== null && <div className={`${CARD} p-5`}><LoadingRows label={t('web.security.detail.reading')} /></div>}
      {finding && (
        <FindingDetail
          key={finding.id} finding={finding} isOther={detail.isOther} mayWrite={mayWrite && !detail.isOther} mayRepair={mayRepair} isPersonal={personal} myId={myId} busy={step.busy} heading={detailHeading} onStep={onStep}
          hrefOf={hrefOf} likeHref={securityPath(slug, { group: finding.groupKey, state: 'all' })} onTake={() => { stay(); step.run(() => assign(myId)) }}
        />
      )}
      {dialog === null && <Refused error={step.error} />}
    </>
  )
  return (
    <div className={PAGE} data-security-page="" data-ready={(list && !read.isOther) || (asked.by && groups.value && !groups.isOther) || isAlone ? '' : undefined}>
      {isAlone ? <ShellLink href={securityPath(slug, asked)} className={PROJECT_BACK} data-back-to-list=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.security.back')}</ShellLink> : (
        <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-8 gap-y-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.security.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('web.security.intro')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {scan && <ShellLink href={scan} className={`${PRIMARY_BUTTON_CLASS} min-h-10 gap-2`} data-scan-now=""><ScanSearch aria-hidden="true" className="size-4" />{t('web.security.scan')}</ShellLink>}
            {mayWrite && <SecondaryButton onClick={() => setDialog({ kind: 'take' })} className="min-h-10 gap-2" data-take-in=""><FileUp aria-hidden="true" className="size-4" />{t('web.security.take.button')}</SecondaryButton>}
            {list !== null && list.total > 0 && !asked.by && <SecondaryButton onClick={() => setDialog({ kind: 'write' })} className="min-h-10 gap-2" data-write-out=""><Download aria-hidden="true" className="size-4" />{t('web.security.write.button')}</SecondaryButton>}
            <ShellLink href={scannersPath(slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-10 gap-2`} data-open-scanners=""><Radar aria-hidden="true" className="size-4" />{t('web.security.scanners.title')}</ShellLink>
            {numbers.value?.mayManage && <SecondaryButton onClick={() => setDialog({ kind: 'settings' })} className="min-h-10 gap-2" data-finding-settings=""><Settings aria-hidden="true" className="size-4" />{t('web.security.settings.button')}</SecondaryButton>}
          </div>
        </header>
      )}
      <p role="status" className="sr-only" data-said="">{said}</p>
      {isWrongAddress && <Notice>{t('web.security.gone.about')}</Notice>}
      {notShown && !isAlone && (
        <Notice tone="info">
          {t(notShown === 'not_linked' ? 'web.security.notShown.notLinked' : 'web.security.notShown.hostUnavailable')}
          {notShown === 'not_linked' && <> <ShellLink href="/account/git-accounts" className={LINK} data-link-account="">{t('web.security.notShown.link')}</ShellLink></>}
        </Notice>
      )}
      {isAlone ? side : (
        <>
          {numbers.error !== null && <NotRead error={numbers.error} reading={numbers.reading} onRetry={numbers.again} />}
          {numbers.value && !isNever && <Numbers numbers={numbers.value} hrefOf={(next) => securityPath(slug, next)} />}
          {isNever ? (
            <div className={`${CARD} flex flex-col items-start gap-3 px-5 py-8`} data-findings-never="">
              <h2 className="text-label-lg font-semibold">{t('web.security.never.title')}</h2>
              <p className="max-w-3xl text-label text-secondary">{t(scan ? 'web.security.never.aboutScan' : mayWrite ? 'web.security.never.about' : 'web.security.never.aboutViewer')}</p>
              <div className="flex flex-wrap gap-2 empty:hidden">
                {scan && <ShellLink href={scan} className={`${PRIMARY_BUTTON_CLASS} min-h-10`} data-scan-first="">{t('web.security.never.scan')}</ShellLink>}
                {mayWrite && <SecondaryButton onClick={() => setDialog({ kind: 'take' })} className="min-h-10">{t('web.security.take.button')}</SecondaryButton>}
                {numbers.value?.mayManage && <ShellLink href={scannersPath(slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-10`} data-first-scanner="">{t('web.security.scanners.add.button')}</ShellLink>}
              </div>
            </div>
          ) : (
            <div className={isWide && shownId !== null ? 'grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,28rem)] items-start gap-3' : 'flex min-w-0 flex-col gap-3'}>
              <div className="flex min-w-0 flex-col gap-3">
              <section aria-label={t('web.security.list.title')} className={`${CARD} flex flex-col`}>
                <div className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
                  <Filters asked={asked} numbers={numbers.value} onAsked={onAsked} />
                  {asked.group && <p className="flex flex-wrap items-center gap-2 text-label-sm" data-only-group="">{rows?.[0] ? t('web.security.filter.onlyAlike', { name: rows[0].dependency ? written(rows[0].dependency.name) : rows[0].kind === 'other' ? written(rows[0].title) : kindWord(t, rows[0].kind) }) : t('web.security.filter.onlyAlikeNone')}<ShellLink href={securityPath(slug, { ...asked, group: null })} className={LINK}>{t('web.security.filter.showOthers')}</ShellLink></p>}
                  {asked.by === null && list && (
                    <p role="status" className="text-label-sm text-secondary" data-found={list.total}>
                      {t('web.security.list.found', { count: list.total, number: formatNumber(list.total) })}
                      {read.hasNews && <> · <button type="button" className={LINK} onClick={() => read.again(true)} data-show-news="">{t('web.security.list.news')}</button></>}
                    </p>
                  )}
                </div>
                {chosenRows.length > 0 && (
                  <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border bg-sunken px-3 py-2 sm:px-4" role="group" aria-label={t('web.security.chosen.label')} data-chosen={chosenRows.length}>
                    <span className="me-2 text-label-sm font-medium" role="status">{t(chosenRows.length >= L.atOnce ? 'web.security.chosen.most' : 'web.security.chosen.count', { count: chosenRows.length, number: formatNumber(chosenRows.length) })}</span>
                    {mayRepair && chosenRows.some(canRepair) && <PrimaryButton disabled={step.busy} onClick={() => { step.clear(); setDialog({ kind: 'repair', rows: chosenRows }) }} data-chosen-step="repair">{t('web.security.repair.button')}</PrimaryButton>}
                    <SecondaryButton disabled={step.busy} onClick={() => sayChosen('confirmed')} data-chosen-step="confirmed">{t('web.security.step.confirm')}</SecondaryButton>
                    <SecondaryButton disabled={step.busy} onClick={() => { step.clear(); setDialog({ kind: 'not_a_problem', rows: chosenRows, isOne: false }) }} data-chosen-step="not_a_problem">{t('web.security.step.notAProblem')}</SecondaryButton>
                    {numbers.value?.mayAccept && <SecondaryButton disabled={step.busy} onClick={() => { step.clear(); setDialog({ kind: 'accepted', rows: chosenRows, isOne: false }) }} data-chosen-step="accepted">{t('web.security.step.accept')}</SecondaryButton>}
                    <SecondaryButton disabled={step.busy} onClick={() => sayChosen('new')} data-chosen-step="new">{t('web.security.step.openAgain')}</SecondaryButton>
                    <button type="button" className={LINK} onClick={() => setChosen(new Set())} data-chosen-step="none">{t('web.security.chosen.none')}</button>
                  </div>
                )}
                {asked.by ? (
                  <>
                    {groups.error !== null && <div className="px-3 pb-3 sm:px-4"><NotRead error={groups.error} reading={groups.reading} onRetry={groups.again} /></div>}
                    {!groups.value && groups.error === null && <div className="px-4 pb-4"><LoadingRows label={t('web.security.list.reading')} /></div>}
                    {groups.value?.items.length === 0 && <Nothing isFiltered={isFiltered(asked)} orgSlug={slug} />}
                    {groups.value && groups.value.items.length > 0 && <div className="border-t border-border"><Groups groups={groups.value.items} isOther={groups.isOther} hrefOf={(group) => securityPath(slug, { ...asked, by: null, ...asGroup(group) })} /></div>}
                  </>
                ) : (
                  <>
                    {read.error !== null && <div className="px-3 pb-3 sm:px-4"><NotRead error={read.error} reading={read.reading} onRetry={() => read.again(true)} /></div>}
                    {!list && read.error === null && <div className="px-4 pb-4"><LoadingRows label={t('web.security.list.reading')} /></div>}
                    {isEmpty && <Nothing isFiltered={isFiltered(asked)} orgSlug={slug} />}
                    {list && list.items.length > 0 && (
                      <div aria-busy={read.isOther || undefined} className={read.isOther ? 'opacity-60' : ''}>
                        <div aria-hidden="true" className={`hidden border-y border-border bg-sunken px-4 py-1.5 text-label-sm font-medium text-secondary ${COLUMNS} ${mayWrite ? 'ps-12' : ''}`}><span>{t('web.security.list.finding')}</span><span>{t('web.security.list.foundBy')}</span><span>{t('web.security.list.state')}</span></div>
                        <FindingList
                          rows={list.items} total={list.total} isMore={list.next !== null && !read.isOther} moreFailed={read.moreFailed} onMore={read.more} hrefOf={hrefOf} openId={shownId}
                          chosen={mayWrite ? chosen : null} onChosen={setChosen} onRepair={mayRepair ? (id) => { const one = list.items.find((row) => row.id === id); if (one) { step.clear(); setDialog({ kind: 'repair', rows: [one] }) } } : null} most={L.atOnce} className={isWide ? 'max-h-[max(26rem,calc(100dvh-13rem))] overflow-y-auto overscroll-contain rounded-b-xl' : ''}
                        />
                      </div>
                    )}
                  </>
                )}
              </section>
              <RepairInGroups client={client} orgId={orgId} read={repairs} onSaid={setSaid} onChanged={refresh} />
              </div>
              {isWide && shownId !== null && <aside aria-label={t('web.security.detail.label')} className="sticky top-3 flex max-h-[calc(100dvh-5rem)] min-w-0 flex-col gap-3 overflow-y-auto rounded-xl">{side}</aside>}
            </div>
          )}
        </>
      )}
      {dialog?.kind === 'take' && <TakeFile client={client} orgId={orgId} repositoryId={asked.repository} onClose={() => setDialog(null)} onTaken={() => { read.again(true); numbersAgain(); detailAgain(); groupsAgain() }} />}
      {dialog?.kind === 'write' && list && <WriteFile client={client} orgId={orgId} asked={asked} total={list.total} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'settings' && <FindingSettings client={client} orgId={orgId} isPersonal={personal} onClose={() => setDialog(null)} onSaved={() => { numbersAgain(); setSaid(t('web.security.settings.saved')) }} />}
      {dialog?.kind === 'repair' && <RepairDialog rows={dialog.rows} about={dialog.rows.length === 1 ? dialog.rows[0]!.id : chosenName} onClose={() => setDialog(null)} onStart={async (repairs, note) => { await repair(repairs, note); setChosen(new Set()); setDialog(null) }} />}
      {dialog?.kind === 'not_a_problem' && <SayNoProblem count={dialog.rows.length} about={dialog.isOne ? dialog.rows[0]!.id : chosenName} onClose={() => setDialog(null)} onSay={async (what) => { await say(dialog.rows, what); setChosen(new Set()); setDialog(null) }} />}
      {dialog?.kind === 'accepted' && <SayAccepted count={dialog.rows.length} about={dialog.isOne ? dialog.rows[0]!.id : chosenName} onClose={() => setDialog(null)} onSay={async (what) => { await say(dialog.rows, what); setChosen(new Set()); setDialog(null) }} />}
      {dialog?.kind === 'severity' && finding && (
        <SaySeverity
          finding={finding} onClose={() => setDialog(null)}
          onSay={async (severity, reason) => {
            const next = await freshOnOld(client.call('security.findings.severity', { params: { orgId, findingId: finding.id }, body: { severity, version: finding.version, ...(reason && { reason }) } }))
            after([rowOf(next)], t('web.security.say.severity.done', { severity: severityWord(t, severity) }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'assignee' && finding && <SayAssignee client={client} orgId={orgId} finding={finding} onClose={() => setDialog(null)} onSay={async (userId) => { await assign(userId); setDialog(null) }} />}
    </div>
  )
}

/** The part of a finding that the list shows. */
const rowOf = ({ id, repository, area, kind, cwe, severity, confidence, title, path, startLine, dependency, state, acceptedUntil, pullRequest, assignee, foundBy, openedAt, lastSeenAt, version }: CodeFindingRow): CodeFindingRow =>
  ({ id, repository, area, kind, cwe, severity, confidence, title, path, startLine, dependency, state, acceptedUntil, pullRequest, assignee, foundBy, openedAt, lastSeenAt, version })

const asGroup = (group: CodeFindingGroup): Partial<Asked> => (group.repository ? { repository: group.repository.id } : { group: group.key })
function Nothing({ isFiltered: isSome, orgSlug }: { isFiltered: boolean; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <p className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-6 text-label text-secondary" data-nothing-found="">
      {t(isSome ? 'web.security.list.nothing' : 'web.security.list.noneOpen')}
      <ShellLink href={securityPath(orgSlug, isSome ? {} : { state: 'all' })} className={LINK}>{t(isSome ? 'web.security.filter.clear' : 'web.security.list.showAll')}</ShellLink>
    </p>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function SecurityPage({ params, client = platform }: ShellPageProps & { client?: SecurityClient }) {
  const rest = params['*'] ?? ''
  const openId = isId(rest) ? rest.toLowerCase() : null
  const { orgId, slug } = useCurrentOrg()
  if (rest.replace(/\/+$/, '') === SCANNERS) return <ScannersPage key={orgId} client={client} orgId={orgId} slug={slug} />
  return <OpenSecurity key={orgId} client={client} openId={openId} isWrongAddress={rest !== '' && openId === null} />
}
