/** PAS-2: the dialogs of the past work: another name, one of several, another phase or feature, one as two, and what is asked before it is read or taken back. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PAST_WORK_LIMITS, type PastWork, type PastWorkItem, type PastWorkLeft, type PastWorkPhase, type PastWorkTaken } from '@nexgile/platform-client'
import { amountText } from '../../typed-numbers'
import { formatDate, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { useWithoutPrice, WithoutPrice } from '../../agent/without-price'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SPECS_FIELD } from '../../components/SpecsScreen'
import { useSendOf } from '../../hooks/use-send'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { describedBy, Field } from '../../parity/parts'
import { amountOf, usd } from '../../recovery/model'
import { FeatureOptions, featureValue } from './FeatureCell'
import { budgetOffered, pastWorkProblem, seenOf, type Correction, type PastProblem } from './model'
import type { PastFeatures, PastParams, Send } from './use-past-work'

const L = PAST_WORK_LIMITS
const NEW = 'new'

interface DialogProps {
  send: Send
  onClose(): void
  /** It is done: what the page says of it. */
  onDone(said: string): void
}

/** One correction of a dialog: the dialog stays with what was typed while it is refused. */
function useCorrection({ send, onDone }: Pick<DialogProps, 'send' | 'onDone'>) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PastProblem | null>(null)
  const running = useRef(false)
  const go = async (correction: Correction, said: string) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    const found = await send(correction)
    running.current = false
    setBusy(false)
    if (found) setProblem(found)
    else onDone(said)
  }
  return { busy, problem, go }
}

function Ask({ name, title, description, busy, problem, save, saving, isOff = false, onSave, onClose, children }: { name: string; title: string; description?: ReactNode; busy: boolean; problem: PastProblem | null; save: string; saving?: string; isOff?: boolean; onSave(): void; onClose(): void; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name={name}
      title={title}
      description={description}
      busy={busy}
      onClose={onClose}
      onSubmit={onSave}
      scrollBody
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || isOff} aria-disabled={busy || isOff} data-past-save="">{busy ? (saving ?? t('specs.pastWork.saving')) : save}</PrimaryButton>
        </>
      }
    >
      {children}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** A name of one line. What is missing is said when somebody presses the button, not while they type. */
function NameField({ id, label, hint, value, max, busy, isMissing, onChange }: { id: string; label: string; hint?: string; value: string; max: number; busy: boolean; isMissing: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  const fault = isMissing ? t('specs.pastWork.name.missing') : null
  return (
    <Field id={id} label={label} {...(hint ? { hint } : {})} fault={fault}>
      <input id={id} dir="auto" autoComplete="off" className={SPECS_FIELD} value={value} maxLength={max} disabled={busy} onChange={(event) => onChange(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, hint !== undefined, fault !== null)} data-past-name="" />
    </Field>
  )
}

/** The items that a dialog is about, by name: a few of them, and how many more. */
const NAMED = 5
function About({ items }: { items: readonly Pick<PastWorkItem, 'id' | 'title'>[] }) {
  const { t } = useTranslation()
  const more = items.length - NAMED
  return (
    <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm" data-past-about={items.length}>
      {items.slice(0, NAMED).map((i) => <li key={i.id} className="wrap-anywhere" dir="auto">{i.title}</li>)}
      {more > 0 && <li className="text-muted-foreground">{t('specs.pastWork.andMore', { count: more })}</li>}
    </ul>
  )
}

// ---- another name ----

export function RenameDialog({ of, ...rest }: DialogProps & { of: { item: PastWorkItem } | { phase: PastWorkPhase } }) {
  const { t } = useTranslation()
  const id = useId()
  const isItem = 'item' in of
  const now = 'item' in of ? of.item.title : of.phase.name
  const [name, setName] = useState(now)
  const [touched, setTouched] = useState(false)
  const { busy, problem, go } = useCorrection(rest)
  const typed = name.trim()
  return (
    <Ask
      name="past-rename"
      title={t(isItem ? 'specs.pastWork.rename.item' : 'specs.pastWork.rename.phase')}
      busy={busy}
      problem={problem}
      save={t('specs.pastWork.rename.save')}
      onClose={rest.onClose}
      onSave={() => {
        setTouched(true)
        if (typed === '') return void document.getElementById(id)?.focus()
        if (typed === now) return rest.onClose()
        void go('item' in of ? { change: 'rename', item: seenOf(of.item), title: typed } : { change: 'rename_phase', phase: seenOf(of.phase), name: typed }, t('specs.pastWork.said.renamed'))
      }}
    >
      <NameField id={id} label={t('specs.pastWork.name.label')} value={name} max={'item' in of ? L.titleChars : L.phaseNameChars} busy={busy} isMissing={touched && typed === ''} onChange={setName} />
    </Ask>
  )
}

// ---- several as one ----

export function JoinDialog({ items, ...rest }: DialogProps & { items: readonly PastWorkItem[] }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(items[0]!.title)
  const [touched, setTouched] = useState(false)
  const { busy, problem, go } = useCorrection(rest)
  const typed = name.trim()
  return (
    <Ask
      name="past-join"
      title={t('specs.pastWork.join.title', { count: items.length })}
      description={<p>{t('specs.pastWork.join.text')}</p>}
      busy={busy}
      problem={problem}
      save={t('specs.pastWork.join.save')}
      onClose={rest.onClose}
      onSave={() => {
        setTouched(true)
        if (typed === '') return void document.getElementById(id)?.focus()
        void go({ change: 'join', items: items.map(seenOf), title: typed }, t('specs.pastWork.said.joined', { count: items.length }))
      }}
    >
      <About items={items} />
      <NameField id={id} label={t('specs.pastWork.name.label')} value={name} max={L.titleChars} busy={busy} isMissing={touched && typed === ''} onChange={setName} />
    </Ask>
  )
}

// ---- one as two ----

export function DivideDialog({ item, client, params, ...rest }: DialogProps & { item: PastWorkItem; client: SpecsClient; params: PastParams }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [whole, setWhole] = useState<PastWorkItem | null>(null)
  const [unread, setUnread] = useState<PastProblem | null>(null)
  const [round, setRound] = useState(0)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [name, setName] = useState('')
  const [touched, setTouched] = useState(false)
  const { busy, problem, go } = useCorrection(rest)
  const { orgId, projectId } = params
  useEffect(() => {
    let isOpen = true
    setUnread(null)
    client.call('specs.pastWork.item', { params: { orgId, projectId, itemId: item.id } }).then(
      (found) => isOpen && setWhole(found),
      (error: unknown) => isOpen && setUnread(pastWorkProblem(error)),
    )
    return () => {
      isOpen = false
    }
  }, [client, orgId, projectId, item.id, round])
  const typed = name.trim()
  const all = whole?.sources.length ?? 0
  const fault = !touched ? null : ticked.size === 0 ? t('specs.pastWork.divide.none') : ticked.size === all ? t('specs.pastWork.refused.oneLeft') : null
  const toggle = (sourceId: string) => setTicked((now) => {
    const next = new Set(now)
    if (!next.delete(sourceId)) next.add(sourceId)
    return next
  })
  return (
    <Ask
      name="past-divide"
      title={t('specs.pastWork.divide.title')}
      description={<p>{t('specs.pastWork.divide.text')}</p>}
      busy={busy}
      problem={problem}
      isOff={whole === null}
      save={t('specs.pastWork.divide.save')}
      onClose={rest.onClose}
      onSave={() => {
        setTouched(true)
        if (!whole || ticked.size === 0 || ticked.size === all) return
        if (typed === '') return void document.getElementById(id)?.focus()
        void go({ change: 'divide', item: seenOf(whole), sources: [...ticked], title: typed }, t('specs.pastWork.said.divided'))
      }}
    >
      {unread && <SpecsProblemNotice problem={unread} onRetry={() => setRound(round + 1)} />}
      {!whole && !unread && <SkeletonRows rows={3} label={t('specs.pastWork.loadingSources')} />}
      {whole && (
        <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={fault ? `${id}-sources-fault` : undefined}>
          <legend className="pb-1 text-label-sm font-medium">{t('specs.pastWork.divide.sources')}</legend>
          {whole.sources.map((s) => (
            <label key={s.id} className="flex min-h-9 min-w-0 items-start gap-2 py-1 text-label-sm pointer-coarse:min-h-11">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]" checked={ticked.has(s.id)} disabled={busy} onChange={() => toggle(s.id)} data-past-source-tick={s.id} />
              <span className="min-w-0 wrap-anywhere"><span className="text-muted-foreground"><bdi>{s.name}</bdi>, {formatDate(s.at, { locale })}</span> <bdi>{s.title}</bdi></span>
            </label>
          ))}
          {fault && <p id={`${id}-sources-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
        </fieldset>
      )}
      <NameField id={id} label={t('specs.pastWork.divide.name')} value={name} max={L.titleChars} busy={busy} isMissing={touched && typed === ''} onChange={setName} />
    </Ask>
  )
}

// ---- to another phase ----

export function MoveDialog({ items, phases, ...rest }: DialogProps & { items: readonly PastWorkItem[]; phases: readonly PastWorkPhase[] }) {
  const { t } = useTranslation()
  const id = useId()
  const same = items.every((i) => i.phaseId === items[0]!.phaseId) ? items[0]!.phaseId : null
  const open = phases.filter((p) => p.phaseId === null)
  const [to, setTo] = useState(() => (open.some((p) => p.id === same) ? same! : (open[0]?.id ?? NEW)))
  const [name, setName] = useState('')
  const [touched, setTouched] = useState(false)
  const { busy, problem, go } = useCorrection(rest)
  const typed = name.trim()
  return (
    <Ask
      name="past-move"
      title={t('specs.pastWork.move.title', { count: items.length })}
      busy={busy}
      problem={problem}
      save={t('specs.pastWork.move.save')}
      onClose={rest.onClose}
      onSave={() => {
        setTouched(true)
        if (to === NEW && typed === '') return void document.getElementById(`${id}-name`)?.focus()
        if (to === same) return rest.onClose()
        const seen = items.map(seenOf)
        const into = to === NEW ? typed : (phases.find((p) => p.id === to)?.name ?? '')
        void go(to === NEW ? { change: 'new_phase', items: seen, name: typed } : { change: 'move', items: seen, phase: to }, t('specs.pastWork.said.moved', { count: items.length, phase: into }))
      }}
    >
      <About items={items} />
      <Field id={id} label={t('specs.workItems.field.phase')}>
        <select id={id} className={SPECS_FIELD} value={to} disabled={busy} onChange={(event) => setTo(event.target.value)} data-past-phase-select="">
          {open.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {phases.length < L.phasesMost && <option value={NEW}>{t('specs.pastWork.move.newPhase')}</option>}
        </select>
      </Field>
      {to === NEW && <NameField id={`${id}-name`} label={t('specs.pastWork.move.newName')} value={name} max={L.phaseNameChars} busy={busy} isMissing={touched && typed === ''} onChange={setName} />}
    </Ask>
  )
}

export function JoinPhasesDialog({ phase, phases, ...rest }: DialogProps & { phase: PastWorkPhase; phases: readonly PastWorkPhase[] }) {
  const { t } = useTranslation()
  const id = useId()
  const others = phases.filter((p) => p.id !== phase.id && p.phaseId === null)
  const at = phases.indexOf(phase)
  // the one after it, or the one before the last
  const [other, setOther] = useState(() => (others.find((p) => phases.indexOf(p) > at) ?? others.at(-1))?.id ?? '')
  const { busy, problem, go } = useCorrection(rest)
  const found = others.find((p) => p.id === other)
  return (
    <Ask
      name="past-join-phases"
      title={t('specs.pastWork.joinPhases.title')}
      description={<p className="wrap-anywhere">{t('specs.pastWork.joinPhases.text', { phase: phase.name })}</p>}
      busy={busy}
      problem={problem}
      isOff={!found}
      save={t('specs.pastWork.joinPhases.save')}
      onClose={rest.onClose}
      onSave={() => found && void go({ change: 'join_phases', phase: seenOf(phase), with: seenOf(found) }, t('specs.pastWork.said.phasesJoined', { phase: phase.name }))}
    >
      <Field id={id} label={t('specs.pastWork.joinPhases.other')}>
        <select id={id} className={SPECS_FIELD} value={other} disabled={busy} onChange={(event) => setOther(event.target.value)} data-past-phase-select="">
          {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
    </Ask>
  )
}

// ---- another feature ----

export function FeatureDialog({ items, features, onAsk, ...rest }: DialogProps & { items: readonly PastWorkItem[]; features: PastFeatures; onAsk(): void }) {
  const { t } = useTranslation()
  const id = useId()
  useEffect(onAsk, [onAsk])
  const first = items[0]!.feature
  const same = items.every((i) => i.feature?.id === first?.id && i.feature?.name === first?.name) ? first : null
  const [chosen, setChosen] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [touched, setTouched] = useState(false)
  const { busy, problem, go } = useCorrection(rest)
  const to = chosen ?? featureValue(same, features)
  const typed = name.trim()
  return (
    <Ask
      name="past-feature"
      title={t('specs.pastWork.feature.title', { count: items.length })}
      busy={busy}
      problem={problem}
      save={t('specs.pastWork.feature.save')}
      onClose={rest.onClose}
      onSave={() => {
        setTouched(true)
        if (to === NEW && typed === '') return void document.getElementById(`${id}-name`)?.focus()
        if (chosen === null || to === 'now') return rest.onClose()
        void go({ change: 'feature', items: items.map(seenOf), feature: to === NEW ? { name: typed } : to === 'none' ? null : { id: to } }, t('specs.pastWork.said.feature', { count: items.length }))
      }}
    >
      <About items={items} />
      <Field id={id} label={t('specs.pastWork.feature.label')}>
        <select id={id} className={SPECS_FIELD} value={to} disabled={busy} onChange={(event) => setChosen(event.target.value)} data-past-feature-choice="">
          <FeatureOptions features={features} now={same} />
          <option value={NEW}>{t('specs.pastWork.feature.other')}</option>
        </select>
      </Field>
      {features === 'notRead' && <SpecsProblemNotice problem={{ key: 'specs.project.notRead.features', retryable: true }} onRetry={onAsk} />}
      {to === NEW && <NameField id={`${id}-name`} label={t('specs.pastWork.feature.otherName')} hint={t('specs.pastWork.feature.otherHint')} value={name} max={L.featureChars} busy={busy} isMissing={touched && typed === ''} onChange={setName} />}
    </Ask>
  )
}

// ---- the reading ----

/** What the reading may cost and how far back it goes, before the agent reads the first (or the next) piece of work. */
export function StartDialog({ client, params, past, onClose, onStale, onStarted }: { client: SpecsClient; params: PastParams; past: PastWork; onClose(): void; onStale(): void; onStarted(past: PastWork): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { reading } = past
  const { busy, problem, send } = useSendOf((error) => pastWorkProblem(error, locale), onStale)
  const [budget, setBudget] = useState(() => amountText(budgetOffered(reading)))
  const [since, setSince] = useState(reading?.since ?? '')
  const [touched, setTouched] = useState(false)
  const isUnpriced = useWithoutPrice(params.projectId)
  const amount = amountOf(budget)
  const spent = reading?.spentUsd ?? 0
  const fault = amount === null || amount < L.budgetMinUsd || amount > L.budgetMaxUsd ? t('specs.recovery.budget.wrong', { min: usd(L.budgetMinUsd), max: usd(L.budgetMaxUsd) }) : amount < spent ? t('specs.recovery.budget.belowSpent', { spent: usd(spent) }) : null
  const shown = touched ? fault : null
  const { estimate } = reading ?? { estimate: null }
  return (
    <Ask
      name="past-start"
      title={t(reading === null ? 'specs.pastWork.start.title' : reading.state === 'done' ? 'specs.pastWork.start.titleNew' : 'specs.pastWork.start.titleRest')}
      description={
        <>
          <p>{t(reading === null ? 'specs.pastWork.start.text' : 'specs.pastWork.start.textAgain')}</p>
          {estimate && !isUnpriced && <p>{t('specs.pastWork.start.estimate', { low: usd(estimate.lowUsd), high: usd(estimate.highUsd) })}</p>}
        </>
      }
      busy={busy}
      problem={problem}
      save={t(reading === null ? 'specs.pastWork.start.save' : 'specs.pastWork.start.continue')}
      saving={t('specs.pastWork.start.busy')}
      onClose={onClose}
      onSave={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => onStarted(await client.call('specs.pastWork.start', { params, body: { budgetUsd: amount!, since: since || null } })))
      }}
    >
      <Field id={id} label={t('specs.recovery.budget.label')} hint={spent > 0 ? t('specs.pastWork.start.hintSpent', { spent: usd(spent) }) : t('specs.pastWork.start.hint')} fault={shown}>
        <input id={id} inputMode="decimal" autoComplete="off" className={SPECS_FIELD} value={budget} disabled={busy} onChange={(event) => setBudget(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(id, true, shown !== null)} data-past-budget="" />
      </Field>
      {isUnpriced && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
      <Field id={`${id}-since`} label={t('specs.pastWork.start.since')} hint={t('specs.pastWork.start.sinceHint')}>
        <input id={`${id}-since`} type="date" className={SPECS_FIELD} value={since} disabled={busy} onChange={(event) => setSince(event.target.value)} aria-describedby={describedBy(`${id}-since`, true, false)} data-past-since="" />
      </Field>
    </Ask>
  )
}

// ---- taking back ----

export function TakeBackDialog({ client, params, past, onClose, onStale, onTaken }: { client: SpecsClient; params: PastParams; past: PastWork; onClose(): void; onStale(): void; onTaken(taken: PastWorkTaken): void }) {
  const { t, i18n } = useTranslation()
  const { busy, problem, send } = useSendOf((error) => pastWorkProblem(error, i18n.language || 'en'), onStale)
  const [changedToo, setChangedToo] = useState(false)
  return (
    <Ask
      name="past-take-back"
      title={t('specs.pastWork.takeBack.title')}
      description={<p>{t('specs.pastWork.takeBack.text', { count: past.changedSince })}</p>}
      busy={busy}
      problem={problem}
      save={t('specs.pastWork.takeBack.save')}
      saving={t('specs.pastWork.takeBack.busy')}
      onClose={onClose}
      onSave={() => void send(async () => onTaken(await client.call('specs.pastWork.takeBack', { params, body: changedToo ? { changedToo } : {} })))}
    >
      {past.allowed.includes('takeBackChanged') && (
        <label className="flex min-h-11 min-w-0 items-start gap-2 py-1.5 text-label-sm">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]" checked={changedToo} disabled={busy} onChange={(event) => setChangedToo(event.target.checked)} data-past-changed-too="" />
          <span className="min-w-0 wrap-anywhere">{t('specs.pastWork.takeBack.changedToo', { count: past.changedSince })}</span>
        </label>
      )}
    </Ask>
  )
}

// ---- what is left to build ----

export function MakeItemsDialog({ client, params, left, onClose, onStale, onMade }: { client: SpecsClient; params: PastParams; left: PastWorkLeft; onClose(): void; onStale(): void; onMade(keys: string[]): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { busy, problem, send } = useSendOf((error) => pastWorkProblem(error, locale), onStale)
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set())
  const chosen = left.items.filter((r) => !without.has(r.id))
  const toggle = (id: string) => setWithout((now) => {
    const next = new Set(now)
    if (!next.delete(id)) next.add(id)
    return next
  })
  return (
    <Ask
      name="past-make-items"
      title={t('specs.pastWork.left.title')}
      description={<p>{t('specs.pastWork.left.text')}</p>}
      busy={busy}
      problem={problem}
      isOff={chosen.length === 0}
      save={t('specs.pastWork.left.make', { count: chosen.length, number: formatNumber(chosen.length, { locale }) })}
      saving={t('specs.pastWork.left.busy')}
      onClose={onClose}
      onSave={() => void send(async () => onMade((await client.call('specs.pastWork.makeItems', { params, body: { requirements: chosen.map((r) => r.id) } })).items.map((i) => i.key)))}
    >
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {left.items.map((r) => (
          <li key={r.id}>
            <label className="flex min-h-11 min-w-0 items-start gap-2 py-2 text-label-sm">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]" checked={!without.has(r.id)} disabled={busy} onChange={() => toggle(r.id)} data-past-left={r.id} />
              <span className="min-w-0 wrap-anywhere">
                <bdi>{r.text}</bdi>
                <span className="block text-muted-foreground"><bdi>{r.feature.name}</bdi>, {t('specs.pastWork.left.without', { count: r.criteria, without: formatNumber(r.without, { locale }) })}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {left.requirements > left.items.length && <p className="text-label-sm text-muted-foreground">{t('specs.pastWork.left.first', { count: left.items.length })}</p>}
    </Ask>
  )
}
