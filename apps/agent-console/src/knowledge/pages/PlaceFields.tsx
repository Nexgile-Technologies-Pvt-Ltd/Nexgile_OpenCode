/** What a place in a document system is for a knowledge base: which one, who may find its documents, its name, and how often it is read (KBS-8). For a new source and for one that is there. */
import { useId, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type ChosenPlace, movedTo, pathText, type Rights, type SystemConnection, type WrittenPlace, type WrongPlace } from '../document-systems.ts'
import { LOOK_MINUTES, sendsNotices } from '../notices.ts'
import { LIMITS } from '../sources.ts'
import { systemCalled } from '../systems.ts'
import type { OfBase } from './BasePage.tsx'
import { PlaceTree } from './PlaceTree.tsx'
import { RepeatsField } from './SourceFields.tsx'

export interface PlaceFieldsProps extends Pick<OfBase, 'area' | 'base'> {
  /** `sharepoint`. */
  system: string
  written: WrittenPlace
  wrong: WrongPlace
  onChange(more: Partial<WrittenPlace>): void
}

const RIGHTS = ['there', 'base'] as const satisfies Rights[]

export function RightsField({ system, written: { rights }, onChange, isOff = false }: PlaceFieldsProps & { isOff?: boolean }) {
  const { t } = useTexts()
  const id = useId()
  const { title, hasRights } = systemCalled(system)
  if (!hasRights) return <Notice title={t('bases.sources.rights.none', { system: title })}>{t('bases.sources.rights.none.more')}</Notice>
  return (
    <Choices field="rights" label={t('bases.sources.rights')} error={null}>
      <div className="space-y-2">
        {RIGHTS.map((one) => (
          <label key={one} className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-rights`} checked={rights === one} disabled={isOff && rights !== one} onChange={() => onChange({ rights: one })} className="mt-0.5 size-4 shrink-0" />
            <span>
              <span className="block font-medium">{t(`bases.sources.rights.${one}`, { system: title })}</span>
              <span className="block text-secondary">{t(`bases.sources.rights.${one}.more`, { system: title })}</span>
            </span>
          </label>
        ))}
      </div>
    </Choices>
  )
}

export function PlaceField({ area, base, system, written, wrong, onChange, isNew = false }: PlaceFieldsProps & { isNew?: boolean }) {
  const { connection, place } = written
  const { voice, texts: { t } } = useConsole()
  const [isOpen, setOpen] = useState(isNew)
  const choose = (chosen: ChosenPlace): void => {
    onChange(movedTo(written, chosen))
    voice.say(`${t('bases.sources.place.chosen')} ${pathText(chosen.names)}`)
  }
  return (
    <div className="space-y-2">
      {isOpen && <PlaceTree area={area.id} base={base.id} connection={connection} system={system} chosen={place} onChoose={choose} />}
      <div data-field={isOpen ? undefined : 'place'} className="flex flex-wrap items-center gap-3 text-label">
        <p className="min-w-0 wrap-anywhere">
          {place === null ? (
            <span className={wrong.place ? 'font-medium text-destructive' : 'text-secondary'}>{t('bases.sources.place.none')}</span>
          ) : (
            <>
              <span className="font-medium">{t('bases.sources.place.chosen')}</span> <bdi>{pathText(place.names)}</bdi>
            </>
          )}
        </p>
        {!isOpen && <Button onClick={() => setOpen(true)}>{t('bases.sources.place.other')}</Button>}
      </div>
    </div>
  )
}

/** Its name and when it is read again. */
export function PlaceMore({ written: { title, repeats }, wrong, onChange, isNew = false }: Pick<PlaceFieldsProps, 'written' | 'wrong' | 'onChange'> & { isNew?: boolean }) {
  const { t } = useTexts()
  return (
    <div className="grid items-start gap-3 sm:grid-cols-2">
      <RepeatsField repeats={repeats} error={wrong.repeats ? t(wrong.repeats) : null} onChange={(next) => onChange({ repeats: next })} />
      <Field field="title" label={t('bases.sources.name')} {...(isNew && { hint: t('bases.sources.name.place') })} error={wrong.title ? t(wrong.title) : null}>
        {(shared) => <input {...shared} value={title} maxLength={LIMITS.title} autoComplete="off" onChange={(event) => onChange({ title: event.target.value })} />}
      </Field>
    </div>
  )
}

/** Whether somebody asks between two readings too (KNW-7). */
export function AtOnceField({ system, written: { atOnce, repeats }, onChange }: Pick<PlaceFieldsProps, 'system' | 'written' | 'onChange'>) {
  const { t } = useTexts()
  const id = useId()
  return (
    <div className="text-label">
      <label className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
        <input type="checkbox" checked={atOnce} aria-describedby={id} onChange={(event) => onChange({ atOnce: event.target.checked })} className="size-4 shrink-0" />
        <span className="font-medium">{t('bases.sources.atOnce')}</span>
      </label>
      <p id={id} className="ms-6 max-w-prose text-secondary">
        {repeats === null ? t('bases.sources.atOnce.never') : t(sendsNotices(system) ? 'bases.sources.atOnce.notices' : 'bases.sources.atOnce.looks', { system: systemCalled(system).title, minutes: LOOK_MINUTES })}
      </p>
    </div>
  )
}

/** Another account for the same system, such as when a new app takes the place of an old one. */
export function ConnectionField({ system, connections, written: { connection }, onChange }: Pick<PlaceFieldsProps, 'system' | 'written' | 'onChange'> & { connections: readonly SystemConnection[] }) {
  const { t } = useTexts()
  const all = [...new Set([connection, ...connections.filter((one) => one.system === system).map((one) => one.connection)])]
  if (all.length < 2) return null
  return (
    <Field field="connection" label={t('bases.sources.account')} hint={t('bases.sources.account.more')} error={null}>
      {(shared) => (
        <select {...shared} value={connection} onChange={(event) => onChange({ connection: event.target.value })}>
          {all.map((name) => (
            <option key={name} value={name}>
              {visible(name)}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}
