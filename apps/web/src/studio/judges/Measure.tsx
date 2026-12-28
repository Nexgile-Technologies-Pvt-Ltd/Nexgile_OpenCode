/** Starts a measurement of a judge: in which area of which Runtime, and how often it looks at each answer. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_JUDGE_LIMITS, type StudioJudgeInfo, type StudioJudgeMeasurement, type StudioJudgePlace } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { studioRuntimesPath } from '../paths'
import { useStep } from '../release/parts'
import { FIELD, Labelled, Refused } from './parts'
import { judgesProblem } from './words'

const keyOf = ({ runtimeId, area }: StudioJudgePlace): string => `${runtimeId} ${area}`

interface MeasureProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  judge: StudioJudgeInfo
  places: readonly StudioJudgePlace[]
  last: StudioJudgeMeasurement | null
  /** With a mark. */
  answers: number
  onStarted(): void
  onClose(): void
}

export function Measure({ client, params, orgSlug, judge, places, last, answers, onStarted, onClose }: MeasureProps) {
  const { t } = useTranslation()
  const id = useId()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, judgesProblem)
  const can = (place: StudioJudgePlace) => place.isThere && !place.isTooOld
  const usual = places.find((place) => can(place) && place.name === last?.runtime && place.area === last.area) ?? places.find(can) ?? places[0]
  const [chosen, setChosen] = useState<string | null>(null)
  const place = places.find((one) => keyOf(one) === chosen) ?? usual
  const [times, setTimes] = useState(1)
  const start = () => {
    if (!place) return
    void run('measure', async () => {
      const body = { version: judge.version, runtimeId: place.runtimeId, area: place.area, times }
      await once(body, (idempotencyKey) => client.call('studio.judges.measure', { params: { ...params, judgeId: judge.id }, body }, { idempotencyKey }))
      onStarted()
    })
  }
  const nameOf = (one: StudioJudgePlace) => t(one.isTooOld ? 'studio.judges.measure.placeOld' : one.isThere ? 'studio.releases.run.place' : 'studio.releases.run.placeAway', { runtime: one.name, area: one.area })
  return (
    <SettingsDialog
      name="measure-judge" wide title={t('studio.judges.measure.title', { title: written(judge.title) })} busy={busy !== null} onClose={onClose} onSubmit={start}
      description={<p>{t('studio.judges.measure.about', { count: answers, number: formatNumber(answers) })}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          {place && <PrimaryButton type="submit" disabled={busy !== null || !can(place)} data-start-measuring="">{t(busy ? 'studio.judges.measure.starting' : 'studio.judges.measure.start')}</PrimaryButton>}
        </>
      }
    >
      {place ? (
        <div className="flex min-w-0 flex-col gap-3">
          <Labelled id={`${id}-place`} label={t('studio.judges.measure.where')} hint={t('studio.judges.measure.whereHint')}>
            <select id={`${id}-place`} aria-describedby={`${id}-place-hint`} value={keyOf(place)} disabled={busy !== null} onChange={(event) => setChosen(event.target.value)} className={`${FIELD} select-long-label h-9 w-full truncate`} data-measure-place="">
              {places.map((one) => <option key={keyOf(one)} value={keyOf(one)}>{nameOf(one)}</option>)}
            </select>
          </Labelled>
          {!place.isThere && <p className="text-label-sm">{t('studio.releases.run.away')}</p>}
          {place.isTooOld && <p className="text-label-sm">{t('studio.judges.refused.runtimeTooOld')}</p>}
          <Labelled id={`${id}-times`} label={t('studio.judges.measure.howOften')} hint={t('studio.judges.measure.howOftenHint')}>
            <select id={`${id}-times`} aria-describedby={`${id}-times-hint`} value={times} disabled={busy !== null} onChange={(event) => setTimes(Number(event.target.value))} className={`${FIELD} select-long-label h-9 w-full truncate`} data-measure-times="">
              <option value={1}>{t('studio.judges.measure.once')}</option>
              <option value={STUDIO_JUDGE_LIMITS.times}>{t('studio.judges.measure.manyTimes', { times: formatNumber(STUDIO_JUDGE_LIMITS.times) })}</option>
            </select>
          </Labelled>
        </div>
      ) : (
        <p data-no-judge-places="">{t('studio.judges.measure.noPlaces')} <ShellLink href={studioRuntimesPath(orgSlug)} className={LINK}>{t('studio.releases.run.toRuntimes')}</ShellLink></p>
      )}
      <Refused error={error} />
    </SettingsDialog>
  )
}
