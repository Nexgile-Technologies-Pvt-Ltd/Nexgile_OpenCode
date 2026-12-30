/**
 * How often the real work of an agent is looked at by itself, and for how much (EVA-7). The switch says it at once, with what stands beside it; what is
 * chosen in a list waits for "Save", so that nobody spends money with the arrow keys.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioWatch } from '@nexgile/platform-client'
import { browserTimeZone, formatDateTime, formatDollars, zoneName } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ProgressBar } from '../../specs/rule-checks/ProgressBar'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { NotAll, Refused } from '../improve/parts'
import { improveProblem } from '../improve/words'
import { FIELD, Labelled, Switch } from '../judges/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { agentName, amounts, PROPOSE_FROM, PROPOSES, rhythmKey, rhythms, rhythmWords, WATCH_PROBLEMS } from './words'

type Set = Pick<StudioWatch, 'every' | 'afterLow' | 'monthUsd' | 'proposeFrom'>
const setOf = ({ every, afterLow, monthUsd, proposeFrom }: Set): Set => ({ every, afterLow, monthUsd, proposeFrom })
const isSame = (a: Set, b: Set): boolean => rhythmKey(a) === rhythmKey(b) && Number(a.monthUsd) === Number(b.monthUsd) && a.proposeFrom === b.proposeFrom

interface WatchCardProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  watch: StudioWatch
  mayEdit: boolean
  /** The level of its heading. */
  level?: 2 | 4
  /** Reads it again. */
  onChanged(): void
}

export function WatchCard({ client, params, watch, mayEdit, level = 2, onChanged }: WatchCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<Set | null>(null)
  const [said, setSaid] = useState<'on' | 'off' | 'saved' | null>(null)
  const { busy, error, run } = useStep(onChanged, improveProblem)
  const now = typed ?? setOf(watch)
  const isChanged = !isSame(now, watch)
  const change = (over: Partial<Set>) => {
    setSaid(null)
    setTyped({ ...now, ...over })
  }
  const save = (isOn: boolean) => void run(isOn === watch.isOn ? 'save' : 'switch', async () => {
    setSaid(null)
    const { runtime, area, agent, version } = watch
    // whoever sets it first says by whose clock its days begin. Somebody elsewhere who changes the money does not move them
    const timeZone = version === 0 ? (browserTimeZone() ?? watch.timeZone) : watch.timeZone
    await client.call('studio.watches.set', { params, body: { runtimeId: runtime.id, area, agent, isOn, ...now, timeZone, version } })
    setTyped(null)
    setSaid(isOn === watch.isOn ? 'saved' : isOn ? 'on' : 'off')
    onChanged()
  })
  const usd = (amount: string) => formatDollars(Number(amount), { short: true })
  const used = t('studio.findings.watch.used', { usd: formatDollars(Number(watch.spentUsd)) })
  const isBusy = busy !== null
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
              <select id={`${id}-usd`} value={String(Number(now.monthUsd))} disabled={isBusy} onChange={({ target }) => change({ monthUsd: target.value })} className={`${FIELD} h-10 w-full`} data-watch-usd="">
                {amounts(watch.monthUsd).map((one) => <option key={one} value={one}>{t('studio.findings.watch.aMonth', { usd: usd(one) })}</option>)}
              </select>
            </Labelled>
            <div className="flex min-w-0 flex-col gap-1 pb-1">
              <ProgressBar done={Math.min(Number(watch.spentUsd), Number(watch.monthUsd))} of={Number(watch.monthUsd)} label={t('studio.findings.watch.usedOf')} text={used} />
              <p className="text-label-sm text-secondary tabular-nums" data-watch-used={watch.spentUsd}>{used}</p>
            </div>
          </div>
          <Labelled id={`${id}-from`} label={t('studio.findings.watch.propose')}>
            <select id={`${id}-from`} value={now.proposeFrom ?? ''} disabled={isBusy} onChange={({ target }) => change({ proposeFrom: (target.value || null) as Set['proposeFrom'] })} className={`${FIELD} select-long-label h-10 w-full truncate`} data-watch-from="">
              {PROPOSES.map((one) => <option key={one} value={one}>{t(PROPOSE_FROM[one])}</option>)}
              <option value="">{t('studio.findings.watch.from.never')}</option>
            </select>
          </Labelled>
          {isChanged && (
            <div className="flex min-w-0 flex-wrap items-center gap-2" data-watch-unsaved="">
              <PrimaryButton onClick={() => save(watch.isOn)} disabled={isBusy} data-watch-save="">{t(busy === 'save' ? 'studio.findings.watch.saving' : 'studio.findings.watch.save')}</PrimaryButton>
              <SecondaryButton onClick={() => setTyped(null)} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton>
              {!watch.isOn && <span className="min-w-0 flex-1 basis-40 text-label-sm text-secondary">{t('studio.findings.watch.isOff')}</span>}
            </div>
          )}
          <Refused error={error} />
          <SaidHere>{said && <p className="text-label-sm" data-watch-said={said}>{t(said === 'on' ? 'studio.findings.watch.did.on' : said === 'off' ? 'studio.findings.watch.did.off' : 'studio.findings.watch.did.saved')}</p>}</SaidHere>
        </>
      ) : (
        <>
          <p data-watch-words="">{watch.isOn ? t('studio.findings.watch.says', { often: rhythmWords(t, watch), usd: usd(watch.monthUsd) }) : t('studio.findings.watch.saysOff')}</p>
          {watch.isOn && <ProgressBar done={Math.min(Number(watch.spentUsd), Number(watch.monthUsd))} of={Number(watch.monthUsd)} label={t('studio.findings.watch.usedOf')} text={used} />}
          {watch.isOn && <p className="text-label-sm text-secondary tabular-nums" data-watch-used={watch.spentUsd}>{used}</p>}
        </>
      )}
      {watch.isOn && watch.problem && <NotAll name={watch.problem}>{t(WATCH_PROBLEMS[watch.problem])}</NotAll>}
      <p id={`${id}-where`} dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-watch-when="">
        {[
          t('studio.findings.watch.where', { area: watch.area, runtime: watch.runtime.name }),
          ...(watch.isLooking ? [t('studio.findings.watch.looking')] : watch.lookedAt ? [t('studio.findings.watch.last', { time: formatDateTime(watch.lookedAt) })] : []),
          ...(watch.isOn && watch.nextAt && !watch.isLooking ? [t('studio.findings.watch.next', { time: formatDateTime(watch.nextAt), zone: zoneName(watch.timeZone) })] : []),
          ...(watch.version > 0 ? [t('studio.findings.watch.setBy', { name: nameOr(t, watch.setBy) })] : []),
        ].join(' ')}
      </p>
    </section>
  )
}
