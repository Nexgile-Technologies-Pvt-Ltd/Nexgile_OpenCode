/**
 * The tab Quality of the company map, `/o/:orgSlug/map/quality` (PRV-2, docs/cloud/company-map-quality.md): how many questions with a known answer come out right, how many proposals were right before
 * somebody looked, how many questions that nobody can answer are refused, and how many wrong numbers look right. Below them the questions.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Gauge, LoaderCircle, Square } from 'lucide-react'
import { type MapMeasure, type MapQuality, memberAllows } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { CARD, LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { codeOf } from '../../shell/errors'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useSayFacts } from '../facts'
import { InHead } from '../in-head'
import { mapPath } from '../paths'
import type { MapTabProps } from '../tabs'
import { SomebodySaid } from '../wrong/SomebodySaid'
import { qualityProblem } from './problem'
import { type Only, onlyOf, QuestionsCard } from './QuestionsCard'
import { type QualityState, useQuality } from './use-quality'
import { UnderLoad } from './UnderLoad'
import { WhatWaits } from './WhatWaits'

const WRONG_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
/** Of 100. */
const GOALS = { answers: 95, proposals: 80 } as const

/** What people called wrong, and how it goes under load, stand beside it where there is room, and below it on a smaller screen. */
const PAGE = 'mx-auto grid w-full max-w-[72rem] min-w-0 items-start gap-4 px-4 py-4 sm:px-6 min-[84rem]:has-[section[data-somebody-said],section[data-under-load]]:max-w-[90rem] min-[84rem]:has-[section[data-somebody-said],section[data-under-load]]:grid-cols-[minmax(0,1fr)_27rem]'

export default function QualityPage({ rest }: MapTabProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const state = useQuality(platform, orgId)
  const search = new URLSearchParams(useShellSearch())
  const only = onlyOf(search.get('only'))
  /** The answer that a message is about. */
  const wanted = WRONG_ID.test(search.get('wrong') ?? '') ? search.get('wrong') : null
  const show = (one: Only | '') => navigateShell(mapPath(slug, 'quality', one && `only=${one}`), { replace: true })
  const [added, setAdded] = useState(0)
  const map = useAnswer(orgId, (signal) => platform.call('companyMap.list', { params: { orgId }, query: { limit: 1 } }, { signal }))
  const about = map.value
  const waiting = about ? about.states.draft + about.states.tested + about.states.outdated : 0
  useSayFacts(about && { entries: waiting + about.states.approved, waiting: about.may?.write || about.may?.approve ? waiting : null })

  if (codeOf(state.error) === 'feature_disabled') return <FeatureDisabledPage flag="cloud.company_map" />
  if (rest !== '') return <div className="p-4 sm:p-6"><Notice>{t('companyMap.quality.wrongAddress')}</Notice></div>
  const { value } = state
  const mayApprove = memberAllows(org, 'company_map.approve')
  if (value === null) return <div className="p-4 sm:p-6">{state.error === null ? <LoadingRows label={t('companyMap.loading')} /> : <NotRead error={state.error} reading={state.reading} onRetry={state.again} />}</div>
  return (
    <div className={PAGE} data-quality-page={value.waits ?? 'ready'}>
      {value.may.write && <InHead><MeasureButton state={state} value={value} /></InHead>}
      <div className="flex min-w-0 flex-col gap-4">
        {value.gate && <WhatWaits gate={value.gate} isMeasured={value.running !== null} slug={slug} isShown={only === 'worse'} onShow={() => show('worse')} onLet={state.letCount} />}
        <HowRight state={state} value={value} mayApprove={mayApprove} setModelHref={memberAllows(org, 'org.update') ? settingsPath(slug, 'ai') : null} />
        <QuestionsCard client={platform} org={org} value={value} stamp={`${state.stamp} ${added}`} only={only} onOnly={show} onChanged={state.again} />
      </div>
      <div className="flex min-w-0 flex-col gap-4 empty:hidden">
        <SomebodySaid client={platform} org={org} isKeeper={value.may.write || mayApprove} mayWrite={value.may.write} wanted={wanted} onAdded={() => { setAdded((count) => count + 1); state.again() }} />
        {memberAllows(org, 'data.manage') && <UnderLoad client={platform} orgId={orgId} />}
      </div>
    </div>
  )
}

function MeasureButton({ state, value: { running, may } }: { state: QualityState; value: MapQuality }) {
  const { t } = useTranslation()
  if (running && !running.mayStop) return null
  if (running) return <SecondaryButton className="gap-1.5 max-sm:min-h-11" disabled={state.step.busy} onClick={state.stop} data-stop-measure=""><Square aria-hidden="true" className="size-4" />{t('companyMap.quality.stop')}</SecondaryButton>
  return <PrimaryButton className="gap-1.5 max-sm:min-h-11" disabled={state.step.busy || !may.measure} onClick={state.measure} data-measure-now=""><Gauge aria-hidden="true" className="size-4" />{t('companyMap.quality.measure')}</PrimaryButton>
}

function HowRight({ state, value, mayApprove, setModelHref }: { state: QualityState; value: MapQuality; mayApprove: boolean; setModelHref: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  const { counts, proposals, last, running, waits, model, gate, notMeasured } = value
  const { answers, refusals, wrong } = counts
  const of = (share: { right: number; of: number }) => t('companyMap.quality.ofAll', { right: formatNumber(share.right), all: formatNumber(share.of) })
  const reached = (share: { right: number; of: number }, goal: number) => share.right * 100 >= goal * share.of
  const hundred = formatNumber(100)
  const isMeasured = value.questions > counts.notMeasured
  /** What the tiles do not say. Of a measurement that goes on, its own line says how many are left. */
  const rest = ([['warned', counts.warned], ['open', counts.open], ['failed', counts.failed], ['notMeasured', running ? 0 : counts.notMeasured]] as const).filter(([, count]) => count > 0)
  return (
    <section aria-labelledby={id} className={`${CARD} @container flex flex-col gap-3 p-4 sm:px-5`} data-how-right="">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="text-title font-semibold">{t('companyMap.quality.title')}</h2>
        {last && last.done > 0 && <p className="text-label-sm text-secondary" data-measured={last.state}>{measureWords(last, t)}</p>}
      </div>
      <dl className="grid min-w-0 grid-cols-1 gap-3 @[24rem]:grid-cols-2 @[48rem]:grid-cols-4">
        <Tile name="answers" figure={isMeasured && answers.of > 0 ? of(answers) : null} label={t('companyMap.quality.tile.answers')} goal={t('companyMap.quality.goal.of', { goal: formatNumber(GOALS.answers), all: hundred })} isReached={reached(answers, GOALS.answers)} />
        <Tile name="proposals" figure={proposals.of > 0 ? of(proposals) : null} label={t('companyMap.quality.tile.proposals')} goal={t('companyMap.quality.goal.of', { goal: formatNumber(GOALS.proposals), all: hundred })} isReached={reached(proposals, GOALS.proposals)} />
        <Tile name="refusals" figure={isMeasured && refusals.of > 0 ? of(refusals) : null} label={t('companyMap.quality.tile.refusals')} goal={t('companyMap.quality.goal.all')} isReached={reached(refusals, 100)} />
        <Tile name="wrong" figure={isMeasured ? formatNumber(wrong) : null} label={t('companyMap.quality.tile.wrong')} goal={t('companyMap.quality.goal.none')} isReached={wrong === 0} />
      </dl>
      {isMeasured && rest.length > 0 && <p className="text-label-sm" data-rest="">{rest.map(([name, count]) => t(`companyMap.quality.rest.${name}`, { count, number: formatNumber(count) })).join(' ')}</p>}
      {running && <Going running={running} />}
      {last && !running && !notMeasured && last.ended !== null && <Notice tone="info"><p data-measure-ended={last.ended}>{t(`companyMap.quality.ended.${last.ended}`, { done: formatNumber(last.done), all: formatNumber(last.questions) })}</p></Notice>}
      {notMeasured && !gate && !running && <Notice tone="info"><p data-not-measured={notMeasured.why}>{t(`companyMap.quality.notMeasured.${notMeasured.why}`)}{value.may.measure && <> {t('companyMap.quality.notMeasured.measure')}</>}</p></Notice>}
      {model === null && waits !== 'right' && (
        <Notice tone="info">
          <p data-no-model="">{t(waits === 'model' ? 'companyMap.quality.noModel.nothing' : 'companyMap.quality.noModel.programs')}{setModelHref !== null && <>{' '}<ShellLink href={setModelHref} className={LINK}>{t('companyMap.quality.noModel.lead')}</ShellLink></>}</p>
        </Notice>
      )}
      {waits === 'off' && <Notice tone="info"><p data-databases-off="">{t('companyMap.quality.refused.off')}</p></Notice>}
      {state.step.error !== null && <div data-refused=""><RequestError problem={qualityProblem(state.step.error)} /></div>}
      <p className="text-label-sm text-secondary">{t(mayApprove ? 'companyMap.quality.measuredWhen' : 'companyMap.quality.measuredWhenOthers')}</p>
    </section>
  )
}

function Tile({ name, figure, label, goal, isReached }: { name: string; figure: ReactNode | null; label: string; goal: string; isReached: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col-reverse justify-end rounded-lg border border-border p-3" data-tile={name} data-reached={figure === null ? undefined : isReached}>
      <dt className="flex flex-col text-label-sm wrap-anywhere">{label}<span className="text-secondary">{figure !== null && !isReached ? t('companyMap.quality.goal.notYet', { goal }) : goal}</span></dt>
      <dd className="text-title font-semibold tabular-nums">{figure ?? <><span aria-hidden="true">–</span><span className="sr-only">{t('companyMap.quality.notYet')}</span></>}</dd>
    </div>
  )
}

function Going({ running: { done, questions, person, model, triesAgainAt } }: { running: MapMeasure }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-measuring={done} data-tries-again={triesAgainAt ?? undefined}>
      <p role="status" className="flex items-center gap-2 text-label-sm">
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />
        {triesAgainAt !== null ? t('companyMap.quality.going.away', { done: formatNumber(done), all: formatNumber(questions), time: formatDateTime(triesAgainAt) }) : t(model === null ? 'companyMap.quality.going.programs' : 'companyMap.quality.going.model', { done: formatNumber(done), all: formatNumber(questions), name: person?.name ?? t('companyMap.quality.somebody') })}
      </p>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-border" role="progressbar" aria-label={t('companyMap.quality.going.label')} aria-valuemin={0} aria-valuemax={questions} aria-valuenow={done}>
        <div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${questions === 0 ? 0 : Math.round((done / questions) * 100)}%` }} />
      </div>
    </div>
  )
}

/** "Version 32, deepseek-flash, 1 January 06:10" */
function measureWords({ version, model, endedAt, at }: MapMeasure, t: ReturnType<typeof useTranslation>['t']): string {
  const time = formatDateTime(endedAt ?? at)
  const what = version === null ? null : version.number === null ? t('companyMap.quality.versionOf', { time: formatDateTime(version.at) }) : t('companyMap.quality.version', { number: formatNumber(version.number) })
  return [what, model ?? t('companyMap.quality.onlyPrograms'), time].filter(Boolean).join(', ')
}
