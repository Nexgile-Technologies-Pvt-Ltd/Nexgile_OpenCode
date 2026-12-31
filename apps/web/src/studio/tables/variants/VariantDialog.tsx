/** A variant of a decision table as a whole (STP-2): its name, for which values it holds, and who approves it. A new one can start as a copy of another. */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PACKAGE_LIMITS, type ObjectData } from '@nexgile/agent-spec/schema'
import { choiceOf, fieldsOfChoice, sameChoice, type TableDraft } from '@nexgile/agent-spec/tables'
import { formatNumber } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ownerWords } from '../../ontology/entry-words'
import { FIELD, LABEL } from '../../tests/parts'
import { ownerFrom, valuesOf, variantIn, wrongIn, type Part, type VariantSaid } from './edits'
import { choicesOf, choiceWords, countWords } from './words'

/** The fields that can choose a variant, with the words that a person knows them by. */
export function ByField({ id, input, value, onChange }: { id: string; input: ObjectData; value: string; onChange(by: string): void }) {
  const { t } = useTranslation()
  const fields = useMemo(() => fieldsOfChoice(input), [input])
  const isGone = value !== '' && !fields.some(({ by }) => by === value)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>{t('studio.tables.variants.by.label')}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} aria-describedby={`${id}-hint`} className={`${FIELD} h-9 w-full`} data-choose-by="">
        {(value === '' || isGone) && <option value={value}>{value === '' ? t('studio.tables.variants.by.choose') : t('studio.tables.variants.by.gone', { field: value })}</option>}
        {fields.map(({ by, titles }) => <option key={by} value={by}>{titles.join(' / ') === by ? by : t('studio.tables.variants.by.field', { title: titles.join(' / '), field: by })}</option>)}
      </select>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.tables.variants.by.hint')}</p>
    </div>
  )
}

export interface VariantDialogProps {
  draft: TableDraft
  input: ObjectData
  /** The variant that is changed. Null for a new one. */
  own: Part
  /** Who approves the basis. */
  owner: string | null
  /** Roles and people that this project already names. */
  owners: readonly string[]
  onSay(said: VariantSaid, more: { by: string; like: Part }): void
  onRemove(): void
  /** No column of the table can choose a variant yet. */
  onAddColumn(): void
  onClose(): void
}

export function VariantDialog({ draft, input, own, owner, owners, onSay, onRemove, onAddColumn, onClose }: VariantDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { variants } = draft
  const before = variantIn(draft, own)
  const fields = useMemo(() => fieldsOfChoice(input), [input])
  const [chosen, setBy] = useState(variants?.by || (fields.length === 1 ? fields[0]!.by : ''))
  const schema = chosen === '' ? null : choiceOf({ input }, chosen)
  const choices = choicesOf(schema)
  const [typed, setTyped] = useState(() => (before?.values ?? []).join('\n'))
  const values = valuesOf(typed)
  const [title, setTitle] = useState<string | null>(before?.title ?? null)
  const called = title ?? [...values.map((value) => choiceWords(t, schema, value)).join(', ')].slice(0, PACKAGE_LIMITS.title).join('')
  const [note, setNote] = useState(before?.note ?? '')
  const [who, setWho] = useState(before?.owner ?? '')
  const [like, setLike] = useState<Part>(null)
  const [isAsked, setIsAsked] = useState(false)
  const said: VariantSaid = { title: called.trim(), values, note: note.trim(), owner: ownerFrom(who) }
  const wrong = wrongIn(said, { variants, own, input }, chosen)
  const isFull = own === null && (variants?.of.length ?? 0) >= PACKAGE_LIMITS.variants
  const holders = new Map((variants?.of ?? []).filter((one) => one.id !== own).flatMap((one) => one.values.map((value) => [sameChoice(value), one.title] as const)))
  // what is only missing is said when somebody wants to go on
  const wrongValues = wrong.values && (wrong.values.why !== 'empty' || isAsked)
    ? wrong.values.why === 'taken' ? t('studio.tables.variants.wrongValues.taken', { value: choiceWords(t, schema, wrong.values.value), variant: wrong.values.by })
      : wrong.values.why === 'many' ? t('studio.tables.variants.wrongValues.many', { most: formatNumber(PACKAGE_LIMITS.choices) }) : t(`studio.tables.variants.wrongValues.${wrong.values.why}`)
    : null
  const say = () => {
    if (chosen === '' || isFull || Object.keys(wrong).length > 0) return setIsAsked(true)
    onSay(said, { by: chosen, like })
  }
  const heading = own === null ? t('studio.tables.variants.dialog.new') : t('studio.tables.variants.dialog.change', { variant: before?.title || own })
  if (fields.length === 0) {
    return (
      <SettingsDialog
        name="variant" title={heading} onClose={onClose} onSubmit={onAddColumn} description={<p data-no-field-to-choose="">{t('studio.tables.variants.by.none')}</p>}
        actions={<><SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" data-add-field="">{t('studio.tables.columns.add')}</PrimaryButton></>}
      />
    )
  }
  const toggle = (value: string) => setTyped((values.some((one) => sameChoice(one) === sameChoice(value)) ? values.filter((one) => sameChoice(one) !== sameChoice(value)) : [...values, value]).join('\n'))
  /** Values that the field does not have any more stay in sight, so that somebody can take them out. */
  const listed = [...choices, ...values.filter((value) => !choices.some((one) => sameChoice(one) === sameChoice(value)))]
  return (
    <SettingsDialog
      name="variant" wide scrollBody title={heading} onClose={onClose} onSubmit={say} description={<p>{t('studio.tables.variants.dialog.about')}</p>}
      actions={
        <>
          {own !== null && <DangerButton onClick={onRemove} className="me-auto" data-variant-remove="">{t('studio.tables.variants.dialog.remove')}</DangerButton>}
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" data-variant-say="">{t(own === null ? 'studio.tables.variants.dialog.make' : 'studio.tables.columns.doChange')}</PrimaryButton>
        </>
      }
    >
      {!variants?.by && <ByField id={`${id}-by`} input={input} value={chosen} onChange={(by) => { setBy(by); setTyped('') }} />}
      {isAsked && chosen === '' && <p role="alert" className="text-label-sm text-destructive">{t('studio.tables.variants.by.missing')}</p>}
      {choices.length > 0 ? (
        <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={wrongValues !== null ? `${id}-values-error` : undefined}>
          <legend className={`mb-1.5 ${LABEL}`}>{t('studio.tables.variants.values.choose', { field: chosen })}</legend>
          <div className="flex max-h-52 min-w-0 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
            {listed.map((value) => {
              const holder = holders.get(sameChoice(value))
              return (
                <label key={value} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
                  <input type="checkbox" checked={values.some((one) => sameChoice(one) === sameChoice(value))} disabled={holder !== undefined} onChange={() => toggle(value)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-variant-value={value} />
                  <span dir="auto" className="wrap-anywhere">{choiceWords(t, schema, value)}{holder !== undefined && <span className="text-secondary"> {t('studio.tables.variants.values.has', { variant: holder })}</span>}</span>
                </label>
              )
            })}
          </div>
        </fieldset>
      ) : (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-values`} className={LABEL}>{t('studio.tables.variants.values.label')}</label>
          <textarea
            id={`${id}-values`} dir="auto" rows={2} value={typed} onChange={(event) => setTyped(event.target.value)} spellCheck={false} aria-invalid={wrongValues !== null || undefined} aria-describedby={`${id}-values-hint ${wrongValues !== null ? `${id}-values-error` : ''}`}
            className={`${FIELD} w-full py-1.5`} data-variant-values=""
          />
          <p id={`${id}-values-hint`} className="text-label-sm text-secondary">{t('studio.tables.variants.values.hint')}</p>
        </div>
      )}
      {wrongValues !== null && <p id={`${id}-values-error`} role="alert" className="text-label-sm text-destructive wrap-anywhere">{wrongValues}</p>}
      <TextField
        id={`${id}-title`} label={t('studio.tables.variants.dialog.name')} dir="auto" value={called} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={(event) => setTitle(event.target.value)}
        error={isAsked && wrong.title ? t('studio.tables.variants.dialog.noName') : null} data-variant-title=""
      />
      {own === null && variants && variants.of.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-like`} className={LABEL}>{t('studio.tables.variants.dialog.like')}</label>
          <select id={`${id}-like`} value={like ?? ''} onChange={(event) => setLike(event.target.value || null)} className={`${FIELD} h-9 w-full`} data-variant-like="">
            <option value="">{t('studio.tables.variants.dialog.likeBasis')}</option>
            {variants.of.map((one) => <option key={one.id} value={one.id}>{t('studio.tables.variants.dialog.likeOne', { variant: one.title || one.id, differs: countWords(t, one) })}</option>)}
          </select>
        </div>
      )}
      <TextField
        id={`${id}-owner`} label={t('studio.tables.variants.dialog.owner')} dir="auto" value={who} list={`${id}-owners`} maxLength={PACKAGE_LIMITS.value} autoComplete="off" onChange={(event) => setWho(event.target.value)}
        hint={said.owner !== '' && !wrong.owner ? t('studio.tables.variants.dialog.ownerIs', { who: ownerWords(t, said.owner), name: said.owner }) : t('studio.tables.variants.dialog.ownerHint', { who: owner === null ? t('studio.map.noOwner') : ownerWords(t, owner) })}
        error={wrong.owner ? t('studio.tables.variants.dialog.ownerWrong') : null} data-variant-owner=""
      />
      <datalist id={`${id}-owners`}>{owners.map((one) => <option key={one} value={one}>{ownerWords(t, one)}</option>)}</datalist>
      <TextField id={`${id}-note`} label={t('studio.tables.variants.dialog.note')} dir="auto" value={note} maxLength={PACKAGE_LIMITS.reason} autoComplete="off" onChange={(event) => setNote(event.target.value)} hint={t('studio.tables.variants.dialog.noteHint')} data-variant-note="" />
      {isFull && <p role="alert" className="text-label-sm text-destructive">{t('studio.tables.variants.dialog.full', { most: formatNumber(PACKAGE_LIMITS.variants) })}</p>}
    </SettingsDialog>
  )
}

/** Which field chooses the variant, and what holds when none fits. */
export function ChoiceDialog({ draft, input, onSay, onClose }: { draft: TableDraft; input: ObjectData; onSay(said: { by: string; whenNone: 'basis' | 'refuse' }): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [by, setBy] = useState(draft.variants?.by ?? '')
  const [whenNone, setWhenNone] = useState(draft.variants?.whenNone ?? 'basis')
  return (
    <SettingsDialog
      name="variant-choice" title={t('studio.tables.variants.choice.title')} onClose={onClose} onSubmit={() => { if (by !== '') onSay({ by, whenNone }) }}
      actions={<><SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={by === ''} data-choice-say="">{t('studio.tables.columns.doChange')}</PrimaryButton></>}
    >
      <ByField id={`${id}-by`} input={input} value={by} onChange={setBy} />
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className={`mb-1.5 ${LABEL}`}>{t('studio.tables.variants.choice.none')}</legend>
        {(['basis', 'refuse'] as const).map((one) => (
          <label key={one} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-none`} value={one} checked={whenNone === one} onChange={() => setWhenNone(one)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-when-none-is={one} />
            {t(`studio.tables.variants.choice.${one}`)}
          </label>
        ))}
      </fieldset>
    </SettingsDialog>
  )
}
