/** The change that is proposed for one group: what fell, the lines in the file, why, the tests before and after, and what a person says to it. */
import { useId, useMemo, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { ImproveState, Way } from '@nexgile/agent-spec/improve'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_IMPROVE_LIMITS as L, type StudioImproveChangeLook } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { Lines } from '../changes/InFiles'
import { LINK, SaidHere } from '../changes/parts'
import { BADGE, FIELD, Labelled } from '../judges/parts'
import { CARD, ICON_TILE, SECTION_TITLE, SUMMARY } from '../layout'
import { studioProjectPath } from '../paths'
import { bringPath } from '../promotions/words'
import { nameOr } from '../release/words'
import { dollars } from '../runtimes/runtime-words'
import { Fell, Table } from './Compared'
import { titlesOf } from './Dialogs'
import { amountOf, changedOf, comparedOf, type Doing, doingOf, goodOf, type GroupLine, isOpen, mayDo, proposalOf, triedOf } from './improve'
import { Detail, MostUsd, NotAll, Refused } from './parts'
import { CAUSES, editWords, ENDS, groupWords, LEFT, MISSING, tookWords, VERDICTS } from './words'

export interface Proposing {
  ways: number
  usd: string
}

interface ChangeProps {
  group: GroupLine
  /** Null: no change was tried for it, or it is not read yet. */
  look: StudioImproveChangeLook | null
  /** One can be tried for this group: it stands in the newest look, and a Runtime is there for it. */
  canPropose: boolean
  mayEdit: boolean
  /** What is being sent. */
  busy: string | null
  error: unknown
  orgSlug: string
  projectId: string
  model: PackageModel
  newestVersion: number
  heading: RefObject<HTMLHeadingElement> | undefined
  onPropose(asked: Proposing): void
  onStop(orderId: string): void
  onTake(): void
  /** Into another branch. Null: this Studio has none, or the person may not change the project. */
  onTakeInto: (() => void) | null
  /** Only those who may release the project change this branch, and this person is not one of them: what they take over goes into another one. */
  isProtected: boolean
  onChangeFirst(): void
  onRefuse(): void
  onAllow(decisionId: string): void
  /** On the page of a finding (EVA-7) all of it stands in one card, which the page draws, with its own title. */
  isInCard?: boolean
  /** There is still something to repair after what a person said to the last one: the mistake came back, or they said no. */
  isOpenStill?: boolean
}

const PLAIN = 'flex min-w-0 flex-col gap-3'
/** Below this many cases a change can look better by chance. */
const FEW = 3

export function Change(props: ChangeProps) {
  const { group, look, canPropose, mayEdit, busy, error, orgSlug, projectId, model, newestVersion, heading, onStop, onTake, onTakeInto, isProtected, onChangeFirst, onRefuse, onAllow, isInCard = false, isOpenStill = false } = props
  const { t } = useTranslation()
  const state = useMemo(() => triedOf(look), [look])
  const way = proposalOf(state)
  const numbers = useMemo(() => (state && way?.edits ? comparedOf(state) : null), [state, way])
  const changed = useMemo(() => (look?.files ? changedOf(look.files) : null), [look])
  const change = look?.change ?? null
  const isWorking = change !== null && isOpen(change)
  const may = look ? mayDo(look, way, mayEdit) : null
  const where = { orgSlug, projectId, model }
  const decision = look?.decision ?? null
  /** Where the version is that it became. Null: that branch is gone. */
  const hasIt = decision?.branch ? decision.branch.id : projectId
  const isWaiting = decision?.branch != null && decision.branch.arrivedIn === null
  const isBusy = busy !== null
  const box = isInCard ? PLAIN : CARD
  // it can be taken over, and is not what the page asks for
  const helpsNobody = change?.verdict === 'worse' || change?.verdict === 'same'
  const presses = may ? [
    may.take && !isProtected && (helpsNobody
      ? <SecondaryButton key="take" onClick={onTake} disabled={isBusy} data-take={change!.verdict}>{t(busy === 'take' ? 'studio.improve.taking' : 'studio.improve.takeAnyway', { version: formatNumber(newestVersion + 1) })}</SecondaryButton>
      : <PrimaryButton key="take" onClick={onTake} disabled={isBusy} data-take="">{t(busy === 'take' ? 'studio.improve.taking' : 'studio.improve.takeOver', { version: formatNumber(newestVersion + 1) })}</PrimaryButton>),
    may.take && onTakeInto && (isProtected && !helpsNobody
      ? <PrimaryButton key="into" onClick={onTakeInto} disabled={isBusy} data-take-into="">{t('studio.improve.into.open')}</PrimaryButton>
      : <SecondaryButton key="into" onClick={onTakeInto} disabled={isBusy} data-take-into="">{t('studio.improve.into.open')}</SecondaryButton>),
    may.change && canPropose && <SecondaryButton key="change" onClick={onChangeFirst} disabled={isBusy} data-change-first="">{t('studio.improve.changeFirst')}</SecondaryButton>,
    may.refuse && <SecondaryButton key="no" onClick={onRefuse} disabled={isBusy} data-say-no="">{t('studio.improve.no.press')}</SecondaryButton>,
  ] : []
  const size = changed && <span className={`${BADGE} border border-border`} data-change-size={changed.lines}>{t('studio.improve.change.files', { count: changed.files.length, number: formatNumber(changed.files.length) })}, {t('studio.improve.change.lines', { count: changed.lines, number: formatNumber(changed.lines) })}</span>
  const title = (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <span aria-hidden="true" className={ICON_TILE}><Sparkles className="size-5" /></span>
      <h2 id="proposed-change" ref={heading} tabIndex={heading && -1} className={`${SECTION_TITLE} me-auto`}>{t(way?.missing ? 'studio.improve.missing.title' : 'studio.improve.change.title')}</h2>
      {size}
    </div>
  )
  return (
    <>
      <section aria-labelledby={isInCard ? undefined : 'proposed-change'} className={box} data-improve-part="change" data-change-state={change?.state ?? 'none'} data-verdict={change?.verdict ?? undefined}>
        {!isInCard && title}
        {!isInCard && <p dir="auto" className="font-medium wrap-anywhere lg:sr-only" data-of-group="">{written(group.name)} <span className="block text-label-sm font-normal text-secondary">{groupWords(t, group, group.now)}</span></p>}
        {numbers && <Fell {...where} numbers={numbers} />}
        <SaidHere>{isWorking && <Working state={state} waits={change.state === 'waiting'} usd={change.costUsd} most={change.usd} mayEdit={mayEdit} isBusy={isBusy} onStop={() => onStop(change.id)} />}</SaidHere>
        {change?.state === 'failed' && <p dir="auto" className="rounded-lg bg-destructive-tint px-3 py-2 text-label-sm text-destructive wrap-anywhere" data-change-failed="">{t('studio.improve.change.failed')} {change.message}</p>}
        {change?.state === 'stopped' && <NotAll name="stopped">{t('studio.improve.change.stopped')}</NotAll>}
        {change?.ended && change.ended !== 'all' && <NotAll name={change.ended}>{t(ENDS[change.ended], { usd: dollars(change.usd) })}</NotAll>}
        {look?.isOutdated && <NotAll name="outdated">{t('studio.improve.refused.outdated')}</NotAll>}
        {way?.edits && !isWorking && group.cases < FEW && <NotAll name="few">{t('studio.improve.change.few', { count: group.cases, number: formatNumber(group.cases) })}</NotAll>}
        {way?.edits && !isWorking && !decision && change?.verdict === 'same' && <NotAll name="same">{t(VERDICTS.same)}</NotAll>}
        {way?.missing && (
          <div className="flex min-w-0 flex-col gap-1" data-missing={way.missing.kind}>
            <p>{t(MISSING[way.missing.kind])}</p>
            <p dir="auto" className="font-medium wrap-anywhere">{written(way.missing.what)}</p>
            {mayEdit && !isProtected && !decision && (
              <ShellLink href={studioProjectPath(orgSlug, projectId, way.missing.kind === 'document' ? 'documents' : 'assistant')} className={`${LINK} mt-1 w-fit`} data-to-missing="">
                {t(way.missing.kind === 'document' ? 'studio.improve.missing.toDocuments' : 'studio.improve.missing.toAssistant')}
              </ShellLink>
            )}
          </div>
        )}
        {changed?.files.map(({ path, hunks }) => (
          <div key={path} className="flex min-w-0 flex-col gap-1.5" data-changed-file={path}>
            <p dir="ltr" className="font-mono text-[0.8125rem] text-secondary wrap-anywhere">{path}</p>
            <Lines hunks={hunks} wanted={null} name={t('studio.changes.files.linesOf', { file: path })} />
          </div>
        ))}
        {look?.isOutdated && way?.edits && <ul role="list" className="flex min-w-0 flex-col gap-1.5">{way.edits.map((edit, index) => <li key={index} dir="auto" className="wrap-anywhere">{written(editWords(t, edit, titlesOf(model)))}</li>)}</ul>}
        {way && way.why !== '' && <p dir="auto" className="text-secondary wrap-anywhere" data-why=""><span className="font-semibold text-foreground">{t('studio.improve.change.why')}</span> {written(way.why)}</p>}
        {change === null && <p className="text-secondary" data-cause={group.cause}>{t(CAUSES[group.cause].long)} {mayEdit && canPropose && t('studio.improve.change.how')}</p>}
        {mayEdit && canPropose && !isWorking && (change === null || (way === null && may?.again) || look?.isOutdated || (isOpenStill && look?.decision && !isWaiting)) && <Propose {...props} isAgain={change !== null} />}
        {mayEdit && !canPropose && !isWorking && (change === null || way === null) && <p className="text-label-sm text-secondary" data-cannot-propose="">{t('studio.improve.change.lookFirst')}</p>}
      </section>
      {numbers && !isWorking && <Table {...where} numbers={numbers} version={change!.version} cases={group.cases} isInCard={isInCard} />}
      {isInCard && state && !isWorking && <OthersTried state={state} usd={change!.costUsd} />}
      {decision && (
        <section aria-label={t('studio.improve.decision')} className={isInCard ? `${PLAIN} border-t border-border pt-3` : CARD} data-decision={decision.decision}>
          <p dir="auto" className="wrap-anywhere">
            {decision.decision === 'taken' ? tookWords(t, decision) : t('studio.improve.saidNo', { name: nameOr(t, decision.by), time: formatDateTime(decision.at) })}
          </p>
          {decision.reason && <blockquote dir="auto" className="border-s-2 border-border ps-3 whitespace-pre-line wrap-anywhere">{written(decision.reason)}</blockquote>}
          {decision.version !== null && (hasIt !== null || decision.branch?.arrivedIn != null) && (
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              {hasIt !== null && <ShellLink href={studioProjectPath(orgSlug, hasIt, 'versions', { from: String(decision.version - 1), to: String(decision.version) })} className={LINK} data-to-version="">{t('studio.improve.toVersion')}</ShellLink>}
              {isWaiting && hasIt !== null ? <ShellLink href={bringPath(orgSlug, hasIt, { into: projectId })} className={LINK} data-to-bring="">{t('studio.improve.into.toBring')}</ShellLink> : <ShellLink href={studioProjectPath(orgSlug, projectId, 'releases')} className={LINK} data-to-release="">{t('studio.improve.toRelease')}</ShellLink>}
            </p>
          )}
          {decision.decision === 'refused' && mayEdit && <SecondaryButton onClick={() => onAllow(decision.id)} disabled={isBusy} className="w-fit" data-allow-again="">{t('studio.improve.allowAgain')}</SecondaryButton>}
        </section>
      )}
      <Refused error={error} />
      {may && (may.take || may.change || may.refuse) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5" data-improve-part="say">
          {isInCard ? [...presses].reverse() : presses}
          {may.change && <p className="min-w-0 flex-1 basis-64 text-label-sm text-secondary">{t('studio.improve.second')}</p>}
        </div>
      )}
      {change && state && !isWorking && <HowTried look={look!} state={state} way={way} model={model} />}
    </>
  )
}

/** How many ways, and for how much. */
function Propose({ onPropose, busy, isAgain, look }: Pick<ChangeProps, 'onPropose' | 'busy' | 'look'> & { isAgain: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [ways, setWays] = useState(look && !look.change.isOwn ? look.change.ways : 3)
  const [usd, setUsd] = useState(look ? Number(look.change.usd).toFixed(2) : '2.50')
  const amount = amountOf(usd)
  return (
    <form className="flex min-w-0 flex-col gap-3 border-t border-border pt-3" onSubmit={(event) => { event.preventDefault(); if (amount !== null && busy === null) onPropose({ ways, usd: amount }) }} data-propose="">
      <div className="grid min-w-0 grid-cols-2 gap-3 sm:max-w-md">
        <Labelled id={`${id}-ways`} label={t('studio.improve.propose.ways')}>
          <select id={`${id}-ways`} value={ways} onChange={(event) => setWays(Number(event.target.value))} className={`${FIELD} h-9 w-full`} data-ways="">
            {Array.from({ length: L.ways }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{t('studio.improve.propose.waysOf', { count, number: formatNumber(count) })}</option>)}
          </select>
        </Labelled>
        <MostUsd id={`${id}-usd`} value={usd} onChange={setUsd} />
      </div>
      <p className="text-label-sm text-secondary">{t('studio.improve.propose.about')}</p>
      <PrimaryButton type="submit" className="w-fit" disabled={busy !== null || amount === null} data-propose-change="">{t(busy === 'propose' ? 'studio.improve.propose.starting' : isAgain ? 'studio.improve.propose.again' : 'studio.improve.propose.press')}</PrimaryButton>
    </form>
  )
}

function Working({ state, waits, usd, most, mayEdit, isBusy, onStop }: { state: ImproveState | null; waits: boolean; usd: string; most: string; mayEdit: boolean; isBusy: boolean; onStop(): void }) {
  const { t } = useTranslation()
  const doing = state && doingOf(state)
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-info-tint px-3 py-2 text-label-sm text-info" data-working={waits ? 'waiting' : (doing?.at ?? 'begins')}>
      <span className="min-w-0">{waits ? t('studio.improve.doing.waiting') : doing ? doingWords(t, doing) : t('studio.improve.doing.begins')} {Number(usd) > 0 && t('studio.improve.doing.cost', { usd: dollars(usd), most: dollars(most) })}</span>
      {mayEdit && <SecondaryButton onClick={onStop} disabled={isBusy} className="h-8 px-2.5" data-stop-change="">{t('studio.rounds.last.stop')}</SecondaryButton>}
    </div>
  )
}

function doingWords(t: ReturnType<typeof useTranslation>['t'], doing: Doing): string {
  if (doing.at === 'writing') return t('studio.improve.doing.writing')
  const share = { done: formatNumber(doing.done), all: formatNumber(doing.of) }
  if (doing.at === 'ways') return t('studio.improve.doing.ways', { ...share, way: formatNumber(doing.way), ways: formatNumber(doing.ways) })
  return t(doing.at === 'cases' ? 'studio.improve.doing.cases' : 'studio.improve.doing.tests', share)
}

/** Under the numbers: how many others were tried and left, and what all of it has cost. */
function OthersTried({ state, usd }: { state: ImproveState; usd: string }) {
  const { t } = useTranslation()
  const others = (state.ways ?? []).filter((one, index) => index !== state.best && one.left === null && one.edits !== null).length
  return <p className="text-label-sm text-secondary" data-others-tried={others}>{others > 0 && `${t(state.best === null ? 'studio.findings.allTried' : 'studio.findings.others', { count: others, number: formatNumber(others) })} `}{t('studio.findings.tryCost', { usd: dollars(usd) })}</p>
}

/** The ways that were not proposed, and what it took. */
function HowTried({ look: { change, models }, state, way, model }: { look: StudioImproveChangeLook; state: ImproveState; way: Way | null; model: PackageModel }) {
  const { t } = useTranslation()
  const ways = state.ways ?? []
  const titleOf = titlesOf(model)
  const wordsOf = (one: Way): ReactNode => {
    if (one.left !== null) return t(LEFT[one.left])
    if (one.edits === null) return t('studio.improve.tried.missing')
    const { good, of } = goodOf(one.runs)
    if (of === 0) return t(one.runs.some(({ result }) => result === 'unknown') ? 'studio.improve.tried.notJudged' : 'studio.improve.tried.notRun')
    return t('studio.improve.tried.good', { good: formatNumber(good), all: formatNumber(of) })
  }
  return (
    <details className="min-w-0">
      <summary className={SUMMARY} data-how-tried="">{t('studio.improve.tried.title', { count: ways.length, number: formatNumber(ways.length) })}</summary>
      <div className="mt-2 flex min-w-0 flex-col gap-3 text-label-sm">
        {ways.length > 0 && (
          <ol className="flex min-w-0 flex-col gap-2.5">
            {ways.map((one, index) => (
              <li key={index} className="min-w-0 rounded-lg border border-border p-3" data-way={one.left ?? 'tried'}>
                <p className="font-medium">{wordsOf(one)}{one === way && ` ${t('studio.improve.tried.best')}`}</p>
                {one.edits?.map((edit, at) => <p key={at} dir="auto" className="wrap-anywhere">{written(editWords(t, edit, titleOf))}</p>)}
                {one.missing && <p dir="auto" className="wrap-anywhere">{written(one.missing.what)}</p>}
                {one !== way && one.why !== '' && <p dir="auto" className="text-secondary wrap-anywhere">{written(one.why)}</p>}
              </li>
            ))}
          </ol>
        )}
        <dl className="flex min-w-0 flex-col gap-1.5">
          <Detail label={t('studio.rounds.last.started')}>{change.isByItself ? t('studio.findings.began', { time: formatDateTime(change.startedAt) }) : t('studio.rounds.last.startedBy', { name: nameOr(t, change.startedBy), time: formatDateTime(change.startedAt) })}</Detail>
          <Detail label={t('studio.rounds.next.where')}>{t('studio.releases.run.place', { runtime: change.runtime.name, area: change.testArea })}</Detail>
          <Detail label={t('studio.improve.tried.cost')}>{t('studio.improve.tried.costOf', { usd: dollars(change.costUsd), most: dollars(change.usd) })}</Detail>
          {Object.keys(models).length > 0 && <Detail label={t('studio.rounds.last.models')}>{Object.entries(models).map(([role, name]) => `${role}: ${name}`).join(', ')}</Detail>}
        </dl>
        {change.verdict && <p className="text-secondary" data-verdict-words={change.verdict}>{t(VERDICTS[change.verdict])}</p>}
        <p className="text-secondary">{t('studio.improve.tried.kept', { count: L.keptDays, days: formatNumber(L.keptDays) })}</p>
      </div>
    </details>
  )
}
