/**
 * SOU-5: **Why the rules are as they are**, `/o/:orgSlug/specs/:projectKey/requirements/reasons`: the tickets, change requests and merged work of
 * a project, compared with all of its rules at once. Each rule has the reason that fits best, with a number; the tickets that fit no rule are a
 * list of their own, for they often ask for a feature that nobody wrote down.
 *
 * Whoever may edit the documents says **Keep as the reason** or **Does not fit**, for one or for many: that counts more than any number, and
 * nobody asks it again. What is shown stands in the address: `?show=` one of the four numbers, `?q=` words, `?sheet=rule-reason:<id>` a rule.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, RefreshCw } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import type { PlatformClient, RuleReasonRow, RuleReasons, RuleReasonsDecided, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { AtFoot, ChosenBar, CLEAR_OF_FOOT, LetGoButton, RefusedAtFoot, SaidAtFoot } from '../components/AtFoot'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { keepSheet, openSheet, useSheet, type SheetRef } from '../components/sheet-address'
import { SPECS_FIELD, SPECS_PANEL } from '../components/specs-styles'
import type { LongList } from '../components/use-long-list'
import { fileNameOf } from '../demands/model'
import { readChoices, useInAddress, writeChoices } from '../hooks/useInAddress'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { CompareDialog } from './CompareDialog'
import { CompareState } from './CompareState'
import { bestPairs, comparedThings, countOf, inHundreds, isAtWork, NUMBERS, REASON_SHEET, ruleReasonProblem, saidOf, SHOW_KEYS, SHOWS, type Decision, type PairOf, type ReasonProblem, type Show } from './model'
import { ReasonCard, ReasonSheet, type DetailPlace } from './ReasonDetail'
import { ReasonsTable } from './ReasonsTable'
import { useHasRoom, useRuleReasons, useRuleRows, useWishRows, type ReasonParams } from './use-rule-reasons'
import { WishesTable } from './WishesTable'
import './rule-reasons.css'

/** With so much room the reasons of a rule stand beside the table (`60rem` in the style); with less they lie over it. */
const BESIDE_PX = 960
const SEARCH_MS = 300
/** `start` comes from the report of a run, which offers the comparison: the page asks at once what it may cost. */
const NO_CHOICE: { show: Show; q: string; start: '' | '1' } = { show: '', q: '', start: '' }
const readAddress = (search: string) => readChoices(search, NO_CHOICE, { show: SHOWS, start: ['', '1'] })

type ReasonsClient = SpecsClient & Pick<PlatformClient, 'download'>
interface ViewProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: ReasonsClient
}

function ReasonsView({ org, project, client }: ViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const store = useRuleReasons(client, params)
  const { state, round } = store
  const reasons = state.status === 'ready' ? state.data : null
  const [{ show, q, start }, setAddress] = useInAddress(readAddress, (value, search) => keepSheet(writeChoices(search, NO_CHOICE, value)))
  const sheet = useSheet()
  const page = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const isBeside = useHasRoom(page, BESIDE_PX)

  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  /** The rows that were read, so that what is ticked on one page of the list, or with other words, is still known. */
  const known = useRef(new Map<string, RuleReasonRow>())
  const [isAsking, setIsAsking] = useState(false)
  const [said, setSaid] = useState<{ words: string; back?: readonly PairOf[] } | null>(null)
  const [refused, setRefused] = useState<ReasonProblem | null>(null)
  const [busy, setBusy] = useState<'decide' | 'stop' | 'report' | null>(null)
  const running = useRef(false)
  useEffect(() => {
    if (start !== '1' || !reasons) return
    setAddress((now) => ({ ...now, start: '' }))
    if (reasons.allowed.includes('compare') && !isAtWork(reasons.check)) setIsAsking(true)
  }, [start, reasons, setAddress])

  /** One request at a time of the buttons of the page itself. */
  const run = async (what: NonNullable<typeof busy>, action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(what)
    setSaid(null)
    setRefused(null)
    try {
      await action()
    } catch (error) {
      const problem = ruleReasonProblem(error)
      setRefused(problem)
      if (problem.stale) store.refresh()
    } finally {
      running.current = false
      setBusy(null)
    }
  }
  const decide = (decision: Decision, pairs: readonly PairOf[]) => run('decide', async () => {
    const answers: RuleReasonsDecided[] = []
    try {
      for (const some of inHundreds(pairs)) answers.push(await client.call('specs.ruleReasons.decide', { params, body: { decision, pairs: some } }))
    } finally {
      // what was said before one of them was refused counts all the same
      if (answers.length > 0) store.refresh()
    }
    setChosen(new Set())
    const now = new Map(answers.flatMap((a) => a.rules.flatMap((r) => r.pairs.map((p) => [`${r.ruleId} ${p.wish.id}`, p.decision] as const))))
    const back = pairs.filter((p) => p.seen === null).map((p) => ({ ...p, seen: now.get(`${p.ruleId} ${p.wishId}`) ?? null }))
    setSaid({ words: saidOf(decision, answers, t, locale), ...(decision !== 'take_back' && back.length > 0 ? { back } : {}) })
  })
  const stop = () => run('stop', async () => store.set(await client.call('specs.ruleReasons.stop', { params })))
  const report = () => run('report', async () => {
    const answer = await client.download('specs.ruleReasons.report', { params })
    saveBlobAs(await answer.blob(), fileNameOf(answer.headers.get('content-disposition'), `${project.key}-reasons.xlsx`))
  })

  const may = (action: RuleReasons['allowed'][number]) => reasons?.allowed.includes(action) ?? false
  const hasReasons = reasons !== null && reasons.check !== null && reasons.rules.all > 0
  const openId = sheet?.kind === REASON_SHEET ? sheet.id : null
  const place: DetailPlace = { orgSlug: org.slug, projectKey: project.key, client, params, round, canDecide: may('decide'), busy: busy !== null, onDecide: (decision, pairs) => void decide(decision, pairs) }
  const picked = bestPairs([...chosen].flatMap((id) => known.current.get(id) ?? []))
  const setShow = (next: Show) => {
    setAddress((now) => ({ ...now, show: now.show === next ? '' : next }))
    setChosen(new Set())
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="ruleReasons" title={t('specs.ruleReasons.title')}>
      <section ref={page} aria-labelledby="reasons-heading" className={`reasons-page ${CLEAR_OF_FOOT}`} data-reasons-page={reasons ? (reasons.check?.state ?? 'never') : state.status}>
        {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.ruleReasons.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={ruleReasonProblem(state.error)} onRetry={store.reload} />}
        {reasons && (
          <>
            {!reasons.enabled && <div data-reasons-off=""><Notice tone="info">{t('specs.ruleReasons.off')}</Notice></div>}
            {hasReasons && <Head reasons={reasons} canCompare={may('compare')} busy={busy} onCompare={() => setIsAsking(true)} onReport={() => void report()} />}
            <CompareState reasons={reasons} projectId={project.id} orgSlug={org.slug} projectKey={project.key} busy={busy !== null} onStart={() => setIsAsking(true)} onStop={() => void stop()} />
            {!hasReasons && <h2 id="reasons-heading" className="sr-only">{t('specs.ruleReasons.title')}</h2>}
            {hasReasons && (
              <>
                <Numbers reasons={reasons} show={show} onShow={setShow} />
                <List
                  key={show === 'wishes' ? 'wishes' : 'rules'}
                  show={show}
                  search={q}
                  onSearch={(words) => setAddress((now) => ({ ...now, q: words }))}
                  onAll={() => {
                    setAddress(NO_CHOICE)
                    focusSoon(() => heading.current)
                  }}
                  heading={heading}
                  reasons={reasons}
                  place={place}
                  sheet={sheet}
                  isBeside={isBeside}
                  openId={openId}
                  chosen={chosen}
                  onChosen={setChosen}
                  known={known.current}
                />
              </>
            )}
          </>
        )}
        <AtFoot>
          {picked.length > 0 && may('decide') && (
            <ChosenBar label={t('specs.ruleReasons.chosen.label')} title={<p className="font-medium" data-reasons-chosen={picked.length}>{t('specs.rows.chosen', { count: picked.length })}</p>} className="flex flex-wrap items-center gap-2">
              <PrimaryButton disabled={busy !== null} onClick={() => void decide('keep', picked)} data-reasons-bulk="keep">{t('specs.ruleReasons.chosen.keep')}</PrimaryButton>
              <SecondaryButton disabled={busy !== null} onClick={() => void decide('refuse', picked)} data-reasons-bulk="refuse">{t('specs.ruleReasons.chosen.refuse')}</SecondaryButton>
              <LetGoButton onClear={() => setChosen(new Set())} backTo="[data-reasons-tick-all]" />
            </ChosenBar>
          )}
          <SaidAtFoot
            takesFocus
            onDismiss={() => setSaid(null)}
            actions={said?.back && may('decide') && <SecondaryButton className="h-8 px-3" disabled={busy !== null} onClick={() => void decide('take_back', said.back!)} data-reasons-undo="">{t('specs.ruleReasons.takeBack')}</SecondaryButton>}
            data-reasons-said=""
          >
            {said?.words}
          </SaidAtFoot>
          {refused && <RefusedAtFoot onDismiss={() => setRefused(null)}><SpecsProblemNotice problem={refused} /></RefusedAtFoot>}
        </AtFoot>
      </section>
      {isAsking && reasons && (
        <CompareDialog client={client} params={params} reasons={reasons} onClose={() => setIsAsking(false)} onStale={store.refresh} onStarted={(next) => {
          setIsAsking(false)
          store.set(next)
        }} />
      )}
    </ProjectFrame>
  )
}

/** What was compared, in one sentence, and the two buttons of the page. */
function Head({ reasons, canCompare, busy, onCompare, onReport }: { reasons: RuleReasons; canCompare: boolean; busy: string | null; onCompare(): void; onReport(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const things = comparedThings(reasons.wishes, t, locale)
  const count = reasons.rules.all - reasons.rules.waiting
  return (
    <div className="reasons-head">
      <p data-reasons-compared={count}>{things === '' ? (reasons.check?.state === 'reading' ? null : t('specs.ruleReasons.comparedNothing')) : count === 0 && isAtWork(reasons.check) ? null : t(reasons.wishes.tickets + reasons.wishes.requests + reasons.wishes.changes === 1 ? 'specs.ruleReasons.comparedOne' : 'specs.ruleReasons.compared', { things, count, number: formatNumber(count, { locale }) })}</p>
      <div>
        {canCompare && !isAtWork(reasons.check) && <SecondaryButton className="gap-2" disabled={busy !== null} onClick={onCompare} data-reasons-compare=""><RefreshCw aria-hidden="true" className="size-4 shrink-0" />{t('specs.ruleReasons.compare.again')}</SecondaryButton>}
        <SecondaryButton className="gap-2" disabled={busy !== null} onClick={onReport} data-reasons-report=""><Download aria-hidden="true" className="size-4 shrink-0" />{t(busy === 'report' ? 'specs.ruleReasons.reportBusy' : 'specs.ruleReasons.report')}</SecondaryButton>
      </div>
    </div>
  )
}

/** The four numbers. A press shows only what one of them counts, and the next press shows everything again. */
function Numbers({ reasons, show, onShow }: { reasons: RuleReasons; show: Show; onShow(show: Show): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <div role="group" aria-label={t('specs.ruleReasons.numbers')} className="reasons-numbers">
      {NUMBERS.map((n) => {
        const count = countOf(n.show, reasons)
        return (
          <button key={n.show} type="button" className={`${SPECS_PANEL} reasons-number`} aria-pressed={show === n.show} onClick={() => onShow(n.show)} data-reasons-number={n.show} data-count={count}>
            <b>{formatNumber(count, { locale })}</b>
            <span className="reasons-chip" data-tone={n.tone}>{t(n.key, { count })}</span>
          </button>
        )
      })}
    </div>
  )
}

interface ListProps {
  show: Show
  search: string
  onSearch(words: string): void
  onAll(): void
  heading: React.RefObject<HTMLHeadingElement>
  reasons: RuleReasons
  place: DetailPlace
  sheet: SheetRef | null
  isBeside: boolean
  openId: string | null
  chosen: ReadonlySet<string>
  onChosen(chosen: ReadonlySet<string>): void
  known: Map<string, RuleReasonRow>
}
function List(props: ListProps) {
  const { params, client, round } = props.place
  return props.show === 'wishes' ? <WishesList {...props} client={client} params={params} round={round} /> : <RulesList {...props} show={props.show} client={client} params={params} round={round} />
}
type OwnList = ListProps & { client: SpecsClient; params: ReasonParams; round: number }

/** The heading of a list, its field for words, and its next page: the same for rules and for tickets. */
function Around<T, P extends { items: readonly T[]; nextCursor: string | null }>({ list, title, isPart, search, onSearch, onAll, heading, searchLabel, none, children }: Pick<ListProps, 'search' | 'onSearch' | 'onAll' | 'heading'> & { list: LongList<T, P>; title: string; isPart: boolean; searchLabel: string; none: string; children(items: readonly T[]): React.ReactNode }) {
  const { t } = useTranslation()
  const { list: state, reads } = list
  const [typed, setTyped] = useState(search)
  // Back and Forward, or a link with other words
  useEffect(() => setTyped(search), [search])
  useEffect(() => {
    if (typed.trim() === search) return
    const timer = setTimeout(() => onSearch(typed.trim()), SEARCH_MS)
    return () => clearTimeout(timer)
    // only what somebody types is waited for
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed])
  return (
    <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`} data-reasons-list={state.status}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 ref={heading} id="reasons-heading" tabIndex={-1} className="text-label-lg font-semibold outline-none">{title}</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {isPart && <SecondaryButton onClick={onAll} data-reasons-all="">{t('specs.ruleReasons.show.all')}</SecondaryButton>}
          <input type="search" className={`${SPECS_FIELD} !w-60 max-w-full`} aria-label={searchLabel} placeholder={searchLabel} value={typed} maxLength={200} onChange={(event) => setTyped(event.target.value)} data-reasons-search="" />
        </div>
      </div>
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.ruleReasons.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={ruleReasonProblem(state.error)} onRetry={() => void reads.load()} />}
      {state.status === 'ready' && (
        <>
          {state.page.items.length === 0 ? <p className="py-2 text-label-sm text-muted-foreground" data-reasons-empty="">{search === '' ? none : t('specs.ruleReasons.noneFound')}</p> : children(state.page.items)}
          {state.moreError !== null && state.moreError !== undefined && <SpecsProblemNotice problem={ruleReasonProblem(state.moreError)} onRetry={() => void reads.loadMore()} />}
          {state.page.nextCursor !== null && <SecondaryButton className="self-start" disabled={state.loadingMore} onClick={() => void reads.loadMore()} data-reasons-more="">{t(state.loadingMore ? 'specs.ruleReasons.loading' : 'specs.ruleReasons.more')}</SecondaryButton>}
        </>
      )}
    </div>
  )
}

function RulesList({ show, client, params, round, place, sheet, isBeside, openId, chosen, onChosen, known, reasons, ...around }: OwnList & { show: Exclude<Show, 'wishes'> }) {
  const { t } = useTranslation()
  const list = useRuleRows(client, params, show, around.search, round)
  const rows = list.list.status === 'ready' ? list.list.page.items : null
  useEffect(() => {
    for (const row of rows ?? []) known.set(row.ruleId, row)
  }, [rows, known])
  // beside the table there is always one: the first with a reason, until somebody chooses
  const shownId = openId ?? (isBeside ? ((rows?.find((r) => r.best) ?? rows?.[0])?.ruleId ?? null) : null)
  const at = rows?.findIndex((r) => r.ruleId === openId) ?? -1
  const beside = (by: number): SheetRef | null => (at === -1 || !rows?.[at + by] ? null : { kind: REASON_SHEET, id: rows[at + by]!.ruleId })
  const title = show === '' ? t('specs.ruleReasons.heading', { count: reasons.rules.all, number: formatNumber(reasons.rules.all) }) : t(SHOW_KEYS[show])
  return (
    <div className="reasons-columns" data-beside={isBeside && shownId !== null ? '' : undefined}>
      <Around {...around} list={list} title={title} isPart={show !== ''} searchLabel={t('specs.ruleReasons.search.rules')} none={t('specs.ruleReasons.noneHere')}>
        {(items) => <ReasonsTable rows={items} caption={title} orgSlug={place.orgSlug} projectKey={place.projectKey} openId={shownId} onOpen={(id) => openSheet({ kind: REASON_SHEET, id })} {...(place.canDecide ? { chosen, onChosen } : {})} />}
      </Around>
      {isBeside && shownId !== null && <ReasonCard place={place} ruleId={shownId} />}
      {!isBeside && sheet?.kind === REASON_SHEET && <ReasonSheet place={place} sheet={sheet} before={beside(-1)} after={beside(1)} />}
    </div>
  )
}

function WishesList({ client, params, round, place, ...around }: OwnList) {
  const { t } = useTranslation()
  const list = useWishRows(client, params, around.search, round)
  const title = t(SHOW_KEYS.wishes)
  return (
    <Around {...around} list={list} title={title} isPart searchLabel={t('specs.ruleReasons.search.wishes')} none={t('specs.ruleReasons.noWishes')}>
      {(items) => (
        <>
          <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.ruleReasons.wishesHelp')}</p>
          <WishesTable rows={items} caption={title} orgSlug={place.orgSlug} projectKey={place.projectKey} />
        </>
      )}
    </Around>
  )
}

export default function RuleReasonsPage({ projectKey, client = platform }: { projectKey: string; client?: ReasonsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ReasonsView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
