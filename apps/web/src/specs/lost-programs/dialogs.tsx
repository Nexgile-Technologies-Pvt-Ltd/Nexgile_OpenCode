/**
 * The dialogs of a program whose source is lost (DBR-10): the program itself, a screen with its fields, buttons and messages, a
 * value that somebody tried, a wish or a question, an answer, and why an entry of the list is not looked at. The picture has a
 * dialog of its own (`PictureDialog.tsx`).
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import { LOST_PROGRAM_LIMITS as L, PROGRAM_FIELD_KINDS, type LostProgram, type ProgramFieldKind, type ProgramNote, type ProgramScreenJson } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { BothChanged } from '../components/SavedMeanwhile'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useLiveForm } from '../edit-version'
import { sendUnlessSo } from '../hooks/already-so'
import { useRequestKey } from '../hooks/useRequestKey'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { describedBy, Field } from '../parity/parts'
import {
  emptyButton,
  emptyField,
  emptyMessage,
  FIELD_KIND_KEYS,
  hasLength,
  programBody,
  programFaults,
  programForm,
  programProblemField,
  screenBody,
  screenFaults,
  screenForm,
  type ButtonRow,
  type FieldRow,
  type MessageRow,
  type ProgramForm,
  type ScreenForm,
  type Words,
} from './model'
import { LostProblemNotice, useChange } from './parts'

const AREA = `${SPECS_FIELD} py-2`
const SMALL = 'h-9 gap-1.5 px-2'
const ROW = 'grid min-w-0 gap-3 rounded-md border border-border p-3'

export interface ProgramParams {
  orgId: string
  projectId: string
}
interface DialogProps {
  client: SpecsClient
  params: ProgramParams
  orgSlug: string
  onClose(): void
  /** What the page shows is no longer what is there: it reads again, and the dialog stays with what was typed. */
  onStale(): void
}
type ScreenDialogProps = DialogProps & { program: Pick<LostProgram, 'id' | 'screens'>; onSaved(program: LostProgram, screenId: string | null): void }

const focusOn = (id: string) => document.getElementById(id)?.focus()

export function Buttons({ busy, save, onClose }: { busy: boolean; save: string; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-lost-save="">{busy ? t('specs.parity.form.saving') : save}</PrimaryButton>
    </>
  )
}

interface TextProps {
  id: string
  label: string
  hint?: string
  fault?: Words | null
  value: string
  busy: boolean
  rows?: number
  focus?: boolean
  list?: string
  mono?: boolean
  inputMode?: 'numeric' | 'url'
  onChange(value: string): void
}
/** A field with its label, its hint and its fault; with `rows` it takes several lines. */
export function Text({ id, label, hint, fault, value, busy, rows, focus = false, list, mono = false, inputMode, onChange }: TextProps) {
  const { t } = useTranslation()
  const said = fault ? t(fault.key, fault.values) : null
  const common = { id, value, disabled: busy, autoFocus: focus, dir: 'auto' as const, 'aria-invalid': said ? true : undefined, 'aria-describedby': describedBy(id, hint !== undefined, said !== null) }
  return (
    <Field id={id} label={label} {...(hint === undefined ? {} : { hint })} fault={said}>
      {rows ? (
        <textarea {...common} rows={rows} className={AREA} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input {...common} type="text" list={list} autoComplete="off" spellCheck={mono ? false : undefined} inputMode={inputMode} className={`${SPECS_FIELD} ${mono ? 'font-mono' : ''}`} onChange={(event) => onChange(event.target.value)} />
      )}
    </Field>
  )
}

function Check({ id, label, hint, fault, checked, busy, onChange }: { id: string; label: string; hint?: string; fault?: Words | null; checked: boolean; busy: boolean; onChange(checked: boolean): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="flex min-w-0 items-start gap-2 text-label-sm font-medium" htmlFor={id}>
        <input id={id} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={checked} disabled={busy} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, hint !== undefined, !!fault)} onChange={(event) => onChange(event.target.checked)} />
        <span className="min-w-0">{label}</span>
      </label>
      {hint !== undefined && <p id={`${id}-hint`} className="pl-6 text-label-sm text-foreground/70">{hint}</p>}
      {fault && <p id={`${id}-fault`} className="pl-6 text-label-sm text-destructive">{t(fault.key, fault.values)}</p>}
    </div>
  )
}

// ── the program ─────────────────────────────────────────────────────────────

const PROGRAM_ORDER: ReadonlyArray<keyof ProgramForm> = ['name', 'about', 'testAddress', 'isTest', 'production']

/** Adds a program, or changes one. */
export function ProgramDialog({ client, params, orgSlug, program, onClose, onStale, onSaved }: DialogProps & { program: LostProgram | null; onSaved(program: LostProgram): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { values: form, set: change, theirs } = useLiveForm(program, programForm)
  const [touched, setTouched] = useState(false)
  const [at, setAt] = useState<keyof ProgramForm | null>(null)
  const { busy, problem, run } = useChange(onStale)
  const keyOf = useRequestKey()
  const faults = programFaults(form)
  const fault = (name: keyof ProgramForm): Words | null => (touched ? (faults.get(name) ?? null) : null)
  const set = (fields: Partial<ProgramForm>) => {
    setAt(null)
    change(fields)
  }
  const save = () =>
    run(
      async () => {
        const body = programBody(form)
        onSaved(
          program
            ? await sendUnlessSo(
                body,
                () => client.call('specs.lostPrograms.update', { params: { ...params, programId: program.id }, body: { version: program.version, ...body } }),
                () => client.call('specs.lostPrograms.get', { params: { ...params, programId: program.id } }),
                (now) => ({ ...now, isTest: now.test !== null }),
              )
            : await client.call('specs.lostPrograms.create', { params, body }, { idempotencyKey: keyOf(body) }),
        )
      },
      (error) => {
        const field = programProblemField(error)
        setAt(field)
        if (field) queueMicrotask(() => focusOn(`${id}-${field}`))
      },
    )
  return (
    <SettingsDialog
      name="lost-program"
      title={t(program ? 'specs.lostPrograms.program.change' : 'specs.lostPrograms.program.add')}
      {...(program ? {} : { description: <p>{t('specs.lostPrograms.program.addText')}</p> })}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        const first = PROGRAM_ORDER.find((name) => faults.has(name))
        if (first) return focusOn(`${id}-${first}`)
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(program ? 'specs.lostPrograms.save' : 'specs.lostPrograms.program.add')} />}
    >
      <Text id={`${id}-name`} label={t('specs.lostPrograms.program.name')} fault={fault('name')} value={form.name} busy={busy} focus onChange={(name) => set({ name })} />
      <Text id={`${id}-about`} label={t('specs.lostPrograms.program.about')} hint={t('specs.lostPrograms.program.aboutHint')} fault={fault('about')} value={form.about} busy={busy} rows={3} onChange={(about) => set({ about })} />
      <Text id={`${id}-testAddress`} label={t('specs.lostPrograms.program.address')} hint={t('specs.lostPrograms.program.addressHint')} fault={fault('testAddress')} value={form.testAddress} busy={busy} mono inputMode="url" onChange={(testAddress) => set({ testAddress, ...(testAddress.trim() !== form.testAddress.trim() ? { isTest: false } : {}) })} />
      <Check id={`${id}-isTest`} label={t('specs.lostPrograms.program.isTest')} hint={t('specs.lostPrograms.program.isTestHint')} fault={fault('isTest')} checked={form.isTest} busy={busy} onChange={(isTest) => set({ isTest })} />
      <Text id={`${id}-production`} label={t('specs.lostPrograms.program.production')} hint={t('specs.lostPrograms.program.productionHint')} fault={fault('production')} value={form.production} busy={busy} rows={2} mono onChange={(production) => set({ production })} />
      <BothChanged
        fields={[
          theirs.name !== undefined && [t('specs.lostPrograms.program.name'), theirs.name],
          theirs.about !== undefined && [t('specs.lostPrograms.program.about'), theirs.about],
          theirs.testAddress !== undefined && [t('specs.lostPrograms.program.address'), theirs.testAddress],
          theirs.isTest !== undefined && [t('specs.lostPrograms.program.isTest'), t(theirs.isTest ? 'specs.automations.run.yes' : 'specs.automations.run.no')],
          theirs.production !== undefined && [t('specs.lostPrograms.program.production'), theirs.production],
        ]}
      />
      <div data-lost-problem-at={at ?? undefined}><LostProblemNotice problem={problem} orgSlug={orgSlug} /></div>
    </SettingsDialog>
  )
}

// ── a screen ────────────────────────────────────────────────────────────────

function Group({ legend, hint, add, count, max, busy, onAdd, children }: { legend: string; hint: string; add: string; count: number; max: number; busy: boolean; onAdd(): void; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-label-sm font-semibold">{legend}</legend>
      <p className="text-label-sm text-foreground/70">{hint}</p>
      {children}
      <SecondaryButton className={`${SMALL} self-start`} disabled={busy || count >= max} onClick={onAdd}><Plus aria-hidden="true" className="size-4 shrink-0" />{add}</SecondaryButton>
    </fieldset>
  )
}

function TakeAway({ label, busy, onClick }: { label: string; busy: boolean; onClick(): void }) {
  return <SecondaryButton className={`${SMALL} justify-self-start sm:self-end`} aria-label={label} title={label} disabled={busy} onClick={onClick}><Trash2 aria-hidden="true" className="size-4 shrink-0" /></SecondaryButton>
}

/** Adds a screen, or changes what is written of one. `name`: the screen that a button leads to and that nobody described yet. */
export function ScreenDialog({ client, params, orgSlug, program, screen, name = '', onClose, onStale, onSaved }: ScreenDialogProps & { screen: ProgramScreenJson | null; name?: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { values: form, setValues: setForm, theirs } = useLiveForm(screen, (s) => screenForm(s, name))
  const [touched, setTouched] = useState(false)
  const { busy, problem, run } = useChange(onStale)
  const keyOf = useRequestKey()
  const next = useRef(1 + Math.max(0, form.fields.length, form.buttons.length, form.messages.length))
  const faults = screenFaults(form)
  const fault = (at: string): Words | null => (touched ? (faults.get(at) ?? null) : null)
  const change = (part: Partial<ScreenForm>) => setForm((now) => ({ ...now, ...part }))
  const inRow = <T extends { id: number }>(rows: readonly T[], rowId: number, part: Partial<T>): T[] => rows.map((r) => (r.id === rowId ? { ...r, ...part } : r))
  const field = (rowId: number, part: Partial<FieldRow>) => change({ fields: inRow(form.fields, rowId, part) })
  const button = (rowId: number, part: Partial<ButtonRow>) => change({ buttons: inRow(form.buttons, rowId, part) })
  const message = (rowId: number, part: Partial<MessageRow>) => change({ messages: inRow(form.messages, rowId, part) })
  /** The new row's first field gets the focus once it is there. */
  const add = (part: 'fields' | 'buttons' | 'messages') => {
    // rows of somebody else may have come in meanwhile
    const rowId = Math.max(next.current, 1 + Math.max(0, ...[...form.fields, ...form.buttons, ...form.messages].map((row) => row.id)))
    next.current = rowId + 1
    setForm((now) => (part === 'fields' ? { ...now, fields: [...now.fields, emptyField(rowId)] } : part === 'buttons' ? { ...now, buttons: [...now.buttons, emptyButton(rowId)] } : { ...now, messages: [...now.messages, emptyMessage(rowId)] }))
    requestAnimationFrame(() => focusOn(`${id}-${part === 'fields' ? 'field' : part === 'buttons' ? 'button' : 'message'}-${rowId}-${part === 'messages' ? 'text' : 'name'}`))
  }
  const save = () =>
    run(async () => {
      const body = screenBody(form)
      const at = { ...params, programId: program.id }
      if (screen) {
        const send = () => client.call('specs.lostPrograms.updateScreen', { params: { ...at, screenId: screen.id }, body: { version: screen.version, ...body } })
        const answer = await sendUnlessSo(body, send, () => client.call('specs.lostPrograms.get', { params: at }), (now) => now.screens.find((s) => s.id === screen.id))
        return onSaved(answer, screen.id)
      }
      const answer = await client.call('specs.lostPrograms.addScreen', { params: at, body }, { idempotencyKey: keyOf(body) })
      onSaved(answer.program, answer.screenId)
    })
  const screens = program.screens.map((s) => s.name).filter((n) => n !== form.name)
  return (
    <SettingsDialog
      name="lost-screen"
      title={t(screen ? 'specs.lostPrograms.screen.change' : 'specs.lostPrograms.screen.add')}
      description={<p>{t(screen?.waits && screen.missing.length > 0 ? 'specs.lostPrograms.screen.changeText' : 'specs.lostPrograms.screen.addText')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        const first = faults.keys().next()
        if (!first.done) return focusOn(`${id}-${first.value}`)
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(screen ? 'specs.lostPrograms.save' : 'specs.lostPrograms.screen.add')} />}
    >
      <Text id={`${id}-name`} label={t('specs.lostPrograms.screen.name')} hint={t('specs.lostPrograms.screen.nameHint')} fault={fault('name')} value={form.name} busy={busy} focus onChange={(v) => change({ name: v })} />
      <Text id={`${id}-place`} label={t('specs.lostPrograms.screen.place')} hint={t('specs.lostPrograms.screen.placeHint')} fault={fault('place')} value={form.place} busy={busy} onChange={(place) => change({ place })} />
      <Group legend={t('specs.lostPrograms.screen.fields')} hint={t('specs.lostPrograms.screen.fieldsHint')} add={t('specs.lostPrograms.screen.addField')} count={form.fields.length} max={L.fields} busy={busy} onAdd={() => add('fields')}>
        {form.fields.map((f, n) => (
          <div key={f.id} className={`${ROW} sm:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1fr)_auto]`} role="group" aria-label={t('specs.lostPrograms.screen.fieldNo', { number: formatNumber(n + 1) })} data-lost-field-row="">
            <Text id={`${id}-field-${f.id}-name`} label={t('specs.lostPrograms.screen.fieldName')} fault={fault(`field-${f.id}-name`)} value={f.name} busy={busy} onChange={(v) => field(f.id, { name: v })} />
            <Field id={`${id}-field-${f.id}-kind`} label={t('specs.lostPrograms.screen.fieldKind')}>
              <select id={`${id}-field-${f.id}-kind`} className={SPECS_FIELD} value={f.kind} disabled={busy} onChange={(event) => field(f.id, { kind: event.target.value as ProgramFieldKind })}>
                {PROGRAM_FIELD_KINDS.map((kind) => <option key={kind} value={kind}>{t(FIELD_KIND_KEYS[kind])}</option>)}
              </select>
            </Field>
            {hasLength(f.kind) ? <Text id={`${id}-field-${f.id}-maxLength`} label={t('specs.lostPrograms.screen.fieldLength')} fault={fault(`field-${f.id}-maxLength`)} value={f.maxLength} busy={busy} inputMode="numeric" onChange={(maxLength) => field(f.id, { maxLength })} /> : <span aria-hidden="true" className="hidden sm:block" />}
            <TakeAway label={t('specs.lostPrograms.screen.takeAway', { name: f.name || t('specs.lostPrograms.screen.fieldNo', { number: formatNumber(n + 1) }) })} busy={busy} onClick={() => change({ fields: form.fields.filter((r) => r.id !== f.id) })} />
            {f.kind === 'choice' && <div className="min-w-0 sm:col-span-full"><Text id={`${id}-field-${f.id}-options`} label={t('specs.lostPrograms.screen.fieldOptions')} hint={t('specs.lostPrograms.oneALine')} fault={fault(`field-${f.id}-options`)} value={f.options} busy={busy} rows={3} onChange={(options) => field(f.id, { options })} /></div>}
          </div>
        ))}
      </Group>
      <Group legend={t('specs.lostPrograms.screen.buttons')} hint={t('specs.lostPrograms.screen.buttonsHint')} add={t('specs.lostPrograms.screen.addButton')} count={form.buttons.length} max={L.buttons} busy={busy} onAdd={() => add('buttons')}>
        <datalist id={`${id}-screens`}>{screens.map((s) => <option key={s} value={s} />)}</datalist>
        {form.buttons.map((b, n) => (
          <div key={b.id} className={`${ROW} sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]`} role="group" aria-label={t('specs.lostPrograms.screen.buttonNo', { number: formatNumber(n + 1) })} data-lost-button-row="">
            <Text id={`${id}-button-${b.id}-name`} label={t('specs.lostPrograms.screen.buttonName')} fault={fault(`button-${b.id}-name`)} value={b.name} busy={busy} onChange={(v) => button(b.id, { name: v })} />
            <Text id={`${id}-button-${b.id}-leadsTo`} label={t('specs.lostPrograms.screen.buttonLeads')} fault={fault(`button-${b.id}-leadsTo`)} value={b.leadsTo} busy={busy} list={`${id}-screens`} onChange={(leadsTo) => button(b.id, { leadsTo })} />
            <TakeAway label={t('specs.lostPrograms.screen.takeAway', { name: b.name || t('specs.lostPrograms.screen.buttonNo', { number: formatNumber(n + 1) }) })} busy={busy} onClick={() => change({ buttons: form.buttons.filter((r) => r.id !== b.id) })} />
          </div>
        ))}
      </Group>
      <Group legend={t('specs.lostPrograms.screen.messages')} hint={t('specs.lostPrograms.screen.messagesHint')} add={t('specs.lostPrograms.screen.addMessage')} count={form.messages.length} max={L.messages} busy={busy} onAdd={() => add('messages')}>
        {form.messages.map((m, n) => (
          <div key={m.id} className={`${ROW} sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]`} role="group" aria-label={t('specs.lostPrograms.screen.messageNo', { number: formatNumber(n + 1) })} data-lost-message-row="">
            <Text id={`${id}-message-${m.id}-text`} label={t('specs.lostPrograms.screen.messageText')} fault={fault(`message-${m.id}-text`)} value={m.text} busy={busy} onChange={(v) => message(m.id, { text: v })} />
            <Text id={`${id}-message-${m.id}-when`} label={t('specs.lostPrograms.screen.messageWhen')} fault={fault(`message-${m.id}-when`)} value={m.when} busy={busy} onChange={(when) => message(m.id, { when })} />
            <TakeAway label={t('specs.lostPrograms.screen.takeAway', { name: m.text || t('specs.lostPrograms.screen.messageNo', { number: formatNumber(n + 1) }) })} busy={busy} onClick={() => change({ messages: form.messages.filter((r) => r.id !== m.id) })} />
          </div>
        ))}
      </Group>
      <BothChanged
        fields={[
          theirs.name !== undefined && [t('specs.lostPrograms.screen.name'), theirs.name],
          theirs.place !== undefined && [t('specs.lostPrograms.screen.place'), theirs.place],
          theirs.fields !== undefined && [t('specs.lostPrograms.screen.fields'), theirs.fields.map((f) => f.name).join('\n')],
          theirs.buttons !== undefined && [t('specs.lostPrograms.screen.buttons'), theirs.buttons.map((b) => b.name).join('\n')],
          theirs.messages !== undefined && [t('specs.lostPrograms.screen.messages'), theirs.messages.map((m) => m.text).join('\n')],
        ]}
      />
      <LostProblemNotice problem={problem} orgSlug={orgSlug} />
    </SettingsDialog>
  )
}

// ── a tried value ───────────────────────────────────────────────────────────

export function TryDialog({ client, params, orgSlug, program, screen, field: about = '', onClose, onStale, onSaved }: ScreenDialogProps & { screen: ProgramScreenJson; field?: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [field, setField] = useState(about || screen.fields[0]?.name || '')
  const [value, setValue] = useState('')
  const [taken, setTaken] = useState<boolean | null>(null)
  const [answer, setAnswer] = useState('')
  const [pictureId, setPictureId] = useState('')
  const [touched, setTouched] = useState(false)
  const { busy, problem, run } = useChange(onStale)
  const keyOf = useRequestKey()
  const tooLong = (text: string, max: number): Words | null => (text.length > max ? { key: 'specs.lostPrograms.form.tooLong', values: { max: formatNumber(max) } } : null)
  const valueFault = tooLong(value, L.valueChars)
  const answerFault = tooLong(answer.trim(), L.textChars)
  const save = () =>
    run(async () => {
      const body = { field, value, taken: taken!, answer: answer.trim() || null, pictureId: pictureId || null }
      onSaved(await client.call('specs.lostPrograms.addTry', { params: { ...params, programId: program.id, screenId: screen.id }, body }, { idempotencyKey: keyOf(body) }), screen.id)
    })
  return (
    <SettingsDialog
      name="lost-try"
      title={t('specs.lostPrograms.try.add')}
      description={<p>{t('specs.lostPrograms.try.text')}</p>}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (valueFault) return focusOn(`${id}-value`)
        if (taken === null) return focusOn(`${id}-taken`)
        if (answerFault) return focusOn(`${id}-answer`)
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.lostPrograms.try.add')} />}
    >
      <Field id={`${id}-field`} label={t('specs.lostPrograms.try.field')}>
        <select id={`${id}-field`} className={SPECS_FIELD} value={field} disabled={busy} autoFocus={about === ''} onChange={(event) => setField(event.target.value)}>
          {screen.fields.map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
        </select>
      </Field>
      <Text id={`${id}-value`} label={t('specs.lostPrograms.try.value')} hint={t('specs.lostPrograms.try.valueHint')} fault={touched ? valueFault : null} value={value} busy={busy} focus={about !== ''} onChange={setValue} />
      <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={touched && taken === null ? `${id}-taken-fault` : undefined}>
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.lostPrograms.try.result')}</legend>
        {([true, false] as const).map((choice) => (
          <label key={String(choice)} className="flex min-w-0 items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-taken`} id={choice ? `${id}-taken` : undefined} className="size-4 shrink-0 accent-[var(--accent)]" checked={taken === choice} disabled={busy} onChange={() => setTaken(choice)} data-lost-taken={choice ? 'yes' : 'no'} />
            {t(choice ? 'specs.lostPrograms.try.taken' : 'specs.lostPrograms.try.refused')}
          </label>
        ))}
        {touched && taken === null && <p id={`${id}-taken-fault`} className="text-label-sm text-destructive">{t('specs.lostPrograms.try.resultMissing')}</p>}
      </fieldset>
      <Text id={`${id}-answer`} label={t('specs.lostPrograms.try.answer')} hint={t('specs.lostPrograms.try.answerHint')} fault={touched ? answerFault : null} value={answer} busy={busy} onChange={setAnswer} />
      {screen.pictures.length > 0 && (
        <Field id={`${id}-picture`} label={t('specs.lostPrograms.try.picture')}>
          <select id={`${id}-picture`} className={SPECS_FIELD} value={pictureId} disabled={busy} onChange={(event) => setPictureId(event.target.value)}>
            <option value="">{t('specs.lostPrograms.try.noPicture')}</option>
            {screen.pictures.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      )}
      <LostProblemNotice problem={problem} orgSlug={orgSlug} />
    </SettingsDialog>
  )
}

// ── notes ───────────────────────────────────────────────────────────────────

export type NoteDialogOf = { kind: 'wish' | 'question' } | { kind: 'aside'; key: string; words: string } | { kind: 'answer'; note: ProgramNote }

const NOTE_WORDS = {
  wish: { title: 'specs.lostPrograms.note.wish', label: 'specs.lostPrograms.note.wishLabel', missing: 'specs.lostPrograms.note.missing', save: 'specs.lostPrograms.note.wish' },
  question: { title: 'specs.lostPrograms.note.question', label: 'specs.lostPrograms.note.questionLabel', missing: 'specs.lostPrograms.note.missing', save: 'specs.lostPrograms.note.question' },
  aside: { title: 'specs.lostPrograms.aside.title', label: 'specs.lostPrograms.aside.label', missing: 'specs.lostPrograms.aside.missing', save: 'specs.lostPrograms.aside.save' },
  answer: { title: 'specs.lostPrograms.note.answerTitle', label: 'specs.lostPrograms.note.answerLabel', missing: 'specs.lostPrograms.note.answerMissing', save: 'specs.lostPrograms.note.answerSave' },
} as const

/** A wish, a question, its answer, or why an entry of the list is set aside: one text. */
export function NoteDialog({ client, params, orgSlug, programId, of, onClose, onStale, onSaved }: DialogProps & { programId: string; of: NoteDialogOf; onSaved(program: LostProgram): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(of.kind === 'answer' ? (of.note.answer ?? '') : '')
  const [touched, setTouched] = useState(false)
  const { busy, problem, run } = useChange(onStale)
  const keyOf = useRequestKey()
  const words = NOTE_WORDS[of.kind]
  const max = of.kind === 'answer' ? L.answerChars : L.noteChars
  const fault: Words | null = text.trim() === '' ? { key: words.missing } : text.trim().length > max ? { key: 'specs.lostPrograms.form.tooLong', values: { max: formatNumber(max) } } : null
  const save = () =>
    run(async () => {
      const at = { ...params, programId }
      if (of.kind === 'answer') return onSaved(await client.call('specs.lostPrograms.updateNote', { params: { ...at, noteId: of.note.id }, body: { done: true, answer: text.trim(), seenDoneAt: of.note.doneAt } }))
      const body = of.kind === 'aside' ? { kind: of.kind, key: of.key, text: text.trim() } : { kind: of.kind, text: text.trim() }
      onSaved(await client.call('specs.lostPrograms.addNote', { params: at, body }, { idempotencyKey: keyOf(body) }))
    })
  return (
    <SettingsDialog
      name="lost-note"
      title={t(words.title)}
      {...(of.kind === 'aside' ? { description: <p className="wrap-anywhere">{of.words}</p> } : of.kind === 'answer' ? { description: <p className="wrap-anywhere" dir="auto">{of.note.text}</p> } : {})}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return focusOn(`${id}-text`)
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(words.save)} />}
    >
      <Text id={`${id}-text`} label={t(words.label)} fault={touched ? fault : null} value={text} busy={busy} rows={3} focus onChange={setText} />
      <LostProblemNotice problem={problem} orgSlug={orgSlug} />
    </SettingsDialog>
  )
}
