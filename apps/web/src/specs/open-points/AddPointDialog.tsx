/**
 * **Add an open point** (REG-1): what is not settled, and two to six sides, each with the words of its source as **Add
 * source** finds them (`SourceTarget`), beside each other where there is room. Owner, date and the spec it concerns can
 * be given now or later. What is missing is said under its field, and the first one gets the focus.
 *
 * An assumption (REG-4) has what the team goes on with, how to check it and what changes when it is wrong in place of the
 * sides.
 *
 * A point about the same passages, or an assumption for the same question, is named with a way to it, and can be added
 * all the same.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, OPEN_POINT_KINDS, OPEN_POINT_LIMITS, type CreateOpenPointBody, type OpenPoint, type OpenPointKind } from '@nexgile/platform-client'
import { Plus } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import type { AddField, AddValues } from '../sources/add-source'
import { SourceTarget } from '../sources/SourceTarget'
import { useTicketsCopied } from '../sources/useTicketsCopied'
import { Submitter } from '../submission'
import { ASSUMPTION_FIELDS, ASSUMPTION_LABELS, checkPoint, emptyPoint, emptySide, isSound, KIND_CHOICE_KEYS, pointBody, pointProblem, SIDE_KINDS, today, type PointFaults, type PointProblem, type PointRights, type PointValues, type SideFaults, type SideValues } from './model'
import { FIELD, OwnerOptions, PointProblemNotice, type Members, type Place } from './parts'

const L = OPEN_POINT_LIMITS
type Fault = { key: string; values?: Record<string, number> } | undefined

/** A labelled field with its fault under it. */
function Field({ id, label, hint, fault, children }: { id: string; label: string; hint?: string; fault?: Fault; children(props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }): React.ReactNode }) {
  const { t } = useTranslation()
  const said = [fault ? `${id}-fault` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ')
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {children({ id, ...(fault ? { 'aria-invalid': true as const } : {}), ...(said ? { 'aria-describedby': said } : {}) })}
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{t(fault.key, fault.values)}</p>}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
    </div>
  )
}

export interface SideFormProps {
  client: SpecsClient
  at: Place
  projectId: string
  side: SideValues
  n: number
  faults: SideFaults
  /** Why the server refused this side. */
  refused: string | null
  onChange(next: SideValues): void
  onRemove: (() => void) | null
}

export function SideForm({ client, at, projectId, side, n, faults, refused, onChange, onRemove }: SideFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const area = useRef<HTMLFieldSetElement>(null)
  const knowledgeOn = useFlag('specs.knowledge', at.orgId)
  const tickets = useTicketsCopied(client, at.orgId, projectId)
  const kinds = SIDE_KINDS.filter((k) => (k !== 'knowledge' || knowledgeOn) && (k !== 'ticket' || tickets))
  // the newest values, for a change that comes from an answer read meanwhile
  const latest = useRef(side)
  latest.current = side
  const change = (next: Partial<AddValues>) => onChange({ ...latest.current, target: { ...latest.current.target, ...next } })
  const focusField = (field: AddField) => requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(`[data-add-field="${field}"]`)?.focus())
  return (
    <fieldset ref={area} className="flex min-w-0 flex-col gap-4 rounded-lg border border-border p-3" data-side-form={n}>
      <legend className="px-1 text-label-sm font-semibold">{t('specs.openPoints.side.nth', { n })}</legend>
      <SourceTarget client={client} orgId={at.orgId} projectId={projectId} values={side.target} kinds={kinds} faults={faults} webQuoteNeeded focusField={focusField} change={change} />
      {side.target.kind === 'work_item' && (
        <Field id={`${id}-says`} label={t('specs.openPoints.add.says')} hint={t('specs.openPoints.add.saysHint')} fault={faults.says}>
          {(props) => <textarea {...props} rows={3} dir="auto" value={side.says} onChange={(e) => onChange({ ...side, says: e.target.value })} className={`${FIELD} py-1.5`} data-add-field="says" />}
        </Field>
      )}
      <Field id={`${id}-date`} label={t('specs.openPoints.add.datedOn')} hint={t(side.target.kind === 'knowledge' ? 'specs.openPoints.add.datedOnFile' : 'specs.sources.add.optional')} fault={faults.datedOn}>
        {(props) => <input {...props} type="date" value={side.datedOn} onChange={(e) => onChange({ ...side, datedOn: e.target.value })} className={FIELD} data-add-field="datedOn" />}
      </Field>
      {refused && <p role="alert" className="text-label-sm text-destructive" data-side-refused="">{refused}</p>}
      {onRemove && <SecondaryButton className="h-8 w-fit px-2 text-label-sm" onClick={onRemove} aria-label={t('specs.openPoints.add.removeSideOf', { n })} data-side-remove={n}>{t('specs.openPoints.add.removeSide')}</SecondaryButton>}
    </fieldset>
  )
}

export interface AddPointDialogProps {
  client: SpecsClient
  at: Place
  projectId: string
  members: Members
  specs: ReadonlyArray<{ id: string; title: string }>
  me: string
  rights: PointRights
  /** The spec the list is filtered by. */
  specId?: string | null
  /** The kind the list is filtered by. */
  kind?: OpenPointKind | null
  onClose(): void
  onAdded(point: OpenPoint): void
}

const NONE: PointFaults = { sides: {} }

export function AddPointDialog({ client, at, projectId, members, specs, me, rights, specId = null, kind = null, onClose, onAdded }: AddPointDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [values, setValues] = useState<PointValues>(() => emptyPoint(specId ?? '', kind ?? 'contradiction'))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PointProblem | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const submitter = useMemo(() => new Submitter((body: CreateOpenPointBody, idempotencyKey) => client.call('specs.openPoints.create', { params: { orgId: at.orgId, projectId }, body }, { idempotencyKey }), createIdempotencyKey), [at.orgId, client, projectId])
  const change = (next: Partial<PointValues>) => {
    setProblem(null)
    setValues((now) => ({ ...now, ...next }))
  }
  const changeSide = (sideId: string, next: SideValues) => {
    setProblem((now) => (now?.sides ? null : now))
    setValues((now) => ({ ...now, sides: now.sides.map((s) => (s.id === sideId ? next : s)) }))
  }
  const assumption = values.kind === 'assumption'
  const faults = tried ? checkPoint(values, Date.now()) : NONE

  const submit = async (evenIfThere = false) => {
    setTried(true)
    const found = checkPoint(values, Date.now())
    if (!isSound(found)) {
      // the first field that is not right, in the order of the form
      requestAnimationFrame(() => area.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(pointBody(values, evenIfThere))
    if (outcome.kind === 'busy' || !open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onAdded(outcome.value.point)
    else setProblem(pointProblem(outcome.error))
  }
  const addSide = () => {
    const side = emptySide()
    change({ sides: [...values.sides, side] })
    requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(`[data-side-form="${values.sides.length + 1}"] input`)?.focus())
  }

  return (
    <SettingsDialog
      name="add-open-point"
      title={t('specs.openPoints.add.heading')}
      description={<p>{t(assumption ? 'specs.openPoints.assumption.addDescription' : 'specs.openPoints.add.description')}</p>}
      wide="xl"
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-point-submit="">{t(busy ? 'specs.openPoints.add.adding' : 'specs.openPoints.add.submit')}</PrimaryButton>
        </>
      }
    >
      <div ref={area} className="flex min-w-0 flex-col gap-4">
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1 text-label-sm font-medium">{t('specs.openPoints.add.kind')}</legend>
          {OPEN_POINT_KINDS.map((k) => (
            <label key={k} className="flex min-w-0 cursor-pointer items-start gap-2 text-label-sm">
              <input type="radio" name={`${id}-kind`} className="mt-1 shrink-0" checked={values.kind === k} disabled={busy} onChange={() => change({ kind: k })} data-point-kind-choice={k} />
              <span className="min-w-0">{t(KIND_CHOICE_KEYS[k])}</span>
            </label>
          ))}
        </fieldset>
        <Field id={`${id}-title`} label={t('specs.openPoints.add.title')} hint={t(assumption ? 'specs.openPoints.assumption.titleHint' : 'specs.openPoints.add.titleHint')} fault={faults.title}>
          {(props) => <input {...props} dir="auto" autoFocus autoComplete="off" value={values.title} onChange={(e) => change({ title: e.target.value })} className={FIELD} data-point-title="" />}
        </Field>
        {assumption && ASSUMPTION_FIELDS.map((field) => (
          <div key={field} className="flex min-w-0 flex-col gap-2">
            <Field id={`${id}-${field}`} label={t(ASSUMPTION_LABELS[field].label)} hint={t(ASSUMPTION_LABELS[field].hint)} fault={faults[field]}>
              {(props) => <textarea {...props} rows={2} dir="auto" value={values[field]} onChange={(e) => change({ [field]: e.target.value })} className={`${FIELD} py-1.5`} data-point-assumption-input={field} />}
            </Field>
            <PersonalDataHint text={values[field]} onHide={(text) => change({ [field]: text })} />
          </div>
        ))}
        {!assumption && <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          {values.sides.map((side, i) => {
            const refused = problem?.sides?.find((s) => s.index === i)
            return (
              <SideForm
                key={side.id}
                client={client}
                at={at}
                projectId={projectId}
                side={side}
                n={i + 1}
                faults={faults.sides[i] ?? {}}
                refused={refused ? t(refused.key) : null}
                onChange={(next) => changeSide(side.id, next)}
                onRemove={values.sides.length > L.sidesMin ? () => change({ sides: values.sides.filter((s) => s.id !== side.id) }) : null}
              />
            )
          })}
        </div>}
        {!assumption && values.sides.length < L.sidesMax && <SecondaryButton className="w-fit gap-1.5" onClick={addSide} data-side-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.openPoints.add.addSide')}</SecondaryButton>}
        <Field id={`${id}-note`} label={t('specs.openPoints.add.note')} hint={t('specs.openPoints.add.noteHint')} fault={faults.note}>
          {(props) => <textarea {...props} rows={2} dir="auto" value={values.note} onChange={(e) => change({ note: e.target.value })} className={`${FIELD} py-1.5`} data-point-note="" />}
        </Field>
        <PersonalDataHint text={values.note} onHide={(note) => change({ note })} />
        <div className="grid min-w-0 gap-4 sm:grid-cols-3">
          <Field id={`${id}-owner`} label={t('specs.openPoints.owner.label')}>
            {(props) => <select {...props} value={values.ownerId} onChange={(e) => change({ ownerId: e.target.value })} className={FIELD} data-point-owner-select=""><OwnerOptions members={members} me={me} value={values.ownerId} others={rights.edit} /></select>}
          </Field>
          <Field id={`${id}-due`} label={t('specs.openPoints.due.label')} fault={faults.dueOn}>
            {(props) => <input {...props} type="date" min={today(Date.now())} value={values.dueOn} onChange={(e) => change({ dueOn: e.target.value })} className={FIELD} data-point-due-input="" />}
          </Field>
          <Field id={`${id}-spec`} label={t('specs.openPoints.add.spec')}>
            {(props) => (
              <select {...props} value={values.specId} onChange={(e) => change({ specId: e.target.value })} className={FIELD} data-point-spec-select="">
                <option value="">{t('specs.openPoints.add.noSpec')}</option>
                {specs.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                {values.specId && !specs.some((s) => s.id === values.specId) && <option value={values.specId}>{t('specs.project.activity.aSpec')}</option>}
              </select>
            )}
          </Field>
        </div>
        <PointProblemNotice problem={problem} at={at} busy={busy} onAddAnyway={() => void submit(true)} />
      </div>
    </SettingsDialog>
  )
}
