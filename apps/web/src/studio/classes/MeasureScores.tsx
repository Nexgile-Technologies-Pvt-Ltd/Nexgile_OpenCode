/** Lets the model of a step say how sure it is of the marked cases (FLW-6): in which area of which Runtime. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ClassifyStep } from '@nexgile/agent-spec/schema'
import { digestOfClasses } from '@nexgile/agent-spec/scores'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioClassMeasurement, StudioClassPlace } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { reasonOf } from '../../shell/errors'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { Refused } from '../judges/parts'
import { canAsk, PlaceField, placeOf } from '../judges/PlaceField'
import { useOnce } from '../once'
import { studioRuntimesPath } from '../paths'
import { useStep } from '../release/parts'
import type { StepName } from './steps'
import { classesProblem } from './words'

interface MeasureScoresProps {
  client: StudioClient
  params: { orgId: string; projectId: string } & StepName
  orgSlug: string
  step: ClassifyStep
  places: readonly StudioClassPlace[]
  last: StudioClassMeasurement | null
  /** With a mark. */
  cases: number
  onStarted(): void
  /** The project has a newer version than this page. */
  onStale(): void
  onClose(): void
}

export function MeasureScores({ client, params, orgSlug, step, places, last, cases, onStarted, onStale, onClose }: MeasureScoresProps) {
  const { t } = useTranslation()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, classesProblem)
  const [chosen, setChosen] = useState<string | null>(null)
  const place = placeOf(places, chosen, last)
  const hasModel = !place?.roles || place.roles.includes(step.model)
  const start = () => {
    if (!place) return
    void run('measure', async () => {
      const body = { of: digestOfClasses(step), runtimeId: place.runtimeId, area: place.area }
      try {
        await once(body, (idempotencyKey) => client.call('studio.classes.measure', { params, body }, { idempotencyKey }))
      } catch (caught) {
        if (reasonOf(caught) === 'newer_version') onStale()
        throw caught
      }
      onStarted()
    })
  }
  return (
    <SettingsDialog
      name="measure-scores" wide title={t('studio.classes.measure.title', { title: written(step.title) })} busy={busy !== null} onClose={onClose} onSubmit={start}
      description={<p>{t('studio.classes.measure.about', { count: cases, number: formatNumber(cases) })} {step.votes === undefined ? t('studio.classes.measure.votesUsual') : t('studio.classes.measure.votes', { count: step.votes, number: formatNumber(step.votes) })}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          {place && <PrimaryButton type="submit" disabled={busy !== null || !canAsk(place) || !hasModel} data-start-measuring="">{t(busy ? 'studio.judges.measure.starting' : 'studio.judges.measure.start')}</PrimaryButton>}
        </>
      }
    >
      {place ? (
        <div className="flex min-w-0 flex-col gap-3">
          <PlaceField places={places} place={place} disabled={busy !== null} onChoose={setChosen} tooOld={t('studio.classes.refused.runtimeTooOld')} />
          {canAsk(place) && !hasModel && <p className="text-label-sm" data-no-model={step.model}>{t('studio.classes.refused.modelUnknown', { role: step.model })}</p>}
        </div>
      ) : (
        <p data-no-class-places="">{t('studio.classes.measure.noPlaces', { role: step.model })} <ShellLink href={studioRuntimesPath(orgSlug)} className={LINK}>{t('studio.releases.run.toRuntimes')}</ShellLink></p>
      )}
      <Refused error={error} problemOf={classesProblem} />
    </SettingsDialog>
  )
}
