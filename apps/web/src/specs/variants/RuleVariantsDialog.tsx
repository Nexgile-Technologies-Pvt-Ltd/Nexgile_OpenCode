/**
 * **Variants and values** (SCP-10): for whom the rule at the caret is, and what differs in it. A number of the rule
 * becomes a value with a name: the name then stands in the text, and the numbers under it, for everybody and for each
 * variant. In Suggesting the same button makes a suggestion.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { VARIANT_LIMITS } from '@nexgile/spec-model/variant-marks'
import { unitName } from '@nexgile/spec-model/variant-view'
import { suggestionsIn } from '@nexgile/spec-editor'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { languageOfDocument } from '../checks/requirement-insert'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { quoteOf } from '../suggestions/suggest-plugin'
import { MarkFields, VariantSelects } from './fields'
import { faultsOf, freePlaces, newTypedValue, newValue, newValueRow, ruleAt, withTypedPlaces, writeRule, type RuleAt, type RuleFault, type RuleForm, type RulePlace, type ValueForm, type ValueRow } from './rule-model'

export interface RuleFieldsProps {
  variants: ProjectVariants
  form: RuleForm
  places: readonly RulePlace[]
  faults: readonly RuleFault[]
  onChange(form: RuleForm): void
  /** A value was added: its name gets the focus. */
  onAdded(value: ValueForm): void
}

/** The dialog's fields (unit tests render them with `react-dom/server`). */
export function RuleFields({ variants, form, places, faults, onChange, onAdded }: RuleFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const faultOf = (field: string) => faults.find((f) => f.field === field)
  const said = (field: string) => {
    const fault = faultOf(field)
    return fault && <p id={`${id}-${field}`} className="text-label-sm text-destructive" data-variant-fault={fault.key}>{t(fault.key, fault.values)}</p>
  }
  const aria = (field: string) => (faultOf(field) ? { 'aria-invalid': true, 'aria-describedby': `${id}-${field}` } : {})
  const put = (key: number, patch: Partial<ValueForm>) => onChange({ ...form, values: form.values.map((v) => (v.key === key ? { ...v, ...patch } : v)) })
  const putRow = (value: ValueForm, key: number, patch: Partial<ValueRow>) => put(value.key, { rows: value.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) })
  const remove = (value: ValueForm) => onChange({ ...form, values: form.values.filter((v) => v.key !== value.key), removed: value.old ? [...form.removed, value.old] : form.removed })
  const free = freePlaces(places, form.values)
  const add = (place: RulePlace | null) => {
    // a limit and the message that says it are one number: the value takes every place with the same words, until somebody unticks one
    const value = place ? newValue(place, '', free.filter((p) => p !== place && p.text === place.text)) : newTypedValue()
    onChange({ ...form, values: [...form.values, value] })
    onAdded(value)
  }
  /** The other places with the words of a value: those it takes, and those that are free. */
  const samePlaces = (value: ValueForm) => {
    const all = value.typed ?? places
    const open = value.typed ? freePlaces(all, form.values) : free
    return all.filter((p) => p !== value.place && p.text === value.place?.text && (value.also.includes(p) || open.includes(p)))
  }
  /** Its words were typed, and the rule does not say them: the name is not in its text then. */
  const isNowhere = (value: ValueForm) => value.typed !== null && value.place === null && (value.base.trim() !== '' || value.rows.some((r) => r.text.trim() !== ''))
  return (
    <>
      <MarkFields variants={variants} form={form.mark} onChange={(mark) => onChange({ ...form, mark })} empty={faultOf('mark') !== undefined} legend={t('specs.variants.rule.whomFor')} />
      <div role="group" aria-labelledby={`${id}-differs`} className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={`${id}-differs`} className="text-label-sm font-medium">{t('specs.variants.rule.differs')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.variants.rule.differsHint')}</p>
        </div>
        {form.values.map((value) => (
          <fieldset key={value.key} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-variant-value={value.name}>
            <legend className="sr-only">{value.name.trim() === '' ? t('specs.variants.rule.newValue') : value.name}</legend>
            {value.old ? (
              <p className="text-label-sm font-medium wrap-anywhere" dir="auto">{value.name}</p>
            ) : (
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-name-${value.key}`} className="text-label-sm font-medium">{t('specs.variants.rule.name')}</label>
                <input id={`${id}-name-${value.key}`} value={value.name} maxLength={VARIANT_LIMITS.valueNameChars} placeholder={t('specs.variants.rule.nameExample')} dir="auto" onChange={(event) => put(value.key, { name: event.target.value })} className={SPECS_FIELD} data-variant-name={value.key} {...aria(`name${value.key}`)} />
                {value.place && <p className="text-label-sm text-foreground/70 wrap-anywhere">{t('specs.variants.rule.takesPlace', { words: samePlaces(value).length > 0 ? value.place.around : value.place.text })}</p>}
                {samePlaces(value).map((place) => (
                  <label key={place.from} className="flex min-w-0 items-start gap-2 text-label-sm">
                    <input type="checkbox" checked={value.also.includes(place)} onChange={(event) => put(value.key, { also: event.target.checked ? [...value.also, place] : value.also.filter((p) => p !== place) })} className="mt-0.5 shrink-0" data-variant-also={place.from} />
                    <span className="min-w-0 wrap-anywhere">{t('specs.variants.rule.alsoHere', { words: place.around })}</span>
                  </label>
                ))}
                {said(`name${value.key}`)}
              </div>
            )}
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-base-${value.key}`} className="text-label-sm">{t('specs.variants.rule.forOthers')}</label>
              <input id={`${id}-base-${value.key}`} value={value.base} maxLength={VARIANT_LIMITS.valueChars} dir="auto" onChange={(event) => put(value.key, { base: event.target.value })} className={SPECS_FIELD} data-variant-base="" {...aria(`base${value.key}`)} />
              {said(`base${value.key}`)}
              {isNowhere(value) && <p role="status" className="text-label-sm text-foreground/70 wrap-anywhere" data-variant-nowhere="">{t('specs.variants.rule.nowhere', { name: `{${value.name.trim() || '…'}}` })}</p>}
            </div>
            <ul className="flex min-w-0 flex-col gap-3" aria-label={t('specs.variants.rule.rows', { name: value.name })}>
              {value.rows.map((row) => (
                <li key={row.key} className="flex min-w-0 flex-col gap-1" data-variant-row={row.codes.join(',')}>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <VariantSelects variants={variants} codes={row.codes} onChange={(codes) => putRow(value, row.key, { codes })} none={t('specs.variants.rule.choose')} label={t('specs.variants.rule.rowFor')} describedBy={faultOf(`codes${row.key}`) ? `${id}-codes${row.key}` : undefined} />
                    <input value={row.text} maxLength={VARIANT_LIMITS.valueChars} dir="auto" aria-label={t('specs.variants.rule.rowValue')} onChange={(event) => putRow(value, row.key, { text: event.target.value })} className={`${SPECS_FIELD} min-w-24 flex-1 basis-32`} data-variant-row-value="" {...aria(`text${row.key}`)} />
                    <SecondaryButton onClick={() => put(value.key, { rows: value.rows.filter((r) => r.key !== row.key) })} data-variant-row-remove="">{t('specs.variants.rule.removeRow')}</SecondaryButton>
                  </div>
                  {said(`codes${row.key}`)}
                  {said(`text${row.key}`)}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <SecondaryButton onClick={() => put(value.key, { rows: [...value.rows, newValueRow()] })} data-variant-row-add="">{t('specs.variants.rule.addRow')}</SecondaryButton>
              <SecondaryButton onClick={() => remove(value)} data-variant-value-remove="">{t('specs.variants.rule.removeValue')}</SecondaryButton>
            </div>
          </fieldset>
        ))}
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-variant-places={free.length}>
          {free.length > 0 && <span className="text-label-sm">{t('specs.variants.rule.make')}</span>}
          {free.map((place) => {
            // two equal numbers are told apart by the words around them
            const words = free.some((p) => p !== place && p.text === place.text) ? place.around : place.text
            return (
              <SecondaryButton key={place.from} onClick={() => add(place)} aria-label={t('specs.variants.rule.makeOf', { words })} className="max-w-full" data-variant-place={place.text}>
                <span className="max-w-64 truncate" dir="auto">{words}</span>
              </SecondaryButton>
            )
          })}
          <SecondaryButton onClick={() => add(null)} data-variant-value-add="">{t(free.length > 0 ? 'specs.variants.rule.addOther' : 'specs.variants.rule.addValue')}</SecondaryButton>
        </div>
      </div>
    </>
  )
}

export interface RuleVariantsDialogProps {
  ctx: SpecDocumentContext
  variants: ProjectVariants
  onClose(): void
  /** The lines are in the document. */
  onDone(): void
  client?: SpecsClient
}

export default function RuleVariantsDialog({ ctx, variants, onClose, onDone, client = platform }: RuleVariantsDialogProps) {
  const { t } = useTranslation()
  const { editor, orgId, documentId, kind } = ctx
  const suggesting = ctx.mode === 'suggesting'
  // the rule of when the dialog opened: others may write in the document meanwhile
  const [at] = useState<RuleAt>(() => (editor && !editor.isDestroyed ? ruleAt(editor.state, kind, variants) : { status: 'none' }))
  const [form, setForm] = useState<RuleForm | null>(at.status === 'ready' ? at.form : null)
  const [failed, setFailed] = useState<'changed' | 'readOnly' | null>(null)
  const [checked, setChecked] = useState(0)
  const [added, setAdded] = useState<number | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const faults = useMemo(() => (checked > 0 && at.status === 'ready' && form ? faultsOf(form, at.rules, at.rule, variants) : []), [at, checked, form, variants])

  const focus = (selector: string) => body.current?.querySelector<HTMLElement>(selector)?.focus()
  // an effect, so that the field is there
  useEffect(() => {
    if (checked > 0) focus('[aria-invalid="true"], [data-variant-fault]')
  }, [checked])
  useEffect(() => {
    if (added !== null) focus(`[data-variant-name="${added}"]`)
  }, [added])

  function submit() {
    if (at.status !== 'ready' || !form) return
    setFailed(null)
    if (faultsOf(form, at.rules, at.rule, variants).length > 0) return setChecked((n) => n + 1)
    if (!editor || editor.isDestroyed || !editor.isEditable) return setFailed('readOnly')
    // a change elsewhere moved the caret with its rule; one of the rule itself is not written over
    const now = ruleAt(editor.state, kind, variants)
    if (now.status !== 'ready' || !now.rule.node.eq(at.rule.node) || now.rule.unit.id !== at.rule.unit.id) return setFailed('changed')
    const suggestion = suggesting ? crypto.randomUUID() : undefined
    const tr = writeRule(editor.state, kind, now.rules, now.rule, form, variants, { language: languageOfDocument(editor.state.doc, undefined), ...(suggestion ? { suggestion } : {}) })
    if (!tr) return onDone()
    const before = editor.state.doc
    editor.view.dispatch(tr)
    // an editor that may not write (its access changed meanwhile) drops the change without a word
    if (editor.state.doc.eq(before)) return setFailed('readOnly')
    const made = suggestion ? suggestionsIn(editor.state.doc).get(suggestion) : undefined
    // as the quality targets register theirs: the marks are in the document, the row is found again if this fails
    if (made) void client.call('specs.suggestions.register', { params: { orgId, documentId }, body: { id: suggestion!, kind: made.kind, anchor: { quote: quoteOf(editor.state.doc, made) } } }).catch(() => undefined)
    onDone()
  }

  return (
    <SettingsDialog
      name="rule-variants"
      wide="lg"
      scrollBody
      title={t('specs.variants.rule.title')}
      description={
        at.status === 'none' ? (
          <p>{t('specs.variants.rule.none')}</p>
        ) : at.rule === null ? null : (
          <p className="wrap-anywhere" data-variant-rule={at.rule.unit.id ?? ''}>
            {at.rule.unit.id && <span className="font-mono">{at.rule.unit.id} </span>}
            <span dir="auto">{at.rule.unit.id ? at.rule.unit.text : unitName(at.rule.unit)}</span>
          </p>
        )
      }
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>
          {at.status === 'ready' && <PrimaryButton type="submit" data-variant-rule-save="">{t(suggesting ? 'specs.variants.rule.suggest' : 'specs.variants.rule.save')}</PrimaryButton>}
        </>
      }
    >
      <div ref={body} className="flex min-w-0 flex-col gap-5" data-variant-rule-state={at.status}>
        {failed && <Notice>{t(failed === 'changed' ? 'specs.variants.rule.changed' : 'specs.variants.rule.readOnly')}</Notice>}
        {at.status === 'waiting' && <Notice tone="info">{t('specs.variants.rule.waiting')}</Notice>}
        {at.status === 'ready' && form && <RuleFields variants={variants} form={form} places={at.places} faults={faults} onChange={(next) => setForm(withTypedPlaces(next, at.rule))} onAdded={(value) => setAdded(value.key)} />}
      </div>
    </SettingsDialog>
  )
}
