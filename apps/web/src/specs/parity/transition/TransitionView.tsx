/**
 * RPL-3: the transition steps of a parity plan (`?view=steps`): what does not fit together, the table of steps, features
 * and kinds of record, and below it each step with its conditions and its way back. Editors change it here; everyone who
 * reads the project reads it, and prints it.
 */
import { useKeptMost } from '../../../shell/kept-place'
import { SPECS_LIST } from '../../components/specs-styles'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, FilePlus2, FileText, ListChecks, Pencil, Plus, Printer, Table2, Trash2, TriangleAlert } from 'lucide-react'
import type { ParityPlan, SpecProjectDetail, Transition, TransitionRecord, TransitionStep } from '@nexgile/platform-client'
import type { TransitionFinding } from '@nexgile/spec-model/transition'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { nameProps } from '../../../shell/display'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { ProjectEmpty } from '../../components/ProjectEmpty'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../../components/SpecsScreen'
import { useChoicesInAddress } from '../../hooks/useInAddress'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { placesPath, specPath } from '../../paths'
import { placeName } from '../../places/model'
import { shortList } from '../../places/parts'
import { useVersionTimes } from '../../versions/parts'
import type { ParityProblem } from '../model'
import { DeleteDialog, OwnerDialog, RecordDialog, StepDialog, useSave, UseDialog } from './dialogs'
import { findingKey, tableOf, transitionProblem, type TransitionTable as Table } from './model'
import { StepDay, TransitionTable, type CellRef } from './TransitionTable'

/** Rows of features the table begins with; the rest comes with a button, and all of them on paper. */
const ROWS = 100
const FILTERS = { all: 'specs.transition.filter.all', changing: 'specs.transition.filter.changing', problems: 'specs.transition.filter.problems' } as const
type Filter = keyof typeof FILTERS
const ALL_STEPS = { steps: 'all' } as const

type Dialog =
  | { kind: 'addStep' }
  | { kind: 'addRecord' }
  | { kind: 'changeStep' | 'deleteStep' | 'several'; step: string }
  | { kind: 'changeRecord' | 'deleteRecord'; record: string }
  | { kind: 'cell'; cell: CellRef }

/** Whether what a form is about is still in the plan. */
function isIn(d: Dialog, transition: Transition): boolean {
  const step = (id: string) => transition.steps.some((s) => s.id === id)
  if ('step' in d) return step(d.step)
  if ('record' in d) return transition.records.some((r) => r.id === d.record)
  if (!('cell' in d)) return true
  return step(d.cell.step) && (d.cell.kind === 'feature' ? transition.features.some((f) => f.itemId === d.cell.id) : transition.records.some((r) => r.id === d.cell.id))
}

/** What does not fit together, each in one sentence that names the step. */
export function Problems({ transition, findings }: { transition: Transition; findings: readonly TransitionFinding[] }) {
  const { t } = useTranslation()
  if (findings.length === 0) return null
  const step = new Map(transition.steps.map((s, n) => [s.id, t('specs.transition.stepOf', { number: formatNumber(n + 1), name: s.name })]))
  const record = new Map(transition.records.map((r) => [r.id, r.name]))
  const feature = new Map(transition.features.map((f) => [f.itemId, f.name]))
  return (
    <section aria-labelledby="transition-problems" className="flex min-w-0 flex-col gap-2 rounded-md border border-info/50 bg-info-tint px-4 py-3" data-transition-problems={findings.length}>
      <h3 id="transition-problems" className="flex items-center gap-2 text-label-sm font-semibold"><TriangleAlert aria-hidden="true" className="size-4 shrink-0" />{t('specs.transition.problem.title', { count: findings.length, formatted: formatNumber(findings.length) })}</h3>
      <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-label-sm">
        {findings.map((f, n) => (
          <li key={n} className="wrap-anywhere" data-transition-problem={f.kind}>
            {t(findingKey(f), { step: step.get(f.step), ...('record' in f ? { record: record.get(f.record) } : {}), ...('feature' in f ? { feature: feature.get(f.feature) } : {}), ...('before' in f ? { before: step.get(f.before) } : {}) })}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** One step with everything the table has no room for. */
function StepCard({ step, places, number, today, orgSlug, projectKey, mayEdit, mayMakeSpec, busy, onChange, onDelete, onSeveral, onSpec }: { step: TransitionStep; places: Transition['places']; number: number; today: boolean; orgSlug: string; projectKey: string; mayEdit: boolean; mayMakeSpec: boolean; busy: boolean; onChange(): void; onDelete(): void; onSeveral(): void; onSpec(): void }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const texts = [
    [t('specs.transition.step.entry'), step.entry],
    [t('specs.transition.step.exit'), step.exit],
    [t('specs.transition.step.wayBack'), step.wayBack],
  ] as const
  const name = t('specs.transition.stepOf', { number: formatNumber(number), name: step.name })
  const forPlaces = places.list.flatMap((p, n) => (step.places.includes(p.id) ? [placeName(p, n + 1, t)] : []))
  return (
    <li className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`} data-transition-step={step.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 id={`transition-step-${step.id}`} className="text-label-sm font-semibold wrap-anywhere">{number}. <span {...nameProps(step.name, 200)} />{today && <span className="ml-2 rounded bg-accent-tint px-1.5 font-medium text-accent">{t('specs.transition.today')}</span>}</h4>
          <p className="text-label-sm text-foreground/80">
            <StepDay step={step} day={day} />
            {step.doneOn && step.plannedOn && step.plannedOn !== step.doneOn && <> · {t('specs.transition.step.planned', { day: day(step.plannedOn) })}</>}
          </p>
        </div>
        {mayEdit && (
          <div className="flex min-w-0 flex-wrap gap-2" data-print-hide="">
            <SecondaryButton className="gap-2" onClick={onSeveral} disabled={busy} aria-label={t('specs.transition.use.severalOf', { step: name })} data-transition-several=""><ListChecks aria-hidden="true" className="size-4 shrink-0" />{t('specs.transition.use.severalButton')}</SecondaryButton>
            <SecondaryButton className="gap-2" onClick={onChange} disabled={busy} aria-label={t('specs.transition.step.changeOf', { step: name })} data-transition-change-step=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.head.change')}</SecondaryButton>
            <SecondaryButton className="gap-2" onClick={onDelete} disabled={busy} aria-label={t('specs.transition.step.deleteOf', { step: name })} data-transition-delete-step=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.head.delete')}</SecondaryButton>
          </div>
        )}
      </div>
      {forPlaces.length > 0 && (
        <p className="text-label-sm wrap-anywhere" data-transition-places={forPlaces.length}>
          {t('specs.places.step.for', { places: shortList(forPlaces, t) })}
          {step.doneOn && !step.placesAnswer && places.enabled && <> · {t('specs.places.step.open')} <ShellLink href={placesPath(orgSlug, projectKey)} aria-describedby={`transition-step-${step.id}`} className="text-accent underline underline-offset-2" data-transition-to-places="">{t('specs.places.step.openLink')}</ShellLink></>}
        </p>
      )}
      <dl className="grid min-w-0 gap-2 text-label-sm sm:grid-cols-3">
        {texts.map(([label, text]) => (
          <div key={label} className="min-w-0">
            <dt className="font-medium">{label}</dt>
            <dd className={`whitespace-pre-wrap wrap-anywhere ${text ? '' : 'text-foreground/70'}`}>{text ?? t('specs.transition.step.notWritten')}</dd>
          </div>
        ))}
      </dl>
      <div className="flex min-w-0 flex-wrap gap-2 text-label-sm" data-print-hide="">
        {step.spec ? (
          <ShellLink href={specPath(orgSlug, projectKey, step.spec.slug)} className="inline-flex min-w-0 items-center gap-1.5 text-accent hover:underline" data-transition-spec={step.spec.slug}><FileText aria-hidden="true" className="size-4 shrink-0" /><span className="min-w-0 wrap-anywhere">{step.spec.name}</span></ShellLink>
        ) : (
          mayMakeSpec && <SecondaryButton className="gap-2" onClick={onSpec} disabled={busy} aria-label={t('specs.transition.spec.makeOf', { step: name })} data-transition-make-spec=""><FilePlus2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.transition.spec.make')}</SecondaryButton>
        )}
      </div>
    </li>
  )
}

/** The rows the table shows. */
export function rowsOf(table: Table, filter: Filter): Pick<Table, 'features' | 'records'> {
  if (filter === 'all') return table
  const keep = <R extends { cells: Table['features'][number]['cells'] | Table['records'][number]['cells'] }>(rows: readonly R[]): R[] => rows.filter((r) => r.cells.some((c) => (filter === 'changing' ? c.rule.own : c.problems.length > 0)))
  return { features: keep(table.features), records: keep(table.records) }
}

export function TransitionView({ org, project, client, plan, seq }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'id' | 'key'>; client: SpecsClient; plan: ParityPlan; seq: number }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id, planId: plan.id }), [org.orgId, project.id, plan.id])
  const [data, setData] = useState<Transition | null>(null)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const [dialog, setDialog] = useState<{ of: Dialog; opened: Transition } | null>(null)
  const [{ steps: filter }, setFilter] = useChoicesInAddress<{ steps: Filter }>(ALL_STEPS, { steps: Object.keys(FILTERS) as Filter[] })
  const [rows, setRows] = useKeptMost('transition-steps', ROWS, filter)
  const [printing, setPrinting] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const round = useRef(0)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.transition.get', { params })
      if (mine !== round.current) return
      setData(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(transitionProblem(error))
    }
  }, [client, params])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read, seq])
  const { busy, problem: failed, run } = useSave(() => void read())
  const saved = (answer: Transition) => {
    // a read that started before this answer is older than it
    round.current += 1
    setData(answer)
    setDialog(null)
    setDone(null)
  }

  // the whole table is on the page before it goes to the printer
  useEffect(() => {
    if (!printing) return
    window.print()
    setPrinting(false)
  }, [printing])

  const table = useMemo(() => (data ? tableOf(data) : null), [data])
  if (!data || !table) return problem ? <SpecsProblemNotice problem={problem} onRetry={() => void read()} /> : <SkeletonRows rows={4} label={t('specs.parity.loading')} />

  const found = rowsOf(table, filter)
  const shown = printing ? found : { features: found.features.slice(0, rows), records: found.records }
  const more = found.features.length - shown.features.length
  const none = found.features.length + found.records.length === 0
  const now = table.today ? data.steps.findIndex((s) => s.id === table.today) : -1
  const common = { client, params, onClose: () => setDialog(null), onSaved: saved, onStale: () => void read() }

  function open(d: Dialog) {
    setDone(null)
    setDialog({ of: d, opened: data! })
  }
  const makeSpec = (s: TransitionStep) =>
    void run(async () => {
      const answer = await client.call('specs.transition.makeSpec', { params: { ...params, stepId: s.id }, body: {} })
      saved(answer)
      setDone(t('specs.transition.spec.made', { name: answer.steps.find((x) => x.id === s.id)?.spec?.name ?? s.name }))
    })

  function dialogOf(d: Dialog, opened: Transition) {
    if (d.kind === 'addStep') return <StepDialog {...common} steps={data!.steps} places={data!.places} />
    if (d.kind === 'addRecord') return <RecordDialog {...common} features={data!.features} />
    // what someone deleted while the form is open is shown as it was, so that what was typed is not lost; saving says it is gone
    const from = isIn(d, data!) ? data! : opened
    if ('record' in d) {
      const r = from.records.find((x) => x.id === d.record)!
      return d.kind === 'changeRecord' ? <RecordDialog {...common} features={from.features} record={r} /> : <DeleteDialog {...common} what={{ kind: 'record', record: r }} />
    }
    const at = d.kind === 'cell' ? d.cell : null
    const s = from.steps.find((x) => x.id === (d.kind === 'cell' ? d.cell.step : d.step))!
    if (d.kind === 'changeStep') return <StepDialog {...common} steps={from.steps} step={s} places={from.places} />
    if (d.kind === 'deleteStep') return <DeleteDialog {...common} what={{ kind: 'step', step: s }} />
    if (!at) return <UseDialog {...common} step={s} features={from.features} item={null} now={null} />
    const cells = tableOf(from)
    if (at.kind === 'feature') return <UseDialog {...common} step={s} features={from.features} item={at.id} now={cells.features.find((f) => f.feature.itemId === at.id)!.cells.find((c) => c.step === s.id)!.rule} />
    const row = cells.records.find((r) => r.record.id === at.id)!
    return <OwnerDialog {...common} step={s} record={row.record} now={row.cells.find((c) => c.step === s.id)!.rule} />
  }

  return (
    <div className="print-sheet flex min-w-0 flex-col gap-4" data-transition={data.steps.length} data-print-sheet="">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-label-lg font-semibold">{t('specs.transition.heading', { name: plan.name })}</h2>
          {data.steps.length > 0 && <p className="text-label-sm text-foreground/80" data-transition-now={now + 1}>{now < 0 ? t('specs.transition.nowBefore') : t('specs.transition.now', { step: t('specs.transition.stepOf', { number: formatNumber(now + 1), name: data.steps[now]!.name }), day: day(data.steps[now]!.doneOn!) })}</p>}
        </div>
        <div className="flex min-w-0 flex-wrap gap-2" data-print-hide="">
          {data.steps.length > 0 && <SecondaryButton className="gap-2" onClick={() => setPrinting(true)} data-transition-print=""><Printer aria-hidden="true" className="size-4 shrink-0" />{t('specs.transition.print')}</SecondaryButton>}
          {data.mayEdit && data.steps.length > 0 && <SecondaryButton className="gap-2" onClick={() => open({ kind: 'addRecord' })} data-transition-add-record=""><Table2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.transition.record.add')}</SecondaryButton>}
          {data.mayEdit && data.steps.length > 0 && <PrimaryButton className="gap-2" onClick={() => open({ kind: 'addStep' })} data-transition-add-step=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.transition.step.add')}</PrimaryButton>}
        </div>
      </div>
      {!data.enabled && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-transition-off="">{t('specs.transition.off')}</p>}
      <div role="status" data-press-result="" className="empty:hidden" data-print-hide="">{done && <p className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere" data-transition-done="">{done}</p>}</div>
      {(problem ?? failed) && <div data-print-hide=""><SpecsProblemNotice problem={problem ?? failed} onRetry={problem ? () => void read() : undefined} /></div>}

      {data.steps.length === 0 ? (
        <ProjectEmpty icon={ArrowDown} data-transition-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t('specs.transition.empty')}</p>
          {data.mayEdit && <PrimaryButton className="gap-2" onClick={() => open({ kind: 'addStep' })} data-transition-add-step=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.transition.step.addFirst')}</PrimaryButton>}
        </ProjectEmpty>
      ) : (
        <>
          <Problems transition={data} findings={table.findings} />
          <div className="flex min-w-0 flex-wrap items-end justify-between gap-3" data-print-hide="">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="transition-filter" className="text-label-sm font-medium">{t('specs.transition.filter.label')}</label>
              <select id="transition-filter" className={SPECS_FIELD} value={filter} onChange={(event) => setFilter({ steps: event.target.value as Filter })} data-transition-filter="">
                {(Object.keys(FILTERS) as Filter[]).map((f) => <option key={f} value={f}>{t(FILTERS[f])}</option>)}
              </select>
            </div>
            <p className="max-w-xl text-label-sm text-muted-foreground">{t(data.mayEdit ? 'specs.transition.hintEdit' : 'specs.transition.hint')}</p>
          </div>
          {none ? <p className="text-label-sm text-foreground/70" data-transition-no-rows="">{t(filter === 'all' ? 'specs.transition.noFeatures' : 'specs.transition.filter.none')}</p> : <TransitionTable transition={data} table={table} mayEdit={data.mayEdit} shown={shown} day={day} onOpen={(cell) => open({ kind: 'cell', cell })} />}
          {more > 0 && <div data-print-hide=""><SecondaryButton onClick={() => setRows(rows + ROWS)} data-transition-more={more}>{t('specs.transition.more', { count: more, formatted: formatNumber(more) })}</SecondaryButton></div>}
          {data.featuresLeftOut > 0 && <p className="text-label-sm text-foreground/70" data-transition-left-out={data.featuresLeftOut}>{t('specs.transition.leftOut', { count: data.featuresLeftOut, formatted: formatNumber(data.featuresLeftOut) })}</p>}

          {data.records.length > 0 && data.mayEdit && <RecordList records={data.records} transition={data} onChange={(r) => open({ kind: 'changeRecord', record: r.id })} onDelete={(r) => open({ kind: 'deleteRecord', record: r.id })} />}

          <section aria-labelledby="transition-steps" className="flex min-w-0 flex-col gap-3">
            <h3 id="transition-steps" className="text-label-sm font-semibold">{t('specs.transition.steps')}</h3>
            <ol className="flex min-w-0 flex-col gap-3">
              {data.steps.map((s, n) => (
                <StepCard
                  key={s.id}
                  step={s}
                  places={data.places}
                  number={n + 1}
                  today={s.id === table.today}
                  orgSlug={org.slug}
                  projectKey={project.key}
                  mayEdit={data.mayEdit}
                  mayMakeSpec={data.mayMakeSpec}
                  busy={busy}
                  onChange={() => open({ kind: 'changeStep', step: s.id })}
                  onDelete={() => open({ kind: 'deleteStep', step: s.id })}
                  onSeveral={() => open({ kind: 'several', step: s.id })}
                  onSpec={() => makeSpec(s)}
                />
              ))}
            </ol>
          </section>
        </>
      )}
      {dialog && dialogOf(dialog.of, dialog.opened)}
    </div>
  )
}

/** The names of features that a kind of record shows in the list. */
const NAMES_SHOWN = 3

/** The kinds of record with the features that change them, for the people who may change that. */
export function RecordList({ records, transition, onChange, onDelete }: { records: readonly TransitionRecord[]; transition: Transition; onChange(r: TransitionRecord): void; onDelete(r: TransitionRecord): void }) {
  const { t } = useTranslation()
  const name = new Map(transition.features.map((f) => [f.itemId, f.name]))
  // Three names, and how many the list leaves out: "4 features" with three names looks like a mistake.
  const changedBy = (features: readonly string[]): string => {
    if (features.length === 0) return t('specs.transition.record.byNobody')
    const names = features.slice(0, NAMES_SHOWN).map((id) => name.get(id)).join(', ')
    const formatted = formatNumber(features.length)
    if (features.length > NAMES_SHOWN) return t('specs.transition.record.byMore', { formatted, names, rest: formatNumber(features.length - NAMES_SHOWN) })
    return t('specs.transition.record.by', { count: features.length, formatted, names })
  }
  return (
    <section aria-labelledby="transition-records" className="flex min-w-0 flex-col gap-2" data-print-hide="">
      <h3 id="transition-records" className="text-label-sm font-semibold">{t('specs.transition.records')}</h3>
      <ul className={SPECS_LIST}>
        {records.map((r) => (
          <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2 text-label-sm" data-transition-kind={r.id}>
            <span className="min-w-0 wrap-anywhere">
              <span className="font-medium" {...nameProps(r.name, 200)} />
              <span className="text-foreground/70"> · {changedBy(r.features)}</span>
            </span>
            <span className="flex gap-2">
              <SecondaryButton className="h-8 gap-1.5 px-2" onClick={() => onChange(r)} aria-label={t('specs.transition.record.changeOf', { name: r.name })} data-transition-change-record=""><Pencil aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.parity.head.change')}</SecondaryButton>
              <SecondaryButton className="h-8 gap-1.5 px-2" onClick={() => onDelete(r)} aria-label={t('specs.transition.record.deleteOf', { name: r.name })} data-transition-delete-record=""><Trash2 aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.parity.head.delete')}</SecondaryButton>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
