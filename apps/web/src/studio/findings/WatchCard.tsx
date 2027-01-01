/**
 * How often the real work of an agent is looked at by itself, and for how much (EVA-7). The switch says it at once, with what stands beside it; what is
 * chosen in a list waits for "Save", so that nobody spends money with the arrow keys.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioWatch } from '@nexgile/platform-client'
import { browserTimeZone, formatDateTime, formatDollars, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ProgressBar } from '../../specs/rule-checks/ProgressBar'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { NotAll } from '../improve/parts'
import { findingsProblem, Refused } from './problems'
import { FIELD, Labelled, Switch } from '../judges/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { useHolds, useSeen } from '../seen'
import { isUnanswered } from '../studio-errors'
import { agentName, amounts, nextLookWords, PROPOSE_FROM, PROPOSES, rhythmKey, rhythms, rhythmWords, WATCH_PROBLEMS } from './words'

interface Set extends Pick<StudioWatch, 'every' | 'afterLow' | 'monthUsd' | 'proposeFrom'> {
  /** The limit that it shares with other agents holds, and `monthUsd` counts for nothing (EVA-8). */
  isShared: boolean
}
const setOf = ({ every, afterLow, monthUsd, proposeFrom, shared }: StudioWatch): Set => ({ every, afterLow, monthUsd, proposeFrom, isShared: shared !== null })
const isSame = (a: Set, b: Set): boolean => rhythmKey(a) === rhythmKey(b) && a.isShared === b.isShared && (a.isShared || Number(a.monthUsd) === Number(b.monthUsd)) && a.proposeFrom === b.proposeFrom
type Said = 'on' | 'off' | 'saved'
/** In the list of amounts: the one that it shares. */
const SHARED = 'shared'

interface WatchCardProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  watch: StudioWatch
  mayEdit: boolean
  /** The level of its heading. */
  level?: 2 | 3
  /** Reads it again. */
  onChanged(): void
}

export function WatchCard({ client, params, watch, mayEdit, level = 2, onChanged }: WatchCardProps) {
  const { t } = useTranslation()
  const id = useId()
  /** What the person has chosen otherwise, and nothing else: what somebody else sets meanwhile shows in the rest. */
  const [typed, setTyped] = useState<Partial<Set> | null>(null)
  const [seen, orTold] = useSeen(watch, (one) => JSON.stringify([one.isOn, setOf(one)]), typed !== null)
  const [said, setSaid] = useState<Said | null>(null)
  const [asked, setAsked] = useState<{ isOn: boolean; set: Set; says: Said } | null>(null)
  const once = useOnce()
  const untilHolds = useHolds(watch)
  const { busy, error, run, isDone } = useStep(onChanged, findingsProblem)
  const now = { ...setOf(watch), ...typed }
  const isChanged = !isSame(now, setOf(watch))
  // no answer came, and what was read after that says that it is done
  if (asked && isUnanswered(error) && watch.isOn === asked.isOn && isSame(asked.set, setOf(watch))) {
    isDone()
    setAsked(null)
    setSaid(asked.says)
    if (!isChanged) setTyped(null)
  }
  const change = (over: Partial<Set>) => {
    setSaid(null)
    setTyped({ ...typed, ...over })
  }
  const save = (isOn: boolean) => void run(isOn === watch.isOn ? 'save' : 'switch', async () => {
    setSaid(null)
    const says = isOn === watch.isOn ? 'saved' : isOn ? 'on' : 'off'
    setAsked({ isOn, set: now, says })
    const { runtime, area, agent } = watch
    const { version } = seen
    const { isShared, ...set } = now
    // whoever sets it first says by whose clock its days begin. Somebody elsewhere who changes the money does not move them
    const timeZone = version === 0 ? (browserTimeZone() ?? watch.timeZone) : watch.timeZone
    const body = { runtimeId: runtime.id, area, agent, isOn, ...set, timeZone, version, ...(isShared && { staysShared: true as const }) }
    await orTold(once({ isOn, now }, (idempotencyKey, sent) => client.call('studio.watches.set', { params, body: sent }, { idempotencyKey }), body))
    await untilHolds(onChanged)
    setTyped(null)
    setSaid(says)
  })
  const usd = (amount: string) => formatDollars(Number(amount), { short: true })
  const { shared } = watch
  const money = shared ?? watch
  const used = t(shared ? 'studio.findings.watch.usedTogether' : 'studio.findings.watch.used', { usd: formatDollars(Number(money.spentUsd)) })
  const together = shared && t('studio.findings.watch.together', { count: shared.agents, number: formatNumber(shared.agents), usd: usd(shared.monthUsd) })
  const isBusy = busy !== null
  const next = nextLookWords(t, watch, serverNow())
  const name = agentName(watch) ?? watch.agent
  const Title = `h${level}` as const
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-finding-part="watch" data-watch={watch.isOn ? 'on' : 'off'} data-watch-agent={watch.agent}>
      <Title id={`${id}-title`} dir="auto" className={SECTION_TITLE}>{t('studio.findings.watch.title', { agent: name })}</Title>
      {mayEdit ? (
        <>
          <div className="flex min-w-0 items-center gap-3">
            <Switch isOn={watch.isOn} label={t('studio.findings.watch.switch', { agent: name })} describedBy={`${id}-where`} isBusy={busy === 'switch'} isLocked={busy === 'save'} onChange={save} name={`watch-${watch.agent}`} />
            <label htmlFor={`${id}-often`} className="sr-only">{t('studio.findings.watch.often')}</label>
            <select
              id={`${id}-often`} value={rhythmKey(now)} disabled={isBusy} onChange={({ target }) => change(rhythms(watch).find((one) => rhythmKey(one) === target.value)!)}
              className={`${FIELD} select-long-label h-10 w-full truncate`} data-watch-often=""
            >
              {rhythms(watch).map((one) => <option key={rhythmKey(one)} value={rhythmKey(one)}>{rhythmWords(t, one)}</option>)}
            </select>
          </div>
          <div className="grid min-w-0 items-end gap-3 sm:grid-cols-2">
            <Labelled id={`${id}-usd`} label={t('studio.findings.watch.most')}>
              <select id={`${id}-usd`} value={now.isShared ? SHARED : String(Number(now.monthUsd))} disabled={isBusy} onChange={({ target }) => change(target.value === SHARED ? { isShared: true } : { monthUsd: target.value, isShared: false })} className={`${FIELD} h-10 w-full`} data-watch-usd="">
                {together && <option value={SHARED}>{together}</option>}
                {amounts(watch.monthUsd).map((one) => <option key={one} value={one}>{t('studio.findings.watch.aMonth', { usd: usd(one) })}</option>)}
              </select>
            </Labelled>
            <div className="flex min-w-0 flex-col gap-1 pb-1">
              <ProgressBar done={Math.min(Number(money.spentUsd), Number(money.monthUsd))} of={Number(money.monthUsd)} label={t('studio.findings.watch.usedOf')} text={used} />
              <p className="text-label-sm text-secondary tabular-nums" data-watch-used={money.spentUsd}>{used}</p>
            </div>
          </div>
          <Labelled id={`${id}-from`} label={t('studio.findings.watch.propose')}>
            <select id={`${id}-from`} value={now.proposeFrom ?? ''} disabled={isBusy} onChange={({ target }) => change({ proposeFrom: (target.value || null) as Set['proposeFrom'] })} className={`${FIELD} select-long-label h-10 w-full truncate`} data-watch-from="">
              {PROPOSES.map((one) => <option key={one} value={one}>{t(PROPOSE_FROM[one])}</option>)}
              <option value="">{t('studio.findings.watch.from.never')}</option>
            </select>
          </Labelled>
          {shared && <p className="text-label-sm text-secondary" data-watch-shared={shared.id}>{t(now.isShared ? 'studio.findings.watch.sharedAbout' : 'studio.findings.watch.leavesShared')}</p>}
          {isChanged && (
            <div className="flex min-w-0 flex-wrap items-center gap-2" data-watch-unsaved="">
              <PrimaryButton onClick={() => save(watch.isOn)} disabled={isBusy} data-watch-save="">{t(busy === 'save' ? 'studio.findings.watch.saving' : 'studio.findings.watch.save')}</PrimaryButton>
              <SecondaryButton onClick={() => setTyped(null)} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton>
              {!watch.isOn && <span className="min-w-0 flex-1 basis-40 text-label-sm text-secondary">{t('studio.findings.watch.isOff')}</span>}
            </div>
          )}
          <Refused error={error} />
          <SaidHere isResult>{said && <p className="text-label-sm" data-watch-said={said}>{t(said === 'on' ? 'studio.findings.watch.did.on' : said === 'off' ? 'studio.findings.watch.did.off' : 'studio.findings.watch.did.saved')}</p>}</SaidHere>
        </>
      ) : (
        <>
          <p data-watch-words="">{watch.isOn ? t(shared ? 'studio.findings.watch.saysTogether' : 'studio.findings.watch.says', { often: rhythmWords(t, watch), usd: usd(money.monthUsd) }) : t('studio.findings.watch.saysOff')}</p>
          {watch.isOn && <ProgressBar done={Math.min(Number(money.spentUsd), Number(money.monthUsd))} of={Number(money.monthUsd)} label={t('studio.findings.watch.usedOf')} text={used} />}
          {watch.isOn && <p className="text-label-sm text-secondary tabular-nums" data-watch-used={money.spentUsd}>{used}</p>}
        </>
      )}
      {watch.isOn && watch.problem && <NotAll name={watch.problem}>{t(WATCH_PROBLEMS[watch.problem])}</NotAll>}
      <p id={`${id}-where`} dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-watch-when="">
        {[
          t('studio.findings.watch.where', { area: watch.area, runtime: watch.runtime.name }),
          ...(watch.isLooking ? [t('studio.findings.watch.looking')] : watch.lookedAt ? [t('studio.findings.watch.last', { time: formatDateTime(watch.lookedAt) })] : []),
          ...(next ? [next] : []),
          ...(watch.version > 0 ? [t('studio.findings.watch.setBy', { name: nameOr(t, watch.setBy) })] : []),
        ].join(' ')}
      </p>
    </section>
  )
}
