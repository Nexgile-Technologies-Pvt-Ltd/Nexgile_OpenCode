/**
 * The fields of a change request (SCP-3): who asks and why, what changes, and what it costs in effort, money, time and
 * risk. A new request and a draft share them. Only the title is needed to save; the page says what else is, to send it.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFlag } from '../../shell/flags'
import { describedBy, FIELD, Labelled } from '../demands/parts'
import { everyPage, pageAt } from '../every-page'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import type { Faults, Field, RequestForm } from './model'
import { PlacesField, type Documents, type PlacesFieldProps } from './PlacesField'
import type { ChangesClient } from './parts'

/** Offered while a currency is typed; any three letters are taken. */
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'INR', 'JPY', 'CAD', 'AUD', 'SEK', 'PLN'] as const

/** The project's frozen versions, the newest first; none when they cannot be read (the newest one still counts), and null while releases are switched off. */
export function useFrozenReleases(client: ChangesClient, orgId: string, projectId: string): ReadonlyArray<{ id: string; name: string }> | null {
  const isOn = useFlag('specs.releases', orgId)
  const [items, setItems] = useState<ReadonlyArray<{ id: string; name: string }>>([])
  useEffect(() => {
    if (!isOn) return
    let live = true
    everyPage((cursor) => client.call('specs.releases.list', { params: { orgId, projectId }, query: { ...pageAt(cursor), state: 'frozen' } })).then(
      (frozen) => live && setItems(frozen),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, isOn, orgId, projectId])
  return isOn ? items : null
}

export interface RequestFieldsProps {
  client: ChangesClient
  orgId: string
  projectId: string
  form: RequestForm
  documents: Documents
  /** The release the request already names, which the list may no longer have. */
  release: { id: string | null; name: string } | null
  faults: Faults
  busy: boolean
  onChange(next: Partial<RequestForm>, more?: Parameters<PlacesFieldProps['onChange']>[1]): void
}

export function RequestFields({ client, orgId, projectId, form, documents, release, faults, busy, onChange }: RequestFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const releases = useFrozenReleases(client, orgId, projectId)
  const fault = (field: Field) => (faults[field] ? t(faults[field].key, faults[field].values) : null)
  const line = (field: 'title' | 'askedBy' | 'effortDays' | 'cost' | 'currency', label: string, hint: string | null = null, more: { inputMode?: 'decimal'; list?: string; className?: string; autoFocus?: boolean } = {}) => {
    const { className, ...input } = more
    return (
      <Labelled id={`${id}-${field}`} label={label} hint={hint} fault={fault(field)} {...(className ? { className } : {})}>
        <input id={`${id}-${field}`} type="text" dir="auto" autoComplete="off" value={form[field]} disabled={busy} onChange={(e) => onChange({ [field]: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...describedBy(`${id}-${field}`, { hint, fault: fault(field) })} {...input} data-change-field={field} />
      </Labelled>
    )
  }
  const area = (field: 'why' | 'what' | 'risk', label: string, hint: string | null = null) => (
    <Labelled id={`${id}-${field}`} label={label} hint={hint} fault={fault(field)}>
      <textarea id={`${id}-${field}`} rows={4} dir="auto" value={form[field]} disabled={busy} onChange={(e) => onChange({ [field]: e.target.value })} className={`${FIELD} aria-[invalid]:border-destructive`} {...describedBy(`${id}-${field}`, { hint, fault: fault(field) })} data-change-field={field} />
      <PersonalDataHint text={form[field]} onHide={(text) => onChange({ [field]: text })} />
    </Labelled>
  )
  const known = release?.id && !releases?.some((r) => r.id === release.id) ? [{ id: release.id, name: release.name }] : []
  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-5" data-change-fields="">
      {line('title', t('specs.changes.form.title'), t('specs.changes.form.titleHint'), { autoFocus: form.title === '' })}
      {line('askedBy', t('specs.changes.form.askedBy'), t('specs.changes.form.askedByHint'))}
      {area('why', t('specs.changes.form.why'))}
      <PlacesField client={client} orgId={orgId} projectId={projectId} places={form.places} suggestions={form.suggestions} documents={documents} fault={fault('places')} busy={busy} onChange={onChange} />
      {area('what', t('specs.changes.form.what'), t('specs.changes.form.whatHint'))}
      <div className="grid min-w-0 gap-4 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
        {line('effortDays', t('specs.changes.form.effort'), null, { inputMode: 'decimal' })}
        {line('cost', t('specs.changes.form.cost'), t('specs.changes.form.optional'), { inputMode: 'decimal' })}
        {line('currency', t('specs.changes.form.currency'), t('specs.changes.form.currencyHint'), { list: `${id}-currencies` })}
        <datalist id={`${id}-currencies`}>{CURRENCIES.map((c) => <option key={c} value={c} />)}</datalist>
      </div>
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={faults.date ? `${id}-date-fault` : undefined}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.changes.form.date')}</legend>
        <label className="flex min-w-0 items-center gap-2 text-label-sm">
          <input type="radio" name={`${id}-date`} checked={form.date === 'stays'} disabled={busy} onChange={() => onChange({ date: 'stays' })} data-change-date="stays" data-change-field="date" />
          {t('specs.changes.dateStays')}
        </label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label className="flex min-w-0 items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-date`} checked={form.date === 'new'} disabled={busy} onChange={() => onChange({ date: 'new' })} data-change-date="new" />
            {t('specs.changes.form.dateNew')}
          </label>
          {form.date === 'new' && <input type="date" aria-label={t('specs.changes.form.dateNew')} value={form.newDate} disabled={busy} aria-invalid={faults.date ? true : undefined} onChange={(e) => onChange({ newDate: e.target.value })} className={`${FIELD} w-auto aria-[invalid]:border-destructive`} data-change-new-date="" />}
        </div>
        {faults.date && <p id={`${id}-date-fault`} role="alert" className="text-label-sm text-destructive">{fault('date')}</p>}
      </fieldset>
      {area('risk', t('specs.changes.form.risk'), t('specs.changes.form.riskHint'))}
      {(releases || known.length > 0) && (
        <Labelled id={`${id}-release`} label={t('specs.changes.form.release')} hint={t('specs.changes.form.releaseHint')}>
          <select id={`${id}-release`} value={form.releaseId} disabled={busy} aria-describedby={`${id}-release-hint`} onChange={(e) => onChange({ releaseId: e.target.value })} className={FIELD} data-change-field="release">
            <option value="">{t('specs.changes.form.releaseNewest')}</option>
            {[...known, ...(releases ?? [])].map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Labelled>
      )}
    </div>
  )
}

/** Puts the reader into a field of the form that something is wrong with. */
export function focusField(field: Field): void {
  requestAnimationFrame(() => {
    const wrong =
      (field === 'places' ? document.querySelector<HTMLElement>('[data-change-places] [data-place-words][aria-invalid="true"]') : null) ??
      document.querySelector<HTMLElement>(`[data-change-fields] [data-change-field="${field}"]`)
    wrong?.focus()
    wrong?.scrollIntoView({ block: 'center' })
  })
}

