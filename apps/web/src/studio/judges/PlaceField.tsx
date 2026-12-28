/** In which area of which Runtime a model is asked (QUA-1, FLW-6). */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { FIELD, Labelled } from './parts'

export interface Place {
  runtimeId: string
  name: string
  area: string
  isThere: boolean
  isTooOld: boolean
}

const keyOf = ({ runtimeId, area }: Place): string => `${runtimeId} ${area}`
export const canAsk = ({ isThere, isTooOld }: Place): boolean => isThere && !isTooOld

/** The one that the person chose, the one of the last time, or the first one that can be asked. */
export function placeOf<P extends Place>(places: readonly P[], chosen: string | null, last: { runtime: string; area: string } | null): P | undefined {
  return places.find((one) => keyOf(one) === chosen) ?? places.find((one) => canAsk(one) && one.name === last?.runtime && one.area === last.area) ?? places.find(canAsk) ?? places[0]
}

export function PlaceField<P extends Place>({ places, place, disabled, onChoose, tooOld }: { places: readonly P[]; place: P; disabled: boolean; onChoose(key: string): void; /** Said of a program that cannot do it yet. */ tooOld: string }) {
  const { t } = useTranslation()
  const id = useId()
  const nameOf = (one: P) => t(one.isTooOld ? 'studio.judges.measure.placeOld' : one.isThere ? 'studio.releases.run.place' : 'studio.releases.run.placeAway', { runtime: one.name, area: one.area })
  return (
    <>
      <Labelled id={id} label={t('studio.judges.measure.where')} hint={t('studio.judges.measure.whereHint')}>
        <select id={id} aria-describedby={`${id}-hint`} value={keyOf(place)} disabled={disabled} onChange={(event) => onChoose(event.target.value)} className={`${FIELD} select-long-label h-9 w-full truncate`} data-measure-place="">
          {places.map((one) => <option key={keyOf(one)} value={keyOf(one)}>{nameOf(one)}</option>)}
        </select>
      </Labelled>
      {!place.isThere && <p className="text-label-sm">{t('studio.releases.run.away')}</p>}
      {place.isTooOld && <p className="text-label-sm">{tooOld}</p>}
    </>
  )
}
