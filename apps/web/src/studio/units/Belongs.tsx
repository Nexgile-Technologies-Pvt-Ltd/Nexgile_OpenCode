/**
 * To which unit something belongs (ORG-3, docs/agents/units.md): a line with the way to change it, and a field for something new. In an
 * organisation without units neither shows anything.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Building2 } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { studioRightHolds, type StudioProjectRight, type StudioUnitList, type StudioUnitOfProject, type StudioUnitOfThing } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg, useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { FieldMissing } from '../changes/parts'
import { useKeptAnswer, useRead, type Answer } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useStep } from '../release/parts'
import { useSeen } from '../seen'
import { Refused, useHasUnits } from './parts'
import { Sight } from './Sight'
import { askList, placeOf } from './store'
import { Changes, PlaceSelect, placesOf } from './unit-dialogs'
import { areApart, mayPutInto, placeOfNew, unitProblem, type UnitId } from './unit-words'

/**
 * The units that the person sees. `value` is null: not read yet, they could not be read, there is none, or units are switched off. A page that leaves something out
 * without them says why (`error`), or nobody knows that there is more.
 */
export function useUnitsAnswer(client: StudioClient): Answer<StudioUnitList> {
  const orgId = useOptionalCurrentOrg()?.orgId ?? ''
  const isOn = useHasUnits()
  const read = useCallback(() => askList(client, orgId), [client, orgId])
  const answer = useRead(isOn ? read : null)
  // While they are read again, why they are missing stays
  const { error } = useKeptAnswer(answer)
  const { value, reading, again } = answer
  return { value: value && value.units.length > 0 ? value : null, error, reading, again }
}

export const useUnits = (client: StudioClient): StudioUnitList | null => useUnitsAnswer(client).value


/** Tells of a Runtime whether it belongs to another unit than this thing, so that nothing of it can run there. */
export function useIsApart(client: StudioClient, unit: Pick<StudioUnitOfProject, 'id'> | undefined): (runtime: { unit?: StudioUnitOfThing }) => boolean {
  const units = useUnits(client)?.units
  const id = unit?.id ?? null
  return useCallback((runtime) => units !== undefined && areApart(units, id, runtime.unit?.id ?? null), [units, id])
}

/** Whether the person has this right on a Runtime, a text or an entry of the app store. What belongs to the whole organisation: the role alone says it. */
export const mayOnThing = ({ unit }: { unit?: StudioUnitOfThing }, right: StudioProjectRight): boolean => !unit || studioRightHolds(unit.may, right)

export type PlacedWhat = 'project' | 'runtime' | 'text' | 'skill' | 'entry'

/** Puts it into another unit. */
const PUT = {
  project: (client: StudioClient, orgId: string, id: string, body: { unitId: UnitId; was: UnitId }) => client.call('studio.units.placeProject', { params: { orgId, projectId: id }, body }),
  runtime: (client: StudioClient, orgId: string, id: string, body: { unitId: UnitId; was: UnitId }) => client.call('studio.units.placeRuntime', { params: { orgId, runtimeId: id }, body }),
  text: (client: StudioClient, orgId: string, id: string, body: { unitId: UnitId; was: UnitId }) => client.call('studio.units.placeText', { params: { orgId, textId: id }, body }),
  skill: (client: StudioClient, orgId: string, id: string, body: { unitId: UnitId; was: UnitId }) => client.call('studio.units.placeText', { params: { orgId, textId: id }, body }),
  entry: (client: StudioClient, orgId: string, id: string, body: { unitId: UnitId; was: UnitId }) => client.call('studio.units.placeEntry', { params: { orgId, entryId: id }, body }),
} as const

export interface BelongsProps {
  client: StudioClient
  what: PlacedWhat
  id: string
  name: string
  unit: StudioUnitOfProject | undefined
  /** Whether the person may put it elsewhere: their role, and their right on it. */
  mayPlace: boolean
  /** Only some people see it, wherever it belongs. */
  isShut?: boolean
  onPlaced(): void
}

export function PlaceDialog({ client, list, what, id, name, unit, isShut = false, onClose, onRefused, onPlaced }: Omit<BelongsProps, 'mayPlace'> & { list: StudioUnitList; onClose(): void; /** Reads it again. */ onRefused?(): void }) {
  const { t } = useTranslation()
  const { orgId, name: orgName } = useCurrentOrg()
  const [was, orTold] = useSeen(unit?.id ?? null, String)
  const theirs = new Set(mayPutInto(list.units).map((one) => one.id))
  const places = placesOf(list.units, orgName, { company: was !== null, fits: (one) => one.id !== was && theirs.has(one.id) })
  const [to, setTo] = useState<UnitId | undefined>(undefined)
  const [isMissing, setIsMissing] = useState(false)
  const { busy, error, run } = useStep(onRefused, unitProblem)
  const look = useCallback((signal: AbortSignal) => client.call('studio.units.sight', { params: { orgId }, query: { from: placeOf(was), to: placeOf(to ?? null) } }, { signal }), [client, orgId, was, to])
  const { value, error: unread, reading, again } = useRead(to === undefined || isShut ? null : look)
  return (
    <SettingsDialog
      name="studio-unit-place" title={t('studio.unit.place.title', { name: written(name) })} description={<p>{t(`studio.unit.place.text.${what}`)}</p>} wide="lg" busy={busy !== null} onClose={onClose}
      onSubmit={() => {
        setIsMissing(to === undefined)
        if (to === undefined || (!isShut && value === null)) return
        void run('place', async () => {
          await orTold<unknown>(PUT[what](client, orgId, id, { unitId: to, was }))
          onPlaced()
        })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>{places.length > 0 && <PrimaryButton type="submit" disabled={busy !== null || (to !== undefined && !isShut && value === null)} data-unit-place-send="">{t('studio.unit.move.button')}</PrimaryButton>}</>}
    >
      {places.length === 0 ? <p>{t('studio.unit.place.nowhere')}</p> : <PlaceSelect name="place" label={t('studio.unit.move.to')} places={places} value={to} onChange={(next) => { setTo(next); setIsMissing(false) }} disabled={busy !== null} isMissing={isMissing} />}
      {to !== undefined && (
        <Changes reading={reading} error={unread} onRetry={again}>
          {isShut ? <p>{t('studio.unit.place.shut')}</p> : value && <Sight sight={value} />}
        </Changes>
      )}
      <Refused error={error} />
    </SettingsDialog>
  )
}

/** "Belongs to Europe", with the button to move it. */
export function Belongs({ mayPlace, ...props }: BelongsProps) {
  const { t } = useTranslation()
  const orgName = useOptionalCurrentOrg()?.name ?? ''
  const { client, unit, onPlaced } = props
  const isOn = useHasUnits()
  const units = useUnitsAnswer(client)
  const { value: list, error, reading, again } = units
  const [isMoving, setIsMoving] = useState(false)
  if (!isOn || (!list && !unit && error === null)) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label-sm" data-belongs={unit?.id ?? 'company'}>
      <Building2 aria-hidden="true" className="size-4 shrink-0 text-accent" />
      <p className="min-w-0 wrap-anywhere">{unit ? (unit.name === null ? t('studio.unit.belongs.other') : t('studio.unit.belongs.to', { name: written(unit.name) })) : t('studio.unit.belongs.to', { name: written(orgName) })}</p>
      {(list || error !== null) && mayPlace && <SecondaryButton onClick={() => { setIsMoving(true); if (!list) again() }} disabled={!list && reading} className="h-8 px-3 text-label-sm max-md:h-11" data-unit-place="">{t('studio.unit.belongs.move')}</SecondaryButton>}
      {isMoving && list && <PlaceDialog {...props} list={list} onClose={() => setIsMoving(false)} onRefused={onPlaced} onPlaced={() => { setIsMoving(false); onPlaced() }} />}
      {isMoving && !list && <FieldMissing answer={units} label={t('studio.unit.move.to')} />}
    </div>
  )
}

/**
 * Where something new belongs. `undefined` until the person says it: then the service decides, and asks when it cannot. `from`: the unit of that
 * from which it is made.
 */
export const UnitField = ({ client, ...props }: Omit<UnitChoiceProps, 'units'> & { client: StudioClient }) => <UnitChoice {...props} units={useUnitsAnswer(client)} />

interface UnitChoiceProps {
  units: Answer<StudioUnitList>
  value: UnitId | undefined
  onChange(to: UnitId): void
  disabled: boolean
  hint: string
  from?: UnitId | undefined
}
/** The same, for a form that needs the units elsewhere too. */
export function UnitChoice({ units, value, onChange, disabled, hint, from = null }: UnitChoiceProps) {
  const { t } = useTranslation()
  const { name: orgName } = useCurrentOrg()
  const list = units.value
  if (!list) return <FieldMissing answer={units} label={t('studio.unit.belongs.label')} />
  const theirs = new Set(mayPutInto(list.units).map(({ id }) => id))
  const places = placesOf(list.units, orgName, { company: true, fits: ({ id }) => theirs.has(id) })
  const place = value === undefined ? placeOfNew(list, from) : value
  // There is only the organisation, and it goes there by itself
  if (places.length === 1 && value === undefined && place === null) return null
  return <PlaceSelect name="new" label={t('studio.unit.belongs.label')} hint={hint} places={places} value={place} onChange={onChange} disabled={disabled} />
}
