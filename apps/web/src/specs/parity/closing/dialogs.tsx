/**
 * RPL-9: the dialogs of closing an old system: a point, its proof, closing the system and opening it again, a later date,
 * what came of it, and what goes away.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import {
  CLOSING_DATE_KINDS,
  CLOSING_KINDS,
  CLOSING_LIMITS,
  CLOSING_ROLES,
  closingDetailsOf,
  createIdempotencyKey,
  ExternalUrl,
  needsSecondPerson,
  type Closing,
  type ClosingDate,
  type ClosingDateKind,
  type ClosingKind,
  type ClosingList,
  type ClosingPoint,
  type ClosingRole,
  type SpecProjectMember,
} from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../../components/parts'
import { SPECS_FIELD } from '../../components/SpecsScreen'
import { useEditVersion } from '../../edit-version'
import { FILE_ACCEPT } from '../../comments/CommentAttachments'
import { attachmentFailure, attachmentFailureKey, uploadAttachment } from '../../editor/attachments/upload'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import type { ParityProblem } from '../model'
import { describedBy, Field } from '../parts'
import { closingProblem, DATE_KIND_KEYS, dayOf, DETAIL_KEYS, fileFault, KIND_KEYS, pointBody, pointChange, pointFaults, pointForm, ROLE_KEYS, stateOf, type Fault, type PointField } from './model'

const AREA = `${SPECS_FIELD} min-h-16 py-2`
export interface ClosingParams {
  orgId: string
  projectId: string
  planId: string
}
export interface DialogProps {
  client: SpecsClient
  params: ClosingParams
  onClose(): void
  onSaved(closing: Closing): void
  /** What the page shows is no longer what is there: it reads again, and the dialog stays with what was typed. */
  onStale(): void
}

/** One request at a time; its problem stays until the next. */
export function useSave(onStale: () => void, problemOf: (error: unknown) => ParityProblem = closingProblem) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const running = useRef(false)
  async function run(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      const found = problemOf(error)
      setProblem(found)
      if (found.stale) onStale()
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, run, setProblem }
}

/** The same request keeps its key, so that one that got through although its answer was lost is not done twice; another gets a new one. */
export function useKey(): (body: unknown) => string {
  const last = useRef<{ said: string; key: string } | null>(null)
  return (body) => {
    const said = JSON.stringify(body)
    if (last.current?.said !== said) last.current = { said, key: createIdempotencyKey() }
    return last.current.key
  }
}

function Buttons({ busy, onClose, save }: { busy: boolean; onClose(): void; save: string }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-closing-save="">{busy ? t('specs.parity.form.saving') : save}</PrimaryButton>
    </>
  )
}
const focusOn = (id: string) => document.getElementById(id)?.focus()
const chars = (text: string) => text.trim().length

/** A text field with its hint and its fault; the faults show once somebody tried to save. */
export function Text({ id, label, hint, fault, value, busy, long = false, focus = false, onChange }: { id: string; label: string; hint?: string; fault?: string | null; value: string; busy: boolean; long?: boolean; focus?: boolean; onChange(value: string): void }) {
  const common = { id, value, disabled: busy, autoFocus: focus, 'aria-invalid': fault ? true : undefined, 'aria-describedby': describedBy(id, hint !== undefined, !!fault) } as const
  return (
    <Field id={id} label={label} hint={hint} fault={fault ?? null}>
      {long ? <textarea {...common} rows={2} className={AREA} onChange={(event) => onChange(event.target.value)} /> : <input {...common} autoComplete="off" className={SPECS_FIELD} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  )
}

function Choice<T extends string>({ id, label, hint, value, busy, options, onChange }: { id: string; label: string; hint?: string; value: T; busy: boolean; options: ReadonlyArray<readonly [T, string]>; onChange(value: T): void }) {
  return (
    <Field id={id} label={label} hint={hint}>
      <select id={id} className={`${SPECS_FIELD} max-w-full`} value={value} disabled={busy} aria-describedby={describedBy(id, hint !== undefined, false)} onChange={(event) => onChange(event.target.value as T)}>
        {options.map(([v, words]) => <option key={v} value={v}>{words}</option>)}
      </select>
    </Field>
  )
}

/** One of a few, each with its words. */
function Radios<T extends string>({ name, legend, value, busy, options, onChange }: { name: string; legend: string; value: T; busy: boolean; options: ReadonlyArray<readonly [T, string]>; onChange(value: T): void }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1.5 text-label-sm font-medium">{legend}</legend>
      <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-1.5">
        {options.map(([v, words]) => (
          <label key={v} className="inline-flex items-center gap-2 text-label-sm">
            <input type="radio" name={name} value={v} className="size-4 shrink-0" checked={value === v} disabled={busy} onChange={() => onChange(v)} />
            {words}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

// ---- a point ----

const HINTS: Partial<Record<PointField, string>> = { why: 'specs.closing.point.whyHint', where: 'specs.closing.point.whereHint', readers: 'specs.closing.point.readersHint', otherSide: 'specs.closing.point.otherSideHint' }

/** A point as its form sends it. */
const pointFields = (point: ClosingPoint) => {
  const { details, ...rest } = pointBody(pointForm(point))
  return { ...rest, ...details }
}

export function PointDialog({ client, params, point, members, onClose, onSaved, onStale }: DialogProps & { point?: ClosingPoint; members: readonly Pick<SpecProjectMember, 'userId' | 'displayName'>[] }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const keyOf = useKey()
  // what the person changed is told from the point as it was when the dialog opened
  const [opened] = useState(point)
  const versionOf = useEditVersion(point, pointFields)
  const [form, setForm] = useState(() => pointForm(point))
  const [touched, setTouched] = useState(false)
  const set = (field: PointField) => (value: string) => setForm((now) => ({ ...now, [field]: value }))
  const faults = pointFaults(form)
  const words = (f: Fault | undefined) => (f && touched ? t(f.key, f.max === undefined ? {} : { max: formatNumber(f.max) }) : null)
  const unnamed = t('specs.members.unnamed')
  const { owner } = opened ?? {}
  const people = [...members.map((m) => [m.userId, m.displayName ?? unnamed] as const), ...(owner?.userId && !members.some((m) => m.userId === owner.userId) ? [[owner.userId, owner.name ?? unnamed] as const] : [])]
  const field = (name: 'why' | 'where' | 'readers' | 'otherSide') => <Text key={name} id={`${id}-${name}`} label={t(DETAIL_KEYS[name])} hint={t(HINTS[name]!)} fault={words(faults[name])} value={form[name]} busy={busy} onChange={set(name)} />

  const save = () =>
    run(async () => {
      if (!opened) {
        const body = pointBody(form)
        return onSaved(await client.call('specs.closing.addPoint', { params, body }, { idempotencyKey: keyOf(body) }))
      }
      const body = pointChange(opened, form, opened.version)
      if (!body) return onClose()
      onSaved(await client.call('specs.closing.updatePoint', { params: { ...params, pointId: opened.id }, body: { ...body, version: versionOf(opened, point ?? opened, { ...body, ...body.details }) } }))
    })
  return (
    <SettingsDialog
      name="closing-point"
      title={t(opened ? 'specs.closing.point.editTitle' : 'specs.closing.point.addTitle')}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        const wrong = (Object.keys(form) as PointField[]).find((f) => faults[f])
        if (wrong) return focusOn(`${id}-${wrong}`)
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(opened ? 'specs.parity.form.save' : 'specs.closing.point.addSave')} />}
    >
      <Text id={`${id}-name`} label={t('specs.closing.point.name')} hint={t('specs.closing.point.nameHint')} fault={words(faults.name)} value={form.name} busy={busy} focus onChange={set('name')} />
      <Choice id={`${id}-kind`} label={t('specs.closing.point.kind')} value={form.kind} busy={busy} options={CLOSING_KINDS.map((k) => [k, t(KIND_KEYS[k])] as const)} onChange={(kind: ClosingKind) => setForm((now) => ({ ...now, kind }))} />
      {closingDetailsOf(form.kind).map((name) =>
        name === 'keepYears' ? (
          <Field key={name} id={`${id}-keepYears`} label={t(DETAIL_KEYS.keepYears)} hint={t('specs.closing.point.yearsHint')} fault={words(faults.keepYears)}>
            <input id={`${id}-keepYears`} inputMode="numeric" autoComplete="off" className={`${SPECS_FIELD} sm:w-32`} value={form.keepYears} disabled={busy} onChange={(event) => set('keepYears')(event.target.value)} aria-invalid={words(faults.keepYears) ? true : undefined} aria-describedby={describedBy(`${id}-keepYears`, true, words(faults.keepYears) !== null)} />
          </Field>
        ) : (
          field(name)
        ),
      )}
      <Text id={`${id}-note`} label={t('specs.closing.point.note')} fault={words(faults.note)} value={form.note} busy={busy} long onChange={set('note')} />
      <Text id={`${id}-unknown`} label={t('specs.closing.point.unknown')} hint={t('specs.closing.point.unknownHint')} fault={words(faults.unknown)} value={form.unknown} busy={busy} long onChange={set('unknown')} />
      <Choice id={`${id}-owner`} label={t('specs.closing.point.owner')} value={form.ownerId} busy={busy} options={[['', t('specs.closing.point.nobody')], ...people]} onChange={set('ownerId')} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- a proof ----

type ProofKind = NonNullable<ClosingPoint['proof']>['kind']
const proofFields = ({ proof }: ClosingPoint) => ({ proof: proof && { kind: proof.kind, text: proof.text } })

export function ProofDialog({ client, params, point, alone, onlyYou, onClose, onSaved, onStale, onHalf }: DialogProps & { point: ClosingPoint; alone: boolean; /** Nobody else can check a proof yet. */ onlyYou: boolean; onHalf(closing: Closing): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run, setProblem } = useSave(onStale)
  const [kind, setKind] = useState<ProofKind>(point.proof?.kind ?? 'text')
  const [text, setText] = useState(point.proof?.text ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [step, setStep] = useState<{ phase: 'uploading' | 'checking'; percent: number } | null>(null)
  const [touched, setTouched] = useState(false)
  // the point changes with each part that got through: the next try goes on from there
  const known = useRef(point)
  const versionOf = useEditVersion(point, proofFields)
  const input = useRef<HTMLInputElement>(null)
  const textFault =
    text.trim() === ''
      ? t(kind === 'link' ? 'specs.closing.proof.linkMissing' : 'specs.closing.proof.textMissing')
      : chars(text) > CLOSING_LIMITS.proofChars
        ? t('specs.closing.tooLong', { max: formatNumber(CLOSING_LIMITS.proofChars) })
        : kind === 'link' && !ExternalUrl.safeParse(text.trim()).success
          ? t('specs.closing.proof.linkWrong')
          : null
  const wrongFile = kind === 'file' ? fileFault(file) : null
  // a file that cannot be the proof is said at once, a missing one when somebody tries to save
  const fileShown = wrongFile && (touched || file) ? t(wrongFile) : null
  const second = needsSecondPerson(point.kind) && !alone

  const prove = async (proof: { kind: ProofKind; text: string } | null) => {
    const answer = await client.call('specs.closing.prove', { params: { ...params, pointId: point.id }, body: { version: versionOf(known.current, point.version > known.current.version ? point : known.current, { proof }), proof } })
    known.current = answer.list?.points.find((p) => p.id === point.id) ?? known.current
    return answer
  }
  const save = () =>
    run(async () => {
      const answer = await prove({ kind, text: text.trim() })
      if (kind !== 'file') return onSaved(answer)
      // the proof says that a file comes; the page shows it as missing until it is there
      onHalf(answer)
      try {
        setStep({ phase: 'uploading', percent: 0 })
        await uploadAttachment({ client }, { orgId: params.orgId, projectId: params.projectId, targetType: 'closing_point', targetId: point.id }, file!, { onProgress: (e) => setStep({ phase: e.phase === 'checking' ? 'checking' : 'uploading', percent: e.percent ?? 0 }) })
        onSaved(await client.call('specs.closing.get', { params }))
      } catch (error) {
        setProblem({ key: attachmentFailureKey(attachmentFailure(error).reason) })
      } finally {
        setStep(null)
      }
    })
  return (
    <SettingsDialog
      name="closing-proof"
      title={t('specs.closing.proof.dialogTitle')}
      description={<p className="wrap-anywhere">{point.name}</p>}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (textFault) return focusOn(`${id}-text`)
        if (wrongFile) return focusOn(`${id}-file`)
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.closing.proof.save')} />}
    >
      <Radios<ProofKind> name={`${id}-kind`} legend={t('specs.closing.proof.kind')} value={kind} busy={busy} options={[['text', t('specs.closing.proof.kindText')], ['link', t('specs.closing.proof.kindLink')], ['file', t('specs.closing.proof.kindFile')]]} onChange={setKind} />
      <Text id={`${id}-text`} label={t(kind === 'link' ? 'specs.closing.proof.link' : kind === 'file' ? 'specs.closing.proof.about' : 'specs.closing.proof.text')} hint={t(kind === 'link' ? 'specs.closing.proof.linkHint' : kind === 'file' ? 'specs.closing.proof.aboutHint' : 'specs.closing.proof.textHint')} fault={touched ? textFault : null} value={text} busy={busy} long={kind !== 'link'} onChange={setText} />
      {kind === 'file' && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <input
            ref={input}
            type="file"
            hidden
            accept={FILE_ACCEPT}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const picked = event.target.files?.[0]
              // the same file can be chosen again after it was changed
              event.target.value = ''
              if (picked) setFile(picked)
            }}
            data-closing-file-input=""
          />
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <SecondaryButton id={`${id}-file`} className="gap-2" disabled={busy} onClick={() => input.current?.click()} aria-describedby={describedBy(`${id}-file`, true, fileShown !== null)} data-closing-choose=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t('specs.closing.proof.choose')}</SecondaryButton>
            <span className="min-w-0 text-label-sm wrap-anywhere" aria-live="polite">{step ? (step.phase === 'checking' ? t('specs.workItems.attachments.checking') : t('specs.workItems.attachments.uploading', { percent: step.percent })) : (file?.name ?? '')}</span>
          </div>
          <p id={`${id}-file-hint`} className="text-label-sm text-foreground/70">{t(point.proof ? 'specs.closing.proof.fileReplaces' : 'specs.closing.proof.fileHint')}</p>
          {fileShown && <p id={`${id}-file-fault`} className="text-label-sm text-destructive">{fileShown}</p>}
        </div>
      )}
      {second && <p className="text-label-sm text-foreground/70">{t(onlyYou ? 'specs.closing.proof.secondNobody' : stateOf(point) === 'done' ? 'specs.closing.proof.secondAgain' : 'specs.closing.proof.secondHint')}</p>}
      {point.proof && <SecondaryButton className="w-fit" disabled={busy} onClick={() => void run(async () => onSaved(await prove(null)))} data-closing-take-back="">{t('specs.closing.proof.takeBack')}</SecondaryButton>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- closing ----

export function CloseDialog({ client, params, closing, list, now, onClose, onSaved, onStale }: DialogProps & { closing: Closing; list: ClosingList; now: Date }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const [on, setOn] = useState(() => dayOf(now))
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const open = list.points.filter((p) => !p.done)
  const keeps = list.points.filter((p) => p.kind === 'data_keep')
  const onFault = on === '' || on > dayOf(now) ? t('specs.closing.close.dayWrong') : null
  const reasonFault = open.length === 0 ? null : reason.trim() === '' ? t('specs.closing.close.reasonMissing') : chars(reason) > CLOSING_LIMITS.reasonChars ? t('specs.closing.tooLong', { max: formatNumber(CLOSING_LIMITS.reasonChars) }) : null
  return (
    <SettingsDialog
      name="closing-close"
      title={t('specs.closing.close.title', { name: closing.old.name })}
      description={<p>{t(closing.old.readOnly ? 'specs.closing.close.text' : 'specs.closing.close.textSame')}</p>}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (onFault) return focusOn(`${id}-on`)
        if (reasonFault) return focusOn(`${id}-reason`)
        void run(async () => onSaved(await client.call('specs.closing.close', { params, body: { version: list.version, on, ...(open.length > 0 ? { reason: reason.trim() } : {}) } })))
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.closing.close.save')} />}
    >
      <Field id={`${id}-on`} label={t('specs.closing.close.day')} fault={touched ? onFault : null}>
        <input id={`${id}-on`} type="date" min="2000-01-01" max={dayOf(now)} className={`${SPECS_FIELD} sm:w-48`} value={on} disabled={busy} autoFocus onChange={(event) => setOn(event.target.value)} aria-invalid={touched && onFault ? true : undefined} aria-describedby={describedBy(`${id}-on`, false, touched && onFault !== null)} />
      </Field>
      {open.length > 0 && (
        <>
          <div className="min-w-0 rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-closing-open={open.length}>
            <p className="font-medium">{t('specs.closing.close.open', { count: open.length, formatted: formatNumber(open.length) })}</p>
            <ul className="max-h-40 list-disc overflow-y-auto pl-5">{open.map((p) => <li key={p.id} className="wrap-anywhere">{p.name}</li>)}</ul>
          </div>
          <Text id={`${id}-reason`} label={t('specs.closing.close.reason')} hint={t('specs.closing.close.reasonHint')} fault={touched ? reasonFault : null} value={reason} busy={busy} long onChange={setReason} />
        </>
      )}
      {keeps.length > 0 && <p className="text-label-sm text-foreground/80">{t('specs.closing.close.dates')}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Asks before the system is opened again, or before a point or a later date goes. */
export type Asked = { kind: 'reopen' } | { kind: 'point'; point: ClosingPoint } | { kind: 'date'; date: ClosingDate }
const ASKED = {
  reopen: { title: 'specs.closing.reopen.title', text: 'specs.closing.reopen.text', save: 'specs.closing.reopen.save' },
  point: { title: 'specs.closing.point.deleteTitle', text: 'specs.closing.point.deleteText', save: 'specs.closing.delete' },
  date: { title: 'specs.closing.date.deleteTitle', text: 'specs.closing.date.deleteText', save: 'specs.closing.delete' },
} as const
export function AskDialog({ client, params, asked, list, onClose, onSaved, onStale }: DialogProps & { asked: Asked; list: ClosingList }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSave(onStale)
  const words = ASKED[asked.kind]
  const name = asked.kind === 'point' ? asked.point.name : asked.kind === 'date' ? asked.date.name : null
  const go = () =>
    run(async () =>
      onSaved(
        asked.kind === 'reopen'
          ? await client.call('specs.closing.reopen', { params, body: { version: list.version } })
          : asked.kind === 'point'
            ? await client.call('specs.closing.deletePoint', { params: { ...params, pointId: asked.point.id } })
            : await client.call('specs.closing.deleteDate', { params: { ...params, dateId: asked.date.id } }),
      ),
    )
  const Go = asked.kind === 'reopen' ? PrimaryButton : DangerButton
  return (
    <SettingsDialog
      name="closing-ask"
      title={t(words.title)}
      description={
        <>
          {name && <p className="font-medium wrap-anywhere">{name}</p>}
          <p>{t(words.text)}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} autoFocus>{t('specs.project.cancel')}</SecondaryButton>
          <Go onClick={() => void go()} disabled={busy} aria-disabled={busy} data-closing-yes={asked.kind}>{busy ? t('specs.closing.busy') : t(words.save)}</Go>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- later dates ----

const EVERY = Array.from({ length: CLOSING_LIMITS.everyYears }, (_, n) => n + 1)
export function DateDialog({ client, params, date, points, now, alone, onlyYou, onClose, onSaved, onStale }: DialogProps & { date?: ClosingDate; points: readonly Pick<ClosingPoint, 'id' | 'name'>[]; now: Date; alone: boolean; onlyYou: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const keyOf = useKey()
  const [opened] = useState(date)
  const versionOf = useEditVersion(date)
  const [form, setForm] = useState(() => ({ kind: (date?.kind ?? 'read_sample') as ClosingDateKind, name: date?.name ?? '', dueOn: date?.dueOn ?? '', every: date?.everyYears ? String(date.everyYears) : '', role: (date?.role ?? 'admin') as ClosingRole, pointId: date?.pointId ?? '' }))
  const [touched, setTouched] = useState(false)
  const faults = {
    name: form.name.trim() === '' ? t('specs.closing.date.nameMissing') : chars(form.name) > CLOSING_LIMITS.nameChars ? t('specs.closing.tooLong', { max: formatNumber(CLOSING_LIMITS.nameChars) }) : null,
    dueOn: form.dueOn < '2000-01-01' || form.dueOn >= '2200-01-01' || form.dueOn.length !== 10 ? t('specs.closing.date.dayMissing') : null,
  }
  const save = () =>
    run(async () => {
      const said = { name: form.name.trim(), dueOn: form.dueOn, everyYears: form.every ? Number(form.every) : null, role: form.role, pointId: form.pointId || null }
      if (!opened) {
        const body = { kind: form.kind, ...said }
        return onSaved(await client.call('specs.closing.addDate', { params, body }, { idempotencyKey: keyOf(body) }))
      }
      // only what this person changed, so that what somebody else changed meanwhile stays
      const body = Object.fromEntries(Object.entries(said).filter(([key, value]) => value !== opened[key as keyof typeof said]))
      if (Object.keys(body).length === 0) return onClose()
      onSaved(await client.call('specs.closing.updateDate', { params: { ...params, dateId: opened.id }, body: { version: versionOf(opened, date ?? opened, body), ...body } }))
    })
  return (
    <SettingsDialog
      name="closing-date"
      title={t(opened ? 'specs.closing.date.editTitle' : 'specs.closing.date.addTitle')}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (faults.name) return focusOn(`${id}-name`)
        if (faults.dueOn) return focusOn(`${id}-due`)
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(opened ? 'specs.parity.form.save' : 'specs.closing.date.addSave')} />}
    >
      <Text id={`${id}-name`} label={t('specs.closing.date.name')} hint={t('specs.closing.date.nameHint')} fault={touched ? faults.name : null} value={form.name} busy={busy} focus onChange={(name) => setForm({ ...form, name })} />
      {!opened && <Choice id={`${id}-kind`} label={t('specs.closing.date.kind')} {...(form.kind === 'delete' && !alone ? { hint: t(onlyYou ? 'specs.closing.date.deleteNobody' : 'specs.closing.date.deleteHint') } : {})} value={form.kind} busy={busy} options={CLOSING_DATE_KINDS.map((k) => [k, t(DATE_KIND_KEYS[k])] as const)} onChange={(kind) => setForm({ ...form, kind })} />}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field id={`${id}-due`} label={t('specs.closing.date.day')} fault={touched ? faults.dueOn : null}>
          <input id={`${id}-due`} type="date" min={opened ? '2000-01-01' : dayOf(now)} max="2199-12-31" className={SPECS_FIELD} value={form.dueOn} disabled={busy} onChange={(event) => setForm({ ...form, dueOn: event.target.value })} aria-invalid={touched && faults.dueOn ? true : undefined} aria-describedby={describedBy(`${id}-due`, false, touched && faults.dueOn !== null)} />
        </Field>
        <Choice id={`${id}-every`} label={t('specs.closing.date.repeat')} value={form.every} busy={busy} options={[['', t('specs.closing.date.once')], ...EVERY.map((n) => [String(n), t('specs.closing.date.every', { count: n, formatted: formatNumber(n) })] as const)]} onChange={(every) => setForm({ ...form, every })} />
      </div>
      {!alone && <Choice id={`${id}-role`} label={t('specs.closing.date.role')} hint={t('specs.closing.date.roleHint')} value={form.role} busy={busy} options={CLOSING_ROLES.map((r) => [r, t(ROLE_KEYS[r])] as const)} onChange={(role) => setForm({ ...form, role })} />}
      {points.length > 0 && <Choice id={`${id}-point`} label={t('specs.closing.date.point')} value={form.pointId} busy={busy} options={[['', t('specs.closing.date.noPoint')], ...points.map((p) => [p.id, p.name] as const)]} onChange={(pointId) => setForm({ ...form, pointId })} />}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** It was done, or tried and did not work. */
export function DoneDialog({ client, params, date, alone, onlyYou, onClose, onSaved, onStale }: DialogProps & { date: ClosingDate; alone: boolean; onlyYou: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const [worked, setWorked] = useState<'yes' | 'no'>('yes')
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState(false)
  const fault = note.trim() === '' ? t('specs.closing.date.whatMissing') : chars(note) > CLOSING_LIMITS.checkChars ? t('specs.closing.tooLong', { max: formatNumber(CLOSING_LIMITS.checkChars) }) : null
  const after: ReactNode = worked === 'no' ? t('specs.closing.date.staysDue', { count: CLOSING_LIMITS.remindEveryDays, formatted: formatNumber(CLOSING_LIMITS.remindEveryDays) }) : date.everyYears ? t('specs.closing.date.comesBack') : date.kind === 'delete' && !alone ? t(onlyYou ? 'specs.closing.date.secondNobody' : 'specs.closing.date.secondHint') : null
  return (
    <SettingsDialog
      name="closing-done"
      title={t('specs.closing.date.doneTitle')}
      description={<p className="wrap-anywhere">{date.name}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return focusOn(`${id}-note`)
        void run(async () => onSaved(await client.call('specs.closing.doneDate', { params: { ...params, dateId: date.id }, body: { version: date.version, worked: worked === 'yes', note: note.trim() } })))
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.parity.form.save')} />}
    >
      <Radios<'yes' | 'no'> name={`${id}-worked`} legend={t('specs.closing.date.outcome')} value={worked} busy={busy} options={[['yes', t('specs.closing.date.worked')], ['no', t('specs.closing.date.failed')]]} onChange={setWorked} />
      <Text id={`${id}-note`} label={t('specs.closing.date.what')} hint={t('specs.closing.date.whatHint')} fault={touched ? fault : null} value={note} busy={busy} long onChange={setNote} />
      {after && <p className="text-label-sm text-foreground/70">{after}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
