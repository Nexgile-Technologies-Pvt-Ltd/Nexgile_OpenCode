/** Making, renaming, moving and closing a unit (ORG-3, docs/agents/units.md). Before a unit moves or closes, the dialog says what changes and for whom. */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_UNIT_LIMITS as L, type StudioUnit, type StudioUnitClose, type StudioUnitDetail, type StudioUnitHas, type StudioUnitList } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { LoadingRows } from '../../shell/LoadingState'
import type { Press } from '../meanwhile'
import { isRefused, useOnce } from '../once'
import { nameOf } from '../project/name'
import { FIELD, LABEL, useStep } from '../release/parts'
import { useSeen } from '../seen'
import { untilGoneIfLost } from '../studio-errors'
import { useUnsentText } from '../unsent'
import { Refused } from './parts'
import { Sight, someWords } from './Sight'
import { placeOf } from './store'
import { inARow, treeOf, unitProblem, wayTo, wayWords, type UnitId } from './unit-words'

const COMPANY = 'company'

export interface PlaceChoice {
  id: UnitId
  /** The way to it: "Europe / Finance". */
  name: string
}

/** The places that somebody can choose, the whole organisation first and the units as they stand in the tree. */
export function placesOf(units: readonly StudioUnit[], orgName: string, { company, fits }: { company: boolean; fits(unit: StudioUnit, level: number): boolean }): PlaceChoice[] {
  const theirs = inARow(treeOf(units)).filter(({ unit, level }) => fits(unit, level)).map(({ unit }) => ({ id: unit.id, name: wayWords(units, unit.id) }))
  return company ? [{ id: null, name: written(orgName) }, ...theirs] : theirs
}

/** `undefined`: nothing is chosen yet. */
export function PlaceSelect({ label, hint, places, value, onChange, disabled, name, isMissing = false }: { label: string; hint?: string; places: readonly PlaceChoice[]; value: UnitId | undefined; onChange(to: UnitId): void; disabled: boolean; name: string; isMissing?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <select
        id={id} value={value === undefined ? '' : placeOf(value)} disabled={disabled} aria-invalid={isMissing || undefined} aria-describedby={[hint && `${id}-hint`, isMissing && `${id}-missing`].filter(Boolean).join(' ') || undefined}
        onChange={(event) => onChange(event.target.value === COMPANY ? null : event.target.value)} className={`${FIELD} h-10 w-full`} {...{ [`data-unit-select-${name}`]: '' }}
      >
        {value === undefined && <option value="" disabled>{t('studio.unit.choose')}</option>}
        {places.map((place) => <option key={placeOf(place.id)} value={placeOf(place.id)}>{place.name}</option>)}
      </select>
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
      {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive" data-unit-select-missing="">{t('studio.unit.chooseMissing')}</p>}
    </div>
  )
}

interface DialogProps {
  client: StudioClient
  orgId: string
  onClose(): void
}

const newWords = (orgId: string) => `unit.new.${orgId}`

/** `at`: the unit that is open, below which the new one stands if the person may say so. */
export function NewUnitDialog({ client, orgId, orgName, list, at, onClose, onMade }: DialogProps & { orgName: string; list: StudioUnitList; at: UnitId; onMade(unit: StudioUnitDetail): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useUnsentText(newWords(orgId))
  const places = placesOf(list.units, orgName, { company: list.runsAll, fits: ({ runs }, level) => runs === 'all' && level < L.levels })
  const [parentId, setParentId] = useState<UnitId | undefined>(() => (places.some((place) => place.id === at) ? at : places[0]?.id))
  const [isMissing, setIsMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, unitProblem)
  const close = () => { setName(''); onClose() }
  const send = () => {
    const body = { name: nameOf(name), parentId: parentId ?? null }
    setIsMissing(body.name === '')
    if (body.name === '') return field.current?.focus()
    void run('new', async () => {
      const made = await once(body, (idempotencyKey) => client.call('studio.units.create', { params: { orgId }, body }, { idempotencyKey }))
      setName('')
      onMade(made)
    })
  }
  return (
    <SettingsDialog
      name="studio-unit-new" title={t('studio.unit.new.title')} wide busy={busy !== null} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-unit-make="">{t('studio.unit.new.make')}</PrimaryButton></>}
    >
      <TextField
        ref={field} id={`${id}-name`} label={t('studio.unit.name')} hint={t('studio.unit.new.hint')} value={name} maxLength={L.name} dir="auto" autoFocus autoComplete="off" disabled={busy !== null} error={isMissing ? t('studio.unit.nameMissing') : null}
        onChange={(event) => { setName(event.target.value); setIsMissing(false) }} data-unit-name=""
      />
      <PlaceSelect name="below" label={t('studio.unit.new.below')} hint={t('studio.unit.new.belowHint')} places={places} value={parentId} onChange={setParentId} disabled={busy !== null} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

/**
 * For a change of one thing of the unit that got no answer. The page reads the unit again then, and when it says what was asked for, it is done.
 * `now`: what the page says at the moment.
 */
function useLost<T>(now: T, isBusy: boolean, onDone: () => void): <R>(wanted: T, answer: Promise<R>) => Promise<R> {
  const [lost, setLost] = useState<{ wanted: T; saw: T } | null>(null)
  const isSo = lost !== null && now === lost.wanted && now !== lost.saw
  useEffect(() => {
    if (isSo && !isBusy) onDone()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page has read it
  }, [isSo, isBusy])
  return (wanted, answer) => {
    setLost(null)
    return answer.catch((error: unknown) => {
      if (!isRefused(error)) setLost({ wanted, saw: now })
      throw error
    })
  }
}

export function RenameUnitDialog({ client, orgId, unit, onClose, onDone, onRefused }: DialogProps & { unit: StudioUnit; onDone(): void; onRefused(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useUnsentText(`unit.name.${unit.id}`, unit.name)
  const [isMissing, setIsMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const [seen, orTold] = useSeen(unit, (one) => one.name)
  const { busy, error, run } = useStep(onRefused, unitProblem)
  const close = () => { setName(unit.name); onClose() }
  const isSo = useLost(unit.name, busy !== null, () => { setName(unit.name); onDone() })
  const send = () => {
    const wanted = nameOf(name)
    setIsMissing(wanted === '')
    if (wanted === '') return field.current?.focus()
    void run('rename', async () => {
      await isSo(wanted, orTold(client.call('studio.units.rename', { params: { orgId, unitId: unit.id }, body: { name: wanted, was: seen.name } })))
      setName(unit.name)
      onDone()
    })
  }
  return (
    <SettingsDialog
      name="studio-unit-rename" title={t('studio.unit.rename.title', { name: written(unit.name) })} wide busy={busy !== null} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t('studio.unit.save')}</PrimaryButton></>}
    >
      <TextField
        ref={field} id={`${id}-name`} label={t('studio.unit.name')} value={name} maxLength={L.name} dir="auto" autoFocus autoComplete="off" disabled={busy !== null} error={isMissing ? t('studio.unit.nameMissing') : null}
        onChange={(event) => { setName(event.target.value); setIsMissing(false) }} data-unit-name=""
      />
      <Refused error={error} />
    </SettingsDialog>
  )
}

/** "38 projects, 2 Runtimes and 1 shared text". Empty: nothing. */
export function useHasWords(): (has: StudioUnitHas) => string {
  const { t } = useTranslation()
  return useCallback(({ units, projects, runtimes, texts, storeEntries }) => {
    const words = [['units', units], ['projects', projects], ['runtimes', runtimes], ['texts', texts], ['entries', storeEntries]] as const
    return formatList(words.filter(([, count]) => count > 0).map(([what, count]) => t(`studio.unit.has.${what}`, { count, number: formatNumber(count) })))
  }, [t])
}

/** What changes, as the service says it. The words before it stay while the next answer is on its way. */
export function Changes({ reading, error, onRetry, children }: { reading: boolean; error: unknown; onRetry(): void; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('studio.unit.changes')} aria-busy={reading || undefined} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken px-3 py-2.5 text-label-sm" data-unit-changes={children ? '' : undefined}>
      <h3 className="font-semibold">{t('studio.unit.changes')}</h3>
      {error !== null ? <Problem error={error} reading={reading} onRetry={onRetry} /> : children || <LoadingRows label={t('studio.unit.reading')} />}
    </section>
  )
}

/** The levels of a unit with those below it: 1 when nothing is. */
const levelsOf = (units: readonly StudioUnit[], id: string): number => 1 + Math.max(0, ...units.filter(({ parentId }) => parentId === id).map((unit) => levelsOf(units, unit.id)))

export function MoveUnitDialog({ client, orgId, orgName, list, unit, onClose, onDone, onRefused }: DialogProps & { orgName: string; list: StudioUnitList; unit: StudioUnit; onDone(): void; onRefused(): void }) {
  const { t } = useTranslation()
  const hasWords = useHasWords()
  const { units, runsAll } = list
  const levels = levelsOf(units, unit.id)
  const places = placesOf(units, orgName, {
    company: runsAll && unit.parentId !== null,
    fits: ({ id, runs }, level) => runs === 'all' && id !== unit.parentId && level + levels <= L.levels && !wayTo(units, id).some((above) => above.id === unit.id),
  })
  const [to, setTo] = useState<UnitId | undefined>(undefined)
  const [isMissing, setIsMissing] = useState(false)
  const once = useOnce()
  const [{ parentId: from }, orTold] = useSeen(unit, (one) => one.parentId)
  const { busy, error, run } = useStep(onRefused, unitProblem)
  const isSo = useLost(unit.parentId, busy !== null, onDone)
  // from another place other people lose sight of it, so it is asked for again once the person was told that it stands elsewhere
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `from`
  const look = useCallback((signal: AbortSignal) => client.call('studio.units.lookAtMove', { params: { orgId, unitId: unit.id }, query: { to: placeOf(to ?? null) } }, { signal }), [client, orgId, unit.id, from, to])
  const { value, error: unread, reading, again } = useRead(to === undefined ? null : look)
  const name = written(unit.name)
  const send = () => {
    setIsMissing(to === undefined)
    if (to === undefined || value === null) return
    const body = { to, was: from }
    void run('move', async () => {
      await isSo(to, orTold(once(body, (idempotencyKey) => client.call('studio.units.move', { params: { orgId, unitId: unit.id }, body }, { idempotencyKey }))))
      onDone()
    })
  }
  const with_ = value && hasWords(value.has)
  return (
    <SettingsDialog
      name="studio-unit-move" title={t('studio.unit.move.title', { name })} description={<p>{t('studio.unit.move.text')}</p>} wide="lg" busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>{places.length > 0 && <PrimaryButton type="submit" disabled={busy !== null || (to !== undefined && value === null)} data-unit-move-send="">{t('studio.unit.move.button')}</PrimaryButton>}</>}
    >
      {places.length === 0 ? <p data-unit-move-nowhere="">{t('studio.unit.move.nowhere')}</p> : (
        <PlaceSelect name="to" label={t('studio.unit.move.to')} places={places} value={to} onChange={(next) => { setTo(next); setIsMissing(false) }} disabled={busy !== null} isMissing={isMissing} />
      )}
      {to !== undefined && (
        <Changes reading={reading} error={unread} onRetry={again}>
          {value && (
            <>
              <p className="wrap-anywhere">{with_ ? t('studio.unit.move.with', { name, what: with_ }) : t('studio.unit.move.alone', { name })}</p>
              {value.unseen > 0 && <p data-unit-unseen={value.unseen}>{t('studio.unit.unseen', { count: value.unseen, number: formatNumber(value.unseen) })}</p>}
              <Sight sight={value.sight} />
              <p>{t('studio.unit.move.rules')}</p>
            </>
          )}
        </Changes>
      )}
      <Refused error={error} />
    </SettingsDialog>
  )
}

/** Its projects go one level higher or are deleted. Everything else of it, and the units below, go one level higher. */
export function CloseUnitDialog({ client, orgId, orgName, list, unit, onClose, onDone, onRefused }: DialogProps & { orgName: string; list: StudioUnitList; unit: StudioUnit; onDone(go: Press['go']): void; onRefused(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const hasWords = useHasWords()
  const [projects, setProjects] = useState<StudioUnitClose['projects']>('up')
  const once = useOnce()
  const look = useCallback((signal: AbortSignal) => client.call('studio.units.lookAtClose', { params: { orgId, unitId: unit.id } }, { signal }), [client, orgId, unit.id])
  const { value, error: unread, reading, again } = useRead(look)
  const { busy, error, run } = useStep(() => { onRefused(); again() }, unitProblem)
  const name = written(unit.name)
  const above = unit.parentId === null ? written(orgName) : written(list.units.find((one) => one.id === unit.parentId)?.name ?? '')
  const inIt = value ? value.has.projects + value.unseen : 0
  const others = value && hasWords({ ...value.has, projects: 0 })
  /** Projects that the person can delete here. */
  const deletable = value ? value.has.projects - value.stay.total : 0
  const isDeleting = projects === 'delete' && deletable > 0
  const Button = isDeleting ? DangerButton : PrimaryButton
  return (
    <SettingsDialog
      name="studio-unit-close" title={t('studio.unit.close.title', { name })} description={<p>{t('studio.unit.close.text', { above })}</p>} wide="lg" busy={busy !== null} onClose={onClose}
      onSubmit={() => {
        if (!value) return
        const body: StudioUnitClose = { projects: isDeleting ? 'delete' : 'up', saw: inIt }
        void run('close', async ({ go }) => {
          await untilGoneIfLost(once(body, (idempotencyKey) => client.call('studio.units.close', { params: { orgId, unitId: unit.id }, body }, { idempotencyKey })), () => client.call('studio.units.get', { params: { orgId, unitId: unit.id } }))
          onDone(go)
        })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><Button type="submit" disabled={busy !== null || value === null} data-unit-close-send="">{t(isDeleting ? 'studio.unit.close.buttonDelete' : 'studio.unit.close.button')}</Button></>}
    >
      {inIt > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy !== null}>
          <legend className={`${LABEL} mb-1.5`}>{t('studio.unit.close.projects', { count: inIt, number: formatNumber(inIt) })}</legend>
          {(['up', 'delete'] as const).map((one) => (
            <label key={one} className="flex min-h-10 min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-label-sm hover:bg-fill-hover has-checked:border-accent has-checked:bg-fill-selected has-focus-visible:ring-2 has-focus-visible:ring-accent has-disabled:cursor-not-allowed has-disabled:opacity-60">
              <input type="radio" name={`${id}-projects`} value={one} checked={projects === one} disabled={one === 'delete' && deletable === 0} onChange={() => setProjects(one)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" />
              <span className="min-w-0 wrap-anywhere">{one === 'up' ? t('studio.unit.close.up', { above }) : deletable === 0 ? t('studio.unit.close.noneToDelete') : t('studio.unit.close.delete', { count: deletable, number: formatNumber(deletable) })}</span>
            </label>
          ))}
        </fieldset>
      )}
      <Changes reading={reading} error={unread} onRetry={again}>
        {value && (
          <>
            {others ? <p className="wrap-anywhere">{t('studio.unit.close.others', { what: others, above })}</p> : inIt === 0 && <p>{t('studio.unit.close.empty')}</p>}
            {isDeleting && value.stay.total > 0 && <p className="wrap-anywhere" data-unit-stay={value.stay.total}>{t('studio.unit.close.stay', { count: value.stay.total, number: formatNumber(value.stay.total) })} <span dir="auto" className="text-secondary">{someWords(t, value.stay)}</span></p>}
            {value.unseen > 0 && <p data-unit-unseen={value.unseen}>{t('studio.unit.close.unseen', { count: value.unseen, number: formatNumber(value.unseen) })}</p>}
            <Sight sight={value.sight} />
            {value.chats > 0 && <p data-unit-chats={value.chats}>{t('studio.unit.close.chats', { count: value.chats, number: formatNumber(value.chats) })}</p>}
            <p>{t('studio.unit.close.people')}</p>
          </>
        )}
      </Changes>
      <Refused error={error} />
    </SettingsDialog>
  )
}
