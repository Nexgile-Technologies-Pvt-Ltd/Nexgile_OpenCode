/**
 * RPL-3: the dialogs of the transition steps: a step with its days, conditions and way back; the question what the later
 * steps do when its planned day moves; a kind of record; and what a step says about features or about a kind of record.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TRANSITION_LIMITS, TRANSITION_OWNERS, TRANSITION_SHARES, TRANSITION_USES, type Transition, type TransitionFeature, type TransitionOwner, type TransitionRecord, type TransitionShare, type TransitionStep, type TransitionUse } from '@nexgile/platform-client'
import type { TransitionFeatureRule, TransitionRecordRule } from '@nexgile/spec-model/transition'
import { unlessGone } from '../../specs-errors'
import { formatNumber } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { nameProps } from '../../../shell/display'
import { SpecsProblemNotice } from '../../components/parts'
import { BothChanged, SavedMeanwhile, useOpenedWith } from '../../components/SavedMeanwhile'
import { SPECS_FIELD } from '../../components/SpecsScreen'
import { useEditVersion } from '../../edit-version'
import { sendUnlessSo } from '../../hooks/already-so'
import { useRequestKey } from '../../hooks/useRequestKey'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { wordOf } from '../../places/model'
import { PlaceChecks } from '../../places/parts'
import { describedBy, Field } from '../parts'
import type { ParityProblem } from '../model'
import { laterSteps, OWNER_KEYS, placeOf, SHARE_KEYS, transitionProblem, USE_KEYS, withBelow } from './model'
import { holdsWords } from '../../../shell/find-words'

const AREA = `${SPECS_FIELD} min-h-16 py-2`
export interface TransitionParams {
  orgId: string
  projectId: string
  planId: string
}
interface DialogProps {
  client: SpecsClient
  params: TransitionParams
  onClose(): void
  onSaved(table: Transition): void
  /** What the page shows is no longer what is there: it reads the table again, and the dialog stays with what was typed. */
  onStale(): void
}

/** One request at a time; nothing is set once the dialog is closed. */
export function useSave(onStale: () => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const running = useRef(false)
  async function run(action: () => Promise<void>, onError?: (error: unknown) => boolean) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      if (!onError?.(error)) {
        const found = transitionProblem(error)
        setProblem(found)
        if (found.stale) onStale()
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, problem, run }
}

function Buttons({ busy, disabled = false, onClose, save, children }: { busy: boolean; disabled?: boolean; onClose(): void; save: string; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <>
      {children}
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={busy || disabled} aria-disabled={busy || disabled} data-transition-save="">{busy ? t('specs.parity.form.saving') : save}</PrimaryButton>
    </>
  )
}

const TEXTS = ['entry', 'exit', 'wayBack'] as const
const TEXT_KEYS = {
  entry: { label: 'specs.transition.step.entry', hint: 'specs.transition.step.entryHint' },
  exit: { label: 'specs.transition.step.exit', hint: 'specs.transition.step.exitHint' },
  wayBack: { label: 'specs.transition.step.wayBack', hint: 'specs.transition.step.wayBackHint' },
} as const

export function StepDialog({ client, params, steps, step, places, onClose, onSaved, onStale }: DialogProps & { steps: readonly TransitionStep[]; step?: TransitionStep; /** The places of the project a step can be for (RPL-7). */ places: Transition['places'] }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const keyFor = useRequestKey()
  const first = useRef(step)
  const versionOf = useEditVersion(step)
  const others = steps.filter((s) => s.id !== step?.id)
  const [touched, setTouched] = useState(false)
  const [form, setForm] = useState({
    name: step?.name ?? '',
    plannedOn: step?.plannedOn ?? '',
    doneOn: step?.doneOn ?? '',
    entry: step?.entry ?? '',
    exit: step?.exit ?? '',
    wayBack: step?.wayBack ?? '',
    after: step ? placeOf(steps, step.id) : (steps.at(-1)?.id ?? ''),
  })
  const [inPlaces, setInPlaces] = useState<ReadonlySet<string>>(() => new Set(step?.places))
  const placeIds = places.list.filter((p) => inPlaces.has(p.id)).map((p) => p.id)
  const [asked, setAsked] = useState<{ steps: number; days: number } | null>(null)
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm((now) => ({ ...now, [field]: event.target.value }))
  const name = form.name.trim()
  const tooLong = (field: (typeof TEXTS)[number]) => (form[field].trim().length > TRANSITION_LIMITS.textChars ? t('specs.transition.step.textTooLong', { max: formatNumber(TRANSITION_LIMITS.textChars) }) : null)
  const faults = { name: name === '' ? t('specs.transition.step.nameMissing') : name.length > TRANSITION_LIMITS.nameChars ? t('specs.transition.nameTooLong', { max: TRANSITION_LIMITS.nameChars }) : null, entry: tooLong('entry'), exit: tooLong('exit'), wayBack: tooLong('wayBack') }
  const wrong = (['name', ...TEXTS] as const).find((f) => faults[f] !== null)
  const words = (field: (typeof TEXTS)[number]) => form[field].trim() || null

  function save(later?: 'move' | 'keep') {
    return run(
      async () => {
        if (!step) {
          const body = { name, plannedOn: form.plannedOn || null, entry: words('entry'), exit: words('exit'), wayBack: words('wayBack'), after: form.after || null, ...(placeIds.length > 0 ? { places: placeIds } : {}) }
          return onSaved(await client.call('specs.transition.addStep', { params, body }, { idempotencyKey: keyFor(body) }))
        }
        // what the person changed, against the step as it was when the dialog opened
        const was = first.current!
        const body = {
          ...(name !== was.name ? { name } : {}),
          ...((form.plannedOn || null) !== was.plannedOn ? { plannedOn: form.plannedOn || null } : {}),
          ...((form.doneOn || null) !== was.doneOn ? { doneOn: form.doneOn || null } : {}),
          ...Object.fromEntries(TEXTS.filter((f) => words(f) !== was[f]).map((f) => [f, words(f)])),
          ...(form.after !== placeOf(steps, step.id) ? { after: form.after || null } : {}),
          ...(placeIds.length !== was.places.length || placeIds.some((p) => !was.places.includes(p)) ? { places: placeIds } : {}),
        }
        if (Object.keys(body).length === 0) return onClose()
        onSaved(
          await sendUnlessSo(
            body,
            () => client.call('specs.transition.updateStep', { params: { ...params, stepId: step.id }, body: { version: versionOf(was, step, body), ...body, ...(later ? { later } : {}) } }),
            () => client.call('specs.transition.get', { params }),
            (now) => ({ ...now.steps.find((s) => s.id === step.id), after: placeOf(now.steps, step.id) || null }),
          ),
        )
      },
      (error) => {
        const question = laterSteps(error)
        if (question) setAsked(question)
        return question !== null
      },
    )
  }

  if (asked) {
    return (
      <SettingsDialog
        key="later"
        name="transition-later"
        title={t('specs.transition.later.title')}
        description={<p>{t(asked.days > 0 ? 'specs.transition.later.textAfter' : 'specs.transition.later.textBefore', { count: asked.steps, formatted: formatNumber(asked.steps), days: t('specs.transition.later.days', { count: Math.abs(asked.days), formatted: formatNumber(Math.abs(asked.days)) }) })}</p>}
        busy={busy}
        onClose={() => setAsked(null)}
        actions={
          <>
            <SecondaryButton onClick={() => setAsked(null)} disabled={busy} data-transition-later="back">{t('specs.transition.later.back')}</SecondaryButton>
            <SecondaryButton onClick={() => void save('keep')} disabled={busy} data-transition-later="keep">{t('specs.transition.later.keep')}</SecondaryButton>
            <PrimaryButton onClick={() => void save('move')} disabled={busy} data-transition-later="move">{t('specs.transition.later.move')}</PrimaryButton>
          </>
        }
      >
        <SpecsProblemNotice problem={problem} />
      </SettingsDialog>
    )
  }
  return (
    <SettingsDialog
      key="step"
      name="transition-step"
      title={t(step ? 'specs.transition.step.changeTitle' : 'specs.transition.step.addTitle')}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (wrong) return document.getElementById(`${id}-${wrong}`)?.focus()
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(step ? 'specs.parity.form.save' : 'specs.transition.step.add')} />}
    >
      <Field id={`${id}-name`} label={t('specs.transition.step.name')} fault={touched ? faults.name : null}>
        <input id={`${id}-name`} autoFocus className={SPECS_FIELD} value={form.name} disabled={busy} onChange={set('name')} aria-invalid={touched && faults.name ? true : undefined} aria-describedby={describedBy(`${id}-name`, false, touched && faults.name !== null)} data-transition-name="" />
      </Field>
      <div className="flex min-w-0 flex-wrap gap-3">
        <Field id={`${id}-planned`} label={t('specs.transition.step.plannedOn')}>
          <input id={`${id}-planned`} type="date" min="2000-01-01" max="2099-12-31" className={SPECS_FIELD} value={form.plannedOn} disabled={busy} onChange={set('plannedOn')} data-transition-planned="" />
        </Field>
        {step && (
          <Field id={`${id}-done`} label={t('specs.transition.step.doneOn')}>
            <input id={`${id}-done`} type="date" min="2000-01-01" max="2099-12-31" className={SPECS_FIELD} value={form.doneOn} disabled={busy} onChange={set('doneOn')} data-transition-done="" />
          </Field>
        )}
      </div>
      {others.length > 0 && (
        <Field id={`${id}-after`} label={t('specs.transition.step.place')}>
          <select id={`${id}-after`} className={SPECS_FIELD} value={form.after} disabled={busy} onChange={set('after')} data-transition-after="">
            <option value="">{t('specs.transition.step.placeFirst')}</option>
            {others.map((s) => <option key={s.id} value={s.id}>{t('specs.transition.step.placeAfter', { name: s.name })}</option>)}
          </select>
        </Field>
      )}
      {TEXTS.map((f) => (
        <Field key={f} id={`${id}-${f}`} label={t(TEXT_KEYS[f].label)} hint={t(TEXT_KEYS[f].hint)} fault={faults[f]}>
          <textarea id={`${id}-${f}`} rows={2} className={AREA} value={form[f]} disabled={busy} onChange={set(f)} aria-invalid={faults[f] ? true : undefined} aria-describedby={describedBy(`${id}-${f}`, true, faults[f] !== null)} data-transition-text={f} />
        </Field>
      ))}
      {places.list.length > 0 && (places.enabled || placeIds.length > 0) && (
        <PlaceChecks legend={t('specs.places.step.places', { word: wordOf(places.word, t) })} hint={t('specs.places.step.placesHint')} places={places.list} chosen={inPlaces} busy={busy} onChange={setInPlaces} />
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Deleting a step, or a kind of record. */
export function DeleteDialog({ client, params, what, onClose, onSaved, onStale }: DialogProps & { what: { kind: 'step'; step: TransitionStep } | { kind: 'record'; record: TransitionRecord } }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSave(onStale)
  const step = what.kind === 'step'
  const name = step ? what.step.name : what.record.name
  const remove = () =>
    run(async () => {
      const now = await unlessGone(step ? client.call('specs.transition.deleteStep', { params: { ...params, stepId: what.step.id } }) : client.call('specs.transition.deleteRecord', { params: { ...params, recordId: what.record.id } }))
      if (now) return onSaved(now)
      onStale()
      onClose()
    })
  return (
    <SettingsDialog
      name="transition-delete"
      title={t(step ? 'specs.transition.step.deleteTitle' : 'specs.transition.record.deleteTitle', { name })}
      description={<p>{t(step ? 'specs.transition.step.deleteText' : 'specs.transition.record.deleteText')}</p>}
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton onClick={() => void remove()} disabled={busy} aria-disabled={busy} data-transition-delete-confirm="">{busy ? t('specs.transition.deleting') : t('specs.parity.head.delete')}</DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** The features of the table to tick, with a search; those ticked stay in the list. */
function FeatureChecks({ legend, features, chosen, busy, onChange }: { legend: string; features: readonly TransitionFeature[]; chosen: ReadonlySet<string>; busy: boolean; onChange(next: ReadonlySet<string>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [q, setQ] = useState('')
  const shown = features.filter((f) => chosen.has(f.itemId) || holdsWords(q, f.name))
  const all = shown.length > 0 && shown.every((f) => chosen.has(f.itemId))
  const put = (ids: readonly string[], on: boolean) => {
    const next = new Set(chosen)
    for (const f of ids) if (on) next.add(f)
    else next.delete(f)
    onChange(next)
  }
  if (features.length === 0) return <p className="text-label-sm text-foreground/70">{t('specs.transition.noFeatures')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Field id={`${id}-q`} label={t('specs.parity.pair.search')}>
        <input id={`${id}-q`} type="search" className={SPECS_FIELD} value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} data-transition-search="" />
      </Field>
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="mb-1 text-label-sm font-medium">{legend}</legend>
        {shown.length > 1 && (
          <label className="flex min-w-0 items-center gap-2 border-b border-border px-1 py-1 text-label-sm">
            <input type="checkbox" className="size-4 shrink-0" checked={all} disabled={busy} onChange={(event) => put(shown.map((f) => f.itemId), event.target.checked)} data-transition-tick-all="" />
            {t('specs.transition.tickAll', { count: shown.length, formatted: formatNumber(shown.length) })}
          </label>
        )}
        {shown.map((f) => (
          <label key={f.itemId} className="flex min-w-0 items-start gap-2 rounded px-1 py-1 text-label-sm hover:bg-foreground/5" style={{ marginInlineStart: `${Math.min(f.depth - 1, 4)}rem` }}>
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={chosen.has(f.itemId)} disabled={busy} onChange={(event) => put([f.itemId], event.target.checked)} data-transition-tick={f.itemId} />
            <span className="min-w-0 wrap-anywhere" {...nameProps(f.name, 200)} />
          </label>
        ))}
        {shown.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.parity.pair.noMatch', { words: q.trim() })}</p>}
      </fieldset>
    </div>
  )
}

export function RecordDialog({ client, params, features, record, onClose, onSaved, onStale }: DialogProps & { features: readonly TransitionFeature[]; record?: TransitionRecord }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const keyFor = useRequestKey()
  // what the person changed is told from the record as it was when the dialog opened
  const [opened] = useState(record)
  const versionOf = useEditVersion(record)
  const [touched, setTouched] = useState(false)
  const [name, setName] = useState(record?.name ?? '')
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(record?.features))
  const text = name.trim()
  const fault = text === '' ? t('specs.transition.record.nameMissing') : text.length > TRANSITION_LIMITS.nameChars ? t('specs.transition.nameTooLong', { max: TRANSITION_LIMITS.nameChars }) : null
  const tooMany = chosen.size > TRANSITION_LIMITS.perRequest
  return (
    <SettingsDialog
      name="transition-record"
      title={t(record ? 'specs.transition.record.changeTitle' : 'specs.transition.record.addTitle')}
      description={<p>{t('specs.transition.record.intro')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return document.getElementById(`${id}-name`)?.focus()
        if (tooMany) return
        void run(async () => {
          const features = [...chosen]
          if (!record || !opened) return onSaved(await client.call('specs.transition.addRecord', { params, body: { name: text, features } }, { idempotencyKey: keyFor([text, features]) }))
          const sameFeatures = features.length === opened.features.length && features.every((f) => opened.features.includes(f))
          const body = { ...(text !== opened.name ? { name: text } : {}), ...(sameFeatures ? {} : { features }) }
          if (Object.keys(body).length === 0) return onClose()
          onSaved(await client.call('specs.transition.updateRecord', { params: { ...params, recordId: record.id }, body: { version: versionOf(opened, record, body), ...body } }))
        })
      }}
      actions={<Buttons busy={busy} disabled={tooMany} onClose={onClose} save={t(record ? 'specs.parity.form.save' : 'specs.transition.record.add')} />}
    >
      <Field id={`${id}-name`} label={t('specs.transition.record.name')} hint={t('specs.transition.record.nameHint')} fault={touched ? fault : null}>
        <input id={`${id}-name`} autoFocus className={SPECS_FIELD} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} aria-invalid={touched && fault ? true : undefined} aria-describedby={describedBy(`${id}-name`, true, touched && fault !== null)} data-transition-name="" />
      </Field>
      <FeatureChecks legend={t('specs.transition.record.features')} features={features} chosen={chosen} busy={busy} onChange={setChosen} />
      {tooMany && <p role="alert" className="text-label-sm text-destructive">{t('specs.transition.tooMany', { max: TRANSITION_LIMITS.perRequest })}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function Radio({ name, value, checked, busy, onChange, label, hint, data }: { name: string; value: string; checked: boolean; busy: boolean; onChange(): void; label: string; hint?: string; data: string }) {
  return (
    <label className="flex min-w-0 items-start gap-2 rounded px-1 py-1 text-label-sm hover:bg-foreground/5">
      <input type="radio" name={name} value={value} className="mt-0.5 size-4 shrink-0" checked={checked} disabled={busy} onChange={onChange} data-transition-choice={data} />
      <span className="min-w-0"><span className="block">{label}</span>{hint && <span className="block text-foreground/70">{hint}</span>}</span>
    </label>
  )
}

/** Where people use one feature (and, if they like, everything below it) in a step, or several features at once. */
export function UseDialog({ client, params, step, features, item, now, onClose, onSaved, onStale }: DialogProps & { step: TransitionStep; features: readonly TransitionFeature[]; item: string | null; now: (TransitionFeatureRule & { own: boolean }) | null }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const { send, isTold } = useOpenedWith(step.features)
  const [first] = useState(step.features)
  const one = item ? features.find((f) => f.itemId === item) : undefined
  const saysOf = (of: TransitionStep['features'], itemId: string) => {
    const rule = of.find((f) => f.itemId === itemId)
    return rule ? [t(USE_KEYS[rule.use]), rule.groups].filter(Boolean).join(': ') : t('specs.transition.asBefore')
  }
  const family = item ? withBelow(features, item) : []
  const [below, setBelow] = useState(false)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [use, setUse] = useState<TransitionUse | 'before' | null>(now ? (now.own ? now.use : 'before') : null)
  const [groups, setGroups] = useState(now?.own ? (now.groups ?? '') : '')
  const [touched, setTouched] = useState(false)
  const items = item ? (below ? family.map((f) => f.itemId) : [item]) : [...chosen]
  const fault = use === 'both' && groups.trim() === '' ? t('specs.transition.use.groupsMissing') : use === 'both' && groups.trim().length > TRANSITION_LIMITS.groupsChars ? t('specs.transition.nameTooLong', { max: TRANSITION_LIMITS.groupsChars }) : null
  const tooMany = items.length > TRANSITION_LIMITS.perRequest
  return (
    <SettingsDialog
      name="transition-use"
      title={one ? t('specs.transition.use.title', { feature: one.name, step: step.name }) : t('specs.transition.use.several', { step: step.name })}
      busy={busy}
      wide={item ? true : 'lg'}
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return document.getElementById(`${id}-groups`)?.focus()
        if (use === null || items.length === 0 || tooMany) return
        const said = { items, use: use === 'before' ? null : use, ...(use === 'both' ? { groups: groups.trim() } : {}) }
        void run(async () =>
          onSaved(await send((seen) => client.call('specs.transition.set', { params: { ...params, stepId: step.id }, body: { features: { ...said, was: seen.filter((f) => items.includes(f.itemId)).map(({ itemId, use, groups }) => ({ itemId, use, groups })) } } }))),
        )
      }}
      actions={<Buttons busy={busy} disabled={use === null || items.length === 0 || tooMany} onClose={onClose} save={t('specs.parity.form.save')} />}
    >
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.transition.use.legend')}</legend>
        <Radio name={`${id}-use`} value="before" checked={use === 'before'} busy={busy} onChange={() => setUse('before')} label={t('specs.transition.asBefore')} hint={t('specs.transition.asBeforeHint')} data="before" />
        {TRANSITION_USES.map((u) => <Radio key={u} name={`${id}-use`} value={u} checked={use === u} busy={busy} onChange={() => setUse(u)} label={t(USE_KEYS[u])} hint={u === 'off' ? t('specs.transition.use.offHint') : undefined} data={u} />)}
      </fieldset>
      {use === 'both' && (
        <Field id={`${id}-groups`} label={t('specs.transition.use.groups')} hint={t('specs.transition.use.groupsHint')} fault={touched ? fault : null}>
          <input id={`${id}-groups`} className={SPECS_FIELD} value={groups} disabled={busy} onChange={(event) => setGroups(event.target.value)} aria-invalid={touched && fault ? true : undefined} aria-describedby={describedBy(`${id}-groups`, true, touched && fault !== null)} data-transition-groups="" />
        </Field>
      )}
      {item && family.length > 1 && (
        <label className="flex min-w-0 items-start gap-2 text-label-sm">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={below} disabled={busy} onChange={(event) => setBelow(event.target.checked)} data-transition-below="" />
          {t('specs.transition.use.below', { count: family.length - 1, formatted: formatNumber(family.length - 1) })}
        </label>
      )}
      {!item && <FeatureChecks legend={t('specs.transition.features')} features={features} chosen={chosen} busy={busy} onChange={setChosen} />}
      {tooMany && <p role="alert" className="text-label-sm text-destructive">{t('specs.transition.tooMany', { max: TRANSITION_LIMITS.perRequest })}</p>}
      <SpecsProblemNotice problem={problem} />
      {isTold && (
        <BothChanged
          fields={features.filter((f) => items.includes(f.itemId)).map((f) => {
            const now = saysOf(step.features, f.itemId)
            return now !== saysOf(first, f.itemId) && [f.name, now]
          })}
        />
      )}
    </SettingsDialog>
  )
}

const COPIED: ReadonlySet<TransitionShare> = new Set(['copies', 'copies_back', 'both_ways'])
const BACK: ReadonlySet<TransitionShare> = new Set(['copies_back', 'both_ways'])

/** Who owns a kind of record in a step, and what the other system gets of it. */
export function OwnerDialog({ client, params, step, record, now, onClose, onSaved, onStale }: DialogProps & { step: TransitionStep; record: TransitionRecord; now: TransitionRecordRule & { own: boolean } }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSave(onStale)
  const there = now.own ? { owner: now.owner, share: now.share, delay: now.delay, conflict: now.conflict } : null
  const { send, isTold } = useOpenedWith(there)
  const [owner, setOwner] = useState<TransitionOwner | 'before'>(now.own ? now.owner : 'before')
  const [share, setShare] = useState<TransitionShare>(now.share)
  const [delay, setDelay] = useState(now.delay ?? '')
  const [conflict, setConflict] = useState(now.conflict ?? '')
  const one = owner === 'old' || owner === 'new'
  const asksDelay = one && COPIED.has(share)
  const asksConflict = owner === 'both' || (one && BACK.has(share))
  const faults = {
    delay: asksDelay && delay.trim().length > TRANSITION_LIMITS.delayChars ? t('specs.transition.nameTooLong', { max: TRANSITION_LIMITS.delayChars }) : null,
    conflict: asksConflict && conflict.trim().length > TRANSITION_LIMITS.conflictChars ? t('specs.transition.step.textTooLong', { max: formatNumber(TRANSITION_LIMITS.conflictChars) }) : null,
  }
  return (
    <SettingsDialog
      name="transition-owner"
      title={t('specs.transition.owner.title', { record: record.name, step: step.name })}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        const wrong = faults.delay ? 'delay' : faults.conflict ? 'conflict' : null
        if (wrong) return document.getElementById(`${id}-${wrong}`)?.focus()
        const rule = owner === 'before' ? null : { owner, share: one ? share : ('none' as const), delay: asksDelay ? delay.trim() || null : null, conflict: asksConflict ? conflict.trim() || null : null }
        void run(async () => onSaved(await send((was) => client.call('specs.transition.set', { params: { ...params, stepId: step.id }, body: { records: { ids: [record.id], rule, was } } }))))
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.parity.form.save')} />}
    >
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.transition.owner.legend')}</legend>
        <Radio name={`${id}-owner`} value="before" checked={owner === 'before'} busy={busy} onChange={() => setOwner('before')} label={t('specs.transition.asBefore')} hint={t('specs.transition.asBeforeHint')} data="before" />
        {TRANSITION_OWNERS.map((o) => <Radio key={o} name={`${id}-owner`} value={o} checked={owner === o} busy={busy} onChange={() => setOwner(o)} label={t(OWNER_KEYS[o])} hint={o === 'both' ? t('specs.transition.owner.bothHint') : undefined} data={o} />)}
      </fieldset>
      {one && (
        <Field id={`${id}-share`} label={t(owner === 'old' ? 'specs.transition.share.ofNew' : 'specs.transition.share.ofOld')}>
          <select id={`${id}-share`} className={SPECS_FIELD} value={share} disabled={busy} onChange={(event) => setShare(event.target.value as TransitionShare)} data-transition-share="">
            {TRANSITION_SHARES.map((s) => <option key={s} value={s}>{t(SHARE_KEYS[owner][s])}</option>)}
          </select>
        </Field>
      )}
      {asksDelay && (
        <Field id={`${id}-delay`} label={t('specs.transition.record.delay')} hint={t('specs.transition.record.delayHint')} fault={faults.delay}>
          <input id={`${id}-delay`} className={SPECS_FIELD} value={delay} disabled={busy} onChange={(event) => setDelay(event.target.value)} aria-invalid={faults.delay ? true : undefined} aria-describedby={describedBy(`${id}-delay`, true, faults.delay !== null)} data-transition-delay="" />
        </Field>
      )}
      {asksConflict && (
        <Field id={`${id}-conflict`} label={t('specs.transition.record.conflict')} hint={t('specs.transition.record.conflictHint')} fault={faults.conflict}>
          <textarea id={`${id}-conflict`} rows={2} className={AREA} value={conflict} disabled={busy} onChange={(event) => setConflict(event.target.value)} aria-invalid={faults.conflict ? true : undefined} aria-describedby={describedBy(`${id}-conflict`, true, faults.conflict !== null)} data-transition-conflict="" />
        </Field>
      )}
      <SpecsProblemNotice problem={problem} />
      {isTold && <SavedMeanwhile>{there && [t(OWNER_KEYS[there.owner]), there.owner !== 'both' && t(SHARE_KEYS[there.owner][there.share]), there.delay, there.conflict].filter(Boolean).join('\n')}</SavedMeanwhile>}
    </SettingsDialog>
  )
}
