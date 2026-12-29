/** A new step: what it does, what it is called and where it stands. Everything else is asked in its form. */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SCRIPT_LANGUAGES, STEP_KINDS, type ScriptLanguage, type StepKind } from '@nexgile/agent-spec/schema'
import type { Picture } from '@nexgile/agent-picture'
import { iconOf } from '@nexgile/agent-picture/page'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { dropSecondClick } from '../../settings/components/second-click'
import { KIND_ABOUT, KIND_WORDS, type Context } from '../canvas/facts'
import { FOCUS } from '../changes/parts'
import { CONTROL } from '../form/inputs'
import { Panel, PANEL_LABEL } from './panel'
import { placesIn, placeWords, type StepPlace } from './places'

/** Without breaking spaces, which a list of choices would take away. */
const INDENT = '\u00a0\u00a0\u00a0'

export function PlaceChoice({ id, context, picture, places, value, onChange }: { id: string; context: Context; picture: Picture; places: readonly StepPlace[]; value: string; onChange(key: string): void }) {
  return (
    <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={`${CONTROL} h-9 truncate`} data-choose-place="">
      {places.map((place) => <option key={place.key} value={place.key}>{INDENT.repeat(place.depth)}{placeWords(context, picture, place)}</option>)}
    </select>
  )
}

const CHOICE = 'flex min-w-0 cursor-pointer items-start gap-2 rounded-md border p-2 has-focus-visible:ring-2 has-focus-visible:ring-accent'
const RADIO = 'mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none'

/** The place that is chosen, or the last one when the step beside it went away meanwhile. */
export const placeOfKey = (places: readonly StepPlace[], key: string): StepPlace | undefined => places.find((place) => place.key === key) ?? places.findLast(({ depth }) => depth === 0)

/** `kinds`: what can be chosen here. A package may hold others. `hasOthers`: a step can start a flow of another project. */
export function NewStepPanel({ context, picture, at, disabled, kinds = STEP_KINDS, hasOthers = false, onAdd, onClose }: { context: Context; picture: Picture; at: string; disabled: boolean; kinds?: readonly StepKind[]; hasOthers?: boolean; onAdd(kind: StepKind, title: string, place: StepPlace, language?: ScriptLanguage): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const inWhich = useRef<HTMLInputElement>(null)
  const [kind, setKind] = useState<StepKind | null>(null)
  const [language, setLanguage] = useState<ScriptLanguage | null>(null)
  const [title, setTitle] = useState('')
  const [place, setPlace] = useState(at)
  const [isAsked, setIsAsked] = useState(false)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  const places = placesIn(picture)
  const chosen = placeOfKey(places, place)
  const noLanguage = kind === 'script' && language === null
  const add = (event: FormEvent) => {
    event.preventDefault()
    if (kind === null || title.trim() === '' || !chosen || noLanguage) {
      setIsAsked(true)
      if (kind !== null) (noLanguage ? inWhich : name).current?.focus()
      return
    }
    dropSecondClick(window)
    if (kind === 'script' && language) onAdd(kind, title.trim(), chosen, language)
    else onAdd(kind, title.trim(), chosen)
  }
  const [noKind, noTitle] = [isAsked && kind === null, isAsked && title.trim() === '']
  return (
    <Panel ref={heading} kind={t('studio.edit.newStep.kind')} title={t('studio.edit.newStep.title')} onClose={onClose} data-new-step="">
      <form noValidate onSubmit={add} className="flex min-w-0 flex-col gap-4">
        <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={noKind ? `${id}-no-kind` : undefined}>
          <legend className={`${PANEL_LABEL} mb-1`}>{t('studio.edit.newStep.what')}</legend>
          {kinds.map((one) => {
            const Icon = iconOf(one)
            return (
              <label key={one} className={`${CHOICE} ${kind === one ? 'border-accent bg-fill-selected' : 'border-border hover:bg-fill-hover'}`}>
                <input type="radio" name={`${id}-kind`} value={one} checked={kind === one} onChange={() => setKind(one)} aria-describedby={`${id}-${one}`} className={RADIO} data-new-step-kind={one} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-label-sm font-medium"><Icon aria-hidden="true" className="size-4 shrink-0" />{t(KIND_WORDS[one])}</span>
                  <span id={`${id}-${one}`} className="block text-label-sm text-secondary">{t(one === 'workflow' && hasOthers ? 'studio.canvas.about.anyWorkflow' : KIND_ABOUT[one])}</span>
                </span>
              </label>
            )
          })}
        </fieldset>
        <p id={`${id}-no-kind`} role="alert" className="text-label-sm text-destructive empty:hidden">{noKind ? t('studio.edit.newStep.noKind') : ''}</p>
        {kind === 'script' && (
          <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={isAsked && noLanguage ? `${id}-no-language` : undefined} data-new-script-language="">
            <legend className={`${PANEL_LABEL} mb-1`}>{t('studio.edit.newStep.language')}</legend>
            <div className="flex flex-wrap gap-2">
              {SCRIPT_LANGUAGES.map((one, index) => (
                <label key={one} className={`${CHOICE} min-w-32 flex-1 ${language === one ? 'border-accent bg-fill-selected' : 'border-border hover:bg-fill-hover'}`}>
                  <input ref={index === 0 ? inWhich : undefined} type="radio" name={`${id}-language`} value={one} checked={language === one} onChange={() => setLanguage(one)} className={RADIO} />
                  <span className="text-label-sm font-medium">{t(`studio.form.choice.language_${one}`)}</span>
                </label>
              ))}
            </div>
            <p id={`${id}-no-language`} role="alert" className="text-label-sm text-destructive empty:hidden">{isAsked && noLanguage ? t('studio.edit.newStep.noLanguage') : ''}</p>
          </fieldset>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-title`} className={PANEL_LABEL}>{t('studio.edit.newStep.name')}</label>
          <input ref={name} id={`${id}-title`} dir="auto" value={title} maxLength={200} autoComplete="off" onChange={(event) => setTitle(event.target.value)} aria-invalid={noTitle || undefined} aria-describedby={noTitle ? `${id}-no-title` : undefined} className={`${CONTROL} h-9 ${FOCUS}`} data-new-step-title="" />
          <p id={`${id}-no-title`} role="alert" className="text-label-sm text-destructive empty:hidden">{noTitle ? t('studio.edit.newStep.noName') : ''}</p>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-place`} className={PANEL_LABEL}>{t('studio.edit.newStep.where')}</label>
          <PlaceChoice id={`${id}-place`} context={context} picture={picture} places={places} value={chosen?.key ?? ''} onChange={setPlace} />
        </div>
        <div className="flex flex-wrap gap-2">
          <PrimaryButton type="submit" disabled={disabled} data-add-step="">{t('studio.edit.newStep.add')}</PrimaryButton>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
        </div>
      </form>
    </Panel>
  )
}
