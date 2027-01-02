/** The notes that every agent of the organisation has (BLD-3). Everybody sees them; Owners and Admins fix, change and delete them. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { noteFilter, STUDIO_FIELD_CHANGERS, STUDIO_FIELD_KINDS, STUDIO_VALUES_LIMITS as V, type StudioField, type StudioFieldInput } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { useOnce } from '../../once'
import { FIELD, LABEL, useStep } from '../../release/parts'
import { useSeen } from '../../seen'
import { studioProblem, untilGone } from '../../studio-errors'
import { isGroup, isText, useUnsentForm } from '../../unsent'
import { Refused } from './dialogs'
import { EVERYTHING, filtersPath } from './filters'
import { conflictOf } from './registry-words'
import { SMALL_TABLE } from './small-table'

export const kindWords = (t: TFunction, { kind, choices, several }: Pick<StudioField, 'kind' | 'choices' | 'several'>): string =>
  kind === 'choice' ? t(several ? 'studio.registry.fields.severalOf' : 'studio.registry.fields.choiceOf', { count: choices.length, number: formatNumber(choices.length) }) : t(`studio.registry.fieldKind.${kind}`)

/** One choice in each line, each of them once. */
export const choicesIn = (typed: string): string[] =>
  typed.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter((line, index, all) => line !== '' && all.findIndex((one) => one.toLowerCase() === line.toLowerCase()) === index)

interface FieldForm extends Pick<StudioField, 'name' | 'kind' | 'several' | 'isRequired' | 'changedBy'> {
  /** One in each line, as they are typed. */
  choices: string
}
const NEW_FIELD: FieldForm = { name: '', kind: 'text', choices: '', several: false, isRequired: false, changedBy: 'edit' }
const isFieldForm = (kept: unknown): kept is FieldForm =>
  isGroup(kept) && isText(kept.name) && isText(kept.choices) && typeof kept.several === 'boolean' && typeof kept.isRequired === 'boolean'
  && STUDIO_FIELD_KINDS.some((one) => one === kept.kind) && STUDIO_FIELD_CHANGERS.some((one) => one === kept.changedBy)

function FieldDialog({ client, orgId, field: newest, onRead, onDone, onClose }: { client: StudioClient; orgId: string; field: StudioField | null; onRead(): void; onDone(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [field, orTold] = useSeen(newest, (one) => one?.revision)
  const { form, change, forget } = useUnsentForm(`registry-field.${orgId}`, `${field?.id} ${field?.revision}`, field ? { name: field.name, kind: field.kind, choices: field.choices.join('\n'), several: field.several, isRequired: field.isRequired, changedBy: field.changedBy } : NEW_FIELD, isFieldForm)
  const { name, kind, choices, several, isRequired, changedBy } = form
  const [wrong, setWrong] = useState<{ at: 'name' | 'choices'; words: string } | null>(null)
  const once = useOnce()
  const { busy, error, run } = useStep()
  const isBusy = busy !== null
  const close = () => {
    forget()
    onClose()
  }
  const send = () => {
    const all = kind === 'choice' ? choicesIn(choices) : []
    const long = all.find((choice) => [...choice].length > V.choice)
    const problem = name.trim() === '' ? { at: 'name', words: t('studio.registry.value.nameMissing') } as const
      : name.includes(':') ? { at: 'name', words: t('studio.registry.value.colon') } as const
        : kind === 'choice' && all.length === 0 ? { at: 'choices', words: t('studio.registry.fields.noChoices') } as const
          : all.length > V.choices ? { at: 'choices', words: t('studio.registry.fields.manyChoices', { max: V.choices }) } as const
            : long !== undefined ? { at: 'choices', words: t('studio.registry.fields.longChoice', { max: V.choice }) } as const : null
    setWrong(problem)
    if (problem) return
    void run('field', async ({ isThere }) => {
      const body: StudioFieldInput = { name: name.trim(), kind, choices: all, several: kind === 'choice' && several, isRequired, changedBy }
      try {
        if (field) await orTold(client.call('studio.registry.changeField', { params: { orgId, fieldId: field.id }, body: { ...body, revision: field.revision } }))
        else await once(body, (idempotencyKey) => client.call('studio.registry.makeField', { params: { orgId }, body }, { idempotencyKey }))
      } catch (caught) {
        const conflict = conflictOf(caught)
        if (conflict?.reason === 'name_taken') return setWrong({ at: 'name', words: t('studio.registry.refused.noteTaken', { name: written(conflict.name) }) })
        if (conflict?.reason === 'field_changed') onRead()
        throw caught
      }
      forget()
      onRead()
      onDone()
      if (isThere()) onClose()
    })
  }
  const at = (which: 'name' | 'choices') => (wrong?.at === which ? wrong.words : null)
  return (
    <SettingsDialog
      name="registry-field" wide title={t(field ? 'studio.registry.fields.change' : 'studio.registry.fields.new')} busy={isBusy} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={isBusy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={isBusy}>{t(isBusy ? 'studio.registry.note.busy' : 'studio.registry.note.save')}</PrimaryButton></>}
    >
      <Refused error={error} />
      <TextField id={`${id}-name`} label={t('studio.registry.value.name')} hint={field ? undefined : t('studio.registry.fields.nameHint')} value={name} maxLength={V.name} dir="auto" autoFocus autoComplete="off" disabled={isBusy} error={at('name')} onChange={({ target }) => { setWrong(null); change({ name: target.value }) }} data-field-name="" />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-kind`} className={LABEL}>{t('studio.registry.fields.kind')}</label>
        <select id={`${id}-kind`} value={kind} disabled={isBusy} onChange={({ target }) => { setWrong(null); change({ kind: target.value as StudioField['kind'] }) }} className={`${FIELD} h-9 w-full text-label-sm max-sm:h-11`} data-field-kind="">
          {STUDIO_FIELD_KINDS.map((one) => <option key={one} value={one}>{t(`studio.registry.fieldKind.${one}`)}</option>)}
        </select>
      </div>
      {kind === 'choice' && (
        <>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-choices`} className={LABEL}>{t('studio.registry.fields.choices')}</label>
            <textarea id={`${id}-choices`} rows={5} dir="auto" value={choices} disabled={isBusy} aria-invalid={at('choices') !== null || undefined} aria-describedby={`${id}-choices-hint`} onChange={({ target }) => { setWrong(null); change({ choices: target.value }) }} className={`${FIELD} w-full py-1.5 text-label-sm`} data-field-choices="" />
            <p id={`${id}-choices-hint`} className={`text-label-sm ${at('choices') ? 'text-destructive' : 'text-secondary'}`}>{at('choices') ?? t('studio.registry.fields.choicesHint')}</p>
          </div>
          <label className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm"><input type="checkbox" checked={several} disabled={isBusy} onChange={({ target }) => change({ several: target.checked })} className="size-4 shrink-0" data-field-several="" />{t('studio.registry.fields.several')}</label>
        </>
      )}
      <label className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm"><input type="checkbox" checked={isRequired} disabled={isBusy} onChange={({ target }) => change({ isRequired: target.checked })} className="size-4 shrink-0" data-field-required="" />{t('studio.registry.fields.required')}</label>
      <fieldset className="flex min-w-0 flex-col gap-1" disabled={isBusy}>
        <legend className={LABEL}>{t('studio.registry.fields.changedBy')}</legend>
        {STUDIO_FIELD_CHANGERS.map((one) => (
          <label key={one} className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm"><input type="radio" name={`${id}-by`} value={one} checked={changedBy === one} onChange={() => change({ changedBy: one })} className="size-4 shrink-0" />{t(`studio.registry.fieldBy.${one}`)}</label>
        ))}
        {changedBy !== 'manages' && <p className="text-label-sm text-secondary">{t('studio.registry.fields.managersToo')}</p>}
      </fieldset>
      {field && <p className="text-label-sm text-secondary">{t('studio.registry.fields.stay')}</p>}
    </SettingsDialog>
  )
}

export interface FieldsCardProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  fields: readonly StudioField[]
  mayDecide: boolean
  onRead(): void
}

export function FieldsCard({ client, orgId, orgSlug, fields, mayDecide, onRead }: FieldsCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [dialog, setDialog] = useState<{ form: string | null } | { deletes: StudioField } | null>(null)
  const [isDone, setDone] = useState(false)
  if (fields.length === 0 && !mayDecide) return null
  const close = () => setDialog(null)
  const label = (column: 'kind' | 'must' | 'by') => <span aria-hidden="true" className={SMALL_TABLE.label}>{t('studio.registry.fields.labelled', { name: t(`studio.registry.fieldColumn.${column}`) })} </span>
  const small = 'inline-grid size-8 place-items-center rounded-md outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:size-10'
  // The newest one. Its form goes on with what stood there when it was opened
  const field = dialog && 'form' in dialog && dialog.form !== null ? fields.find((one) => one.id === dialog.form) : null
  return (
    <section aria-labelledby={id} className={`@container ${CARD}`} data-registry-fields={fields.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={id} className={`${SECTION_TITLE} min-w-0 flex-1`}>{t('studio.registry.fields.title')}</h2>
        {mayDecide && fields.length < V.fields && <SecondaryButton onClick={() => { setDone(false); setDialog({ form: null }) }} className="gap-1 px-3 text-label-sm max-sm:min-h-11" data-add-field=""><Plus aria-hidden="true" className="size-3.5" />{t('studio.registry.fields.add')}</SecondaryButton>}
      </div>
      {fields.length === 0 ? <p className="text-label-sm text-secondary">{t('studio.registry.fields.none')}</p> : (
        <table role="table" aria-labelledby={id} className={SMALL_TABLE.table}>
          <thead role="rowgroup" className={SMALL_TABLE.head}>
            <tr role="row">
              {(['name', 'kind', 'must', 'by'] as const).map((one) => <th key={one} role="columnheader" scope="col" className={SMALL_TABLE.column}>{t(`studio.registry.fieldColumn.${one}`)}</th>)}
              {mayDecide && <th role="columnheader" scope="col" className="@min-[22rem]:w-18 @min-[22rem]:border-b @min-[22rem]:border-border"><span className="sr-only">{t('studio.registry.note.change')}</span></th>}
            </tr>
          </thead>
          <tbody role="rowgroup" className={SMALL_TABLE.body}>
            {fields.map((one) => (
              <tr key={one.id} role="row" className={SMALL_TABLE.row} data-field={one.name}>
                <th role="rowheader" scope="row" className={SMALL_TABLE.cell}>
                  <span dir="auto" className="wrap-anywhere">{written(one.name)}</span>
                  {one.misfits > 0 && <ShellLink href={filtersPath(orgSlug, { ...EVERYTHING, note: noteFilter(one.id, { is: 'misfit' }) })} className={`${LINK} block underline underline-offset-2`} data-field-misfits={one.misfits}>{t('studio.registry.fields.misfits', { count: one.misfits, number: formatNumber(one.misfits) })}</ShellLink>}
                </th>
                <td role="cell" className={SMALL_TABLE.cell}>{label('kind')}{kindWords(t, one)}</td>
                <td role="cell" className={SMALL_TABLE.cell}>{label('must')}{t(one.isRequired ? 'studio.registry.fields.yes' : 'studio.registry.fields.no')}</td>
                <td role="cell" className={SMALL_TABLE.cell}>{label('by')}{t(`studio.registry.fieldBy.${one.changedBy}`)}</td>
                {mayDecide && (
                  <td role="cell" className={SMALL_TABLE.buttons}>
                    <button type="button" onClick={() => { setDone(false); setDialog({ form: one.id }) }} aria-label={t('studio.registry.notes.changeOf', { name: written(one.name) })} className={`${small} text-accent`} data-change-field=""><Pencil aria-hidden="true" className="size-3.5" /></button>
                    <button type="button" onClick={() => { setDone(false); setDialog({ deletes: one }) }} aria-label={t('studio.registry.fields.deleteOf', { name: written(one.name) })} className={`${small} text-destructive`} data-delete-field=""><Trash2 aria-hidden="true" className="size-3.5" /></button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <SaidHere isResult>{isDone && <p className="text-label-sm" data-fields-done="">{t('studio.registry.note.doneHere')}</p>}</SaidHere>
      {dialog && 'form' in dialog && (dialog.form === null || field) && <FieldDialog client={client} orgId={orgId} field={field ?? null} onRead={onRead} onDone={() => setDone(true)} onClose={close} />}
      {dialog && 'deletes' in dialog && (
        <ConfirmDialog
          name="registry-field-delete" danger title={t('studio.registry.fields.delete')} confirmLabel={t('common.delete')} busyLabel={t('studio.registry.note.busy')} describe={studioProblem} onClose={close}
          description={<p dir="auto" className="wrap-anywhere">{t('studio.registry.fields.deleteAbout', { name: written(dialog.deletes.name) })}</p>}
          onConfirm={async () => {
            await untilGone(client.call('studio.registry.deleteField', { params: { orgId, fieldId: dialog.deletes.id } }))
            close()
            onRead()
          }}
        />
      )}
    </section>
  )
}
