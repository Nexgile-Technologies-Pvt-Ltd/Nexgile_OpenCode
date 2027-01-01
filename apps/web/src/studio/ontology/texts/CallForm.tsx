/** The texts of one call, written by a person (TOL-3). It begins with what is proposed, or with what stands there now. What was typed stays through a reload. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { idProblem } from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { STUDIO_TOOL_TEXTS_LIMITS as L, type StudioToolTextsCall, type StudioToolTextsWritten } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useUnsentFields } from '../../unsent'
import { FIELD, LABEL } from '../parts'
import { fieldName, isOfAnswer } from './CallCard'

const FIELD_OF = 'field '
const MORE = 2.5
const LONGEST: Readonly<Record<string, number>> = { name: 64, title: L.title * MORE, when: L.when * MORE, whenNot: L.whenNot * MORE, words: L.word * MORE }
const wordsIn = (text: string): string[] => [...new Set(text.split(/[,;\n]/).map((word) => word.trim()).filter((word) => word !== ''))]
const clean = (text: string): string => withoutStrange(text).trim()

export const unsentTexts = (projectId: string, { kind, id }: Pick<StudioToolTextsCall, 'kind' | 'id'>): string => `tool-texts.${projectId}.${kind}/${id}`

/** What the person wrote, without what stands there already. Null: nothing is new. */
export function writtenIn(call: StudioToolTextsCall, typed: Readonly<Record<string, string>>): StudioToolTextsWritten | null {
  const { now } = call
  const written: StudioToolTextsWritten = {}
  if (typed.name !== undefined && clean(typed.name) !== now.name) written.name = clean(typed.name)
  for (const place of ['title', 'when', 'whenNot'] as const) if (typed[place] !== undefined && clean(typed[place]) !== now[place]) written[place] = clean(typed[place])
  const words = wordsIn(clean(typed.words ?? now.words.join(', ')))
  if (words.join('\n') !== now.words.join('\n')) written.words = words
  const fields = call.fields.flatMap(({ place }) => {
    const text = typed[FIELD_OF + place]
    return text === undefined || clean(text) === (now.fields.find((field) => field.place === place)?.text ?? '') ? [] : [{ place, text: clean(text) }]
  })
  if (fields.length > 0) written.fields = fields
  return Object.keys(written).length === 0 ? null : written
}

/** What the form shows at first: the proposal, and nothing in the place of a text that a person wrote. */
export function firstOf(call: StudioToolTextsCall): Record<string, string> {
  const { now, proposal, fields } = call
  const texts = proposal ?? now
  return {
    name: texts.name, title: texts.title, when: texts.when, whenNot: texts.whenNot, words: texts.words.join(', '),
    ...Object.fromEntries(fields.map(({ place }) => [FIELD_OF + place, texts.fields.find((field) => field.place === place)?.text ?? ''])),
  }
}

export interface CallFormProps {
  call: StudioToolTextsCall
  projectId: string
  busy: boolean
  onTake(written: StudioToolTextsWritten): void
  onClose(): void
}

export function CallForm({ call, projectId, busy, onTake, onClose }: CallFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { fields: typed, type, forget } = useUnsentFields(unsentTexts(projectId, call), firstOf(call))
  const [wrong, setWrong] = useState<{ place: string; words: string } | null>(null)
  const mayName = !call.isApproved && call.proposal?.nameStays !== 'in_use'
  const send = () => {
    const written = writtenIn(call, typed)
    const words = written?.words ?? []
    const now = written === null ? { place: 'title', words: t('studio.map.texts.form.nothingNew') }
      : written.name !== undefined && idProblem(written.name) !== null ? { place: 'name', words: t('studio.map.texts.form.name.wrong') }
        : words.length > L.words ? { place: 'words', words: t('studio.map.texts.form.words.tooMany', { count: L.words }) } : null
    setWrong(now)
    if (now) document.getElementById(`${id}-${now.place}`)?.focus()
    else onTake(written!)
  }
  /** What stands there now, when the field shows something else. */
  const nowOf = (place: string): string => (place === 'words' ? call.now.words.join(', ') : place.startsWith(FIELD_OF) ? (call.now.fields.find((field) => FIELD_OF + field.place === place)?.text ?? '') : call.now[place as 'when'])
  const row = (place: string, label: React.ReactNode, { lines = 1, hint, disabled = false }: { lines?: number; hint?: string; disabled?: boolean } = {}) => {
    const was = nowOf(place)
    const isWrong = wrong?.place === place
    const about = [...(isWrong ? [`${id}-${place}-wrong`] : []), ...(hint ? [`${id}-${place}-hint`] : []), ...(was !== typed[place] && was !== '' ? [`${id}-${place}-now`] : [])]
    const props = {
      id: `${id}-${place}`, dir: place === 'name' ? 'ltr' : 'auto', value: typed[place] ?? '', readOnly: busy, disabled, maxLength: LONGEST[place] ?? L.field * MORE,
      'aria-invalid': isWrong || undefined, 'aria-describedby': about.join(' ') || undefined, 'data-texts-field': place,
      onChange: ({ target }: { target: { value: string } }) => { if (isWrong) setWrong(null); type(place, target.value) },
    } as const
    return (
      <div key={place} className="flex min-w-0 flex-col gap-1">
        <label htmlFor={props.id} className={LABEL}>{label}</label>
        {lines === 1 ? <input type="text" autoComplete="off" spellCheck={place !== 'name'} {...props} className={`${FIELD} h-9 w-full disabled:text-disabled`} /> : <textarea rows={lines} {...props} className={`${FIELD} w-full py-1.5`} />}
        {isWrong && <p id={`${id}-${place}-wrong`} role="alert" className="text-label-sm text-destructive">{wrong.words}</p>}
        {hint && <p id={`${id}-${place}-hint`} className="text-label-sm text-secondary">{hint}</p>}
        {was !== typed[place] && was !== '' && <p id={`${id}-${place}-now`} className="text-label-sm text-secondary wrap-anywhere">{t('studio.map.texts.form.now', { text: was })}</p>}
      </div>
    )
  }
  return (
    <form noValidate className="flex min-w-0 flex-col gap-3" data-texts-form="" onSubmit={(event) => { event.preventDefault(); if (!busy) send() }}>
      {row('name', t('studio.map.texts.name'), { disabled: !mayName, hint: mayName ? t('studio.map.texts.form.name.hint') : t('studio.map.texts.nameStays') })}
      {row('title', t('studio.map.texts.form.title'))}
      {row('when', t('studio.map.texts.when'), { lines: 3, hint: t('studio.map.texts.form.when') })}
      {row('whenNot', t('studio.map.texts.whenNot'), { lines: 2, hint: t('studio.map.texts.form.whenNot') })}
      {call.fields.map(({ place }) => row(FIELD_OF + place, <>{t(isOfAnswer(place) ? 'studio.map.texts.form.ofAnswer' : 'studio.map.texts.form.field')} <bdi dir="ltr" className="font-mono">{fieldName(place)}</bdi></>, { lines: 2 }))}
      {row('words', t('studio.map.texts.words'), { hint: t('studio.map.texts.form.words.hint') })}
      <div className="flex flex-wrap gap-2">
        <SecondaryButton type="button" disabled={busy} onClick={() => { forget(); onClose() }} data-texts-form-close="">{t('common.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy} data-texts-form-take="">{t('studio.map.texts.take')}</PrimaryButton>
      </div>
    </form>
  )
}
