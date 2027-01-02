/** Connects a place outside of the network in which code or browsers of the area run, changes how it is connected, and takes it away: the setting `outsidePlaces.<place>` (docs/agents/outside-places.md). */
import { useRef, useState } from 'react'
import { Outside, PLAIN, WhereKey } from '../../files/reader/WhereKey.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { type SettingButtonProps, useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { MayCome } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { missingIn, MOST_AT_ONCE, type PlaceDraft, placeDraft, type PlaceField, placeValue, USES } from '../place-draft.ts'
import type { Place, Where } from '../where.ts'
import { TryPlace } from './TryPlace.tsx'

/** The name that `boxes template` gives when nobody says another one. */
const USUAL_TEMPLATE = 'nexgile-agent-box'
const WRONG = '[aria-invalid="true"]:is(input, select)'

export interface PlaceButtonsProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<Where>
  place: Place
}
type ButtonProps = Omit<PlaceButtonsProps, 'me'> & { forSending: SettingButtonProps }

export function PlaceButtons({ me, ...props }: PlaceButtonsProps) {
  const { t } = useTexts()
  const { area, known, place } = props
  const { known: list, settings, shared } = useSettings(area, me, () => void known.refresh())
  if (!list.data) return <MayCome known={list} />
  const name = `outsidePlaces.${place.id}`
  const setting = settings.find((one) => one.name === name) ?? { name, value: null, from: 'nothing', file: null, may: 'free', second: 'looser', forRuns: 'at_once', change: null, problem: null }
  if (setting.may === 'locked') return <p className="text-secondary">{t('reads.service.locked')}</p>
  const forSending: SettingButtonProps = { ...shared, setting }
  return (
    <div className="space-y-2">
      {shared.proposals.some((one) => one.name === name) && <p id={waitsId(name)}>{t('changes.waits')}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {place.forbiddenBy === null && <Connect {...props} forSending={forSending} />}
        {place.now && <TakeAway {...props} forSending={forSending} />}
        {place.now === null && <p className="min-w-0 flex-1 basis-48 text-secondary">{t('places.reason')}</p>}
      </div>
    </div>
  )
}

function Connect({ area, known, place, forSending }: ButtonProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const sending = useSending(forSending)
  const box = useRef<HTMLDivElement>(null)
  /** When the dialog opened: when no answer came, the page knows of the connection before the dialog does. */
  const wasThere = useRef(false)
  const focusOn = useFocusAfterDrawing()
  const [draft, setDraft] = useState<PlaceDraft>(() => placeDraft(place))
  const [wrong, setWrong] = useState<ReturnType<typeof missingIn>>(new Map())
  const { title, runs, now } = place
  const set = (next: Partial<PlaceDraft>, ...healed: PlaceField[]): void => {
    setDraft({ ...draft, ...next })
    setWrong(new Map([...wrong].filter(([field]) => !healed.includes(field))))
  }
  const say = (field: PlaceField): string | null => {
    const key = wrong.get(field)
    return key ? t(key, { most: MOST_AT_ONCE, service: title }) : null
  }
  /** Nothing of the area goes there in a trial, so it needs no yes. */
  const isReady = (isTrial = false): boolean => {
    const missing = missingIn(place, draft)
    if (isTrial) missing.delete('agreed')
    setWrong(missing)
    if (missing.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>(WRONG))
    return missing.size === 0
  }
  return (
    <ReasonDialog
      label={t(now ? 'places.change' : 'places.use', { service: title })}
      confirmLook="main"
      offBecause={sending.offBecause}
      title={t(now ? 'places.change.title' : 'places.use.title', { service: title })}
      confirm={t(now ? 'changes.change.now' : 'places.use.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        // what somebody has filled in before stays, except the yes, as long as it is about the same connection
        setDraft({ ...(sending.isNew ? placeDraft(place) : draft), isAgreed: false })
        setWrong(new Map())
        wasThere.current = now !== null
        sending.open()
      }}
      isReady={() => isReady()}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area: area.id, name: forSending.setting.name }, body: { value: placeValue(place, draft), replaces, reason, ...sending.knows } }))}
      failed={sending.failed}
      refresh={forSending.refresh}
      at={forSending.at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() || wasThere.current ? sending.said() : t('places.use.said', { service: title }))}
      onDone={forSending.refresh}
    >
      <div ref={box} className="space-y-4">
        <p className="text-label">{t(`places.use.what.${runs}`, { service: title })}</p>
        <p className="text-label text-secondary">{t('places.madeUp')}</p>
        <Fields area={area} place={place} draft={draft} set={set} say={say} />
        <TryPlace area={area} known={known} place={place} settings={() => (isReady(true) ? placeValue(place, draft) : null)} />
        <Tick field="agreed" label={t(`places.yes.${runs}`, { service: title })} error={say('agreed')} isOn={draft.isAgreed} set={(isAgreed) => set({ isAgreed }, 'agreed')} />
      </div>
    </ReasonDialog>
  )
}

interface FieldsProps {
  area: AreaOfMe
  place: Place
  draft: PlaceDraft
  set(next: Partial<PlaceDraft>, ...healed: PlaceField[]): void
  say(field: PlaceField): string | null
}

function Fields({ area, place, draft, set, say }: FieldsProps) {
  const { t } = useTexts()
  const { id, title, runs, address, keyAt, pricesAt, regions } = place
  return (
    <>
      <WhereKey area={area} draft={draft} set={(next) => set(next, 'key')} error={say('key')} keyAt={keyAt} keyForm={null} />
      {id === 'e2b' && (
        <Field field="template" label={t('places.template')} hint={t('places.template.hint')} error={say('template')}>
          {(shared) => <input {...shared} {...PLAIN} value={draft.template} maxLength={200} aria-required placeholder={USUAL_TEMPLATE} onChange={(event) => set({ template: event.target.value }, 'template')} />}
        </Field>
      )}
      {regions.length > 0 && (
        <Field field="region" label={t('places.region')} hint={t('places.region.hint')} error={say('region')}>
          {(shared) => (
            <select {...shared} value={draft.region} aria-required onChange={(event) => set({ region: event.target.value }, 'region')}>
              <option value="">{t('places.region.choose')}</option>
              {regions.map((one) => (
                <option key={one} value={one}>
                  {one}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <Field field="uses" label={t('places.uses')} error={null}>
        {(shared) => (
          <select {...shared} value={draft.uses} onChange={(event) => set({ uses: event.target.value as PlaceDraft['uses'] })}>
            {USES.map((one) => (
              <option key={one} value={one}>
                {t(`places.uses.${one}.${runs}`, { service: title })}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div>
        <Field field="atOnce" label={t(`places.atOnce.${runs}`)} hint={t('places.atOnce.hint')} error={say('atOnce')}>
          {(shared) => <input {...shared} inputMode="numeric" autoComplete="off" maxLength={3} aria-required value={draft.atOnce} onChange={(event) => set({ atOnce: event.target.value }, 'atOnce')} />}
        </Field>
        <Outside href={pricesAt}>{t('places.prices')}</Outside>
      </div>
      {id === 'browserbase' && (
        <Field field="project" label={t('places.project')} hint={t('places.project.hint')} error={null}>
          {(shared) => <input {...shared} {...PLAIN} value={draft.project} maxLength={100} onChange={(event) => set({ project: event.target.value })} />}
        </Field>
      )}
      <Field field="address" label={t('memoryService.address.other')} hint={t('places.address.hint', { address })} error={null}>
        {(shared) => <input {...shared} {...PLAIN} value={draft.address} maxLength={2000} inputMode="url" onChange={(event) => set({ address: event.target.value })} />}
      </Field>
    </>
  )
}

function TakeAway({ area, place: { id, title, runs }, forSending }: ButtonProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const sending = useSending(forSending)
  return (
    <ReasonDialog
      label={t('places.takeAway', { service: title })}
      confirmLook="danger"
      offBecause={sending.offBecause}
      title={t('places.takeAway.title', { service: title })}
      confirm={t('places.takeAway.now')}
      reasonLabel={t('changes.reason')}
      onOpen={sending.open}
      send={(reason) => sending.send((replaces) => client('settings.back', { params: { area: area.id, name: forSending.setting.name }, body: { to: 0, replaces, reason } }))}
      failed={sending.failed}
      refresh={forSending.refresh}
      at={forSending.at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() ? sending.said() : t('places.takeAway.said', { service: title }))}
      onDone={forSending.refresh}
      goesAway={() => document.querySelector<HTMLElement>(`[data-connect="${id}"] button`)}
    >
      <p className="text-label">{t(`places.takeAway.what.${runs}`, { service: title })}</p>
    </ReasonDialog>
  )
}
