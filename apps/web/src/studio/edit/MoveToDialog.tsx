/** Another place for a step, chosen from all that there are. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Picture, PictureStep } from '@nexgile/agent-picture'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { Context } from '../canvas/facts'
import { PANEL_LABEL } from './panel'
import { PlaceChoice } from './NewStepPanel'
import { placesFor, type StepPlace } from './places'

/** `problem`: why the step cannot stand where the person wanted it. */
export function MoveToDialog({ context, picture, step, problem, onMove, onClose }: { context: Context; picture: Picture; step: PictureStep; problem: string | null; onMove(place: StepPlace): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const places = placesFor(picture, step)
  const [key, setKey] = useState(places[0]?.key ?? '')
  const chosen = places.find((place) => place.key === key) ?? places[0]
  return (
    <SettingsDialog
      name="move-step" title={t('studio.edit.move.title', { title: step.title || t('studio.canvas.noTitle') })} onClose={onClose} onSubmit={() => { if (chosen) onMove(chosen) }}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!chosen}>{t('studio.edit.move.go')}</PrimaryButton>
        </>
      }
    >
      {chosen
        ? (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={id} className={PANEL_LABEL}>{t('studio.edit.move.where')}</label>
              <PlaceChoice id={id} context={context} picture={picture} places={places} value={chosen.key} onChange={setKey} />
            </div>
          )
        : <p>{t('studio.edit.move.nowhere')}</p>}
      <p role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden" data-move-problem="">{problem ?? ''}</p>
    </SettingsDialog>
  )
}
