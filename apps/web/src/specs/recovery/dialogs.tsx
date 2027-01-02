/**
 * RPO-7.3: the dialogs of a long recovery run: its plan, what it may cost, the steps that somebody confirms, and what
 * changes in one of its areas.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RECOVERY_LIMITS, type AutomationOfferId, type ModelWord, type ProjectModelWords, type RecoveryArea, type RecoveryRun, type RecoveryRunList, type UpdateRecoveryAreaBody } from '@nexgile/platform-client'
import { amountText } from '../typed-numbers'
import { formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag, useSetFlag } from '../../shell/flags'
import { usesRepositories, type UsesRepository } from '../code-uses/CodeUsesPage'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { FirstWeek, switchOnFirstWeek, useFirstWeek, type FirstWeekAnswer } from '../automations/FirstWeek'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { sendUnlessSo } from '../hooks/already-so'
import { useRequestKey } from '../hooks/useRequestKey'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { mayChooseModel } from '../model-words/model-words'
import { useModelWords } from '../model-words/use-model-words'
import { budgetOffered } from '../old-specs/model'
import { describedBy, Field } from '../parity/parts'
import { amountOf, canJoin, isAsPressed, isCheckRun, moneyOfPause, raiseOffered, recoveryProblem, stopWords, usd, versionsSeen, wholeOf, type RecoveryProblem } from './model'
import { PlaceName, Tick, useSend } from './parts'
import { estimateWords, pricesOfRun, wordHint, type RunModel } from './work-model'
import type { ModelWordsHere } from '../model-words/use-model-words'
import { WeakerTick, WorkModelField, WorkWord, type WorkModelChoice } from './WorkModel'

export interface ProjectParams {
  orgId: string
  projectId: string
}
export interface RunParams extends ProjectParams {
  runId: string
}
interface DialogProps {
  client: SpecsClient
  onClose(): void
  /** What the page shows is no longer what is there: it reads the run again, and the dialog stays with what was typed. */
  onStale(): void
}

export function Buttons({ busy, onClose, save, danger = false }: { busy: boolean; onClose(): void; save: string; danger?: boolean }) {
  const { t } = useTranslation()
  const Save = danger ? DangerButton : PrimaryButton
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      <Save type="submit" disabled={busy} aria-disabled={busy} data-recovery-save="">{busy ? t('specs.parity.form.saving') : save}</Save>
    </>
  )
}

/** The fault of an amount of money that a run may cost; `spent`: it can be no less than that. */
export function useAmountFault() {
  const { t } = useTranslation()
  return (typed: string, spent = 0): string | null => {
    const amount = amountOf(typed)
    if (amount === null || amount < RECOVERY_LIMITS.budgetMinUsd || amount > RECOVERY_LIMITS.budgetMaxUsd) return t('specs.recovery.budget.wrong', { min: usd(RECOVERY_LIMITS.budgetMinUsd), max: usd(RECOVERY_LIMITS.budgetMaxUsd) })
    return amount < spent ? t('specs.recovery.budget.belowSpent', { spent: usd(spent) }) : null
  }
}

export function AmountInput({ id, value, busy, fault, hint, onChange }: { id: string; value: string; busy: boolean; fault: string | null; hint: boolean; onChange(value: string): void }) {
  return <input id={id} inputMode="decimal" autoComplete="off" className={SPECS_FIELD} value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, hint, fault !== null)} data-recovery-amount="" />
}

// ---- a plan ----

const RECOMMENDED: WorkModelChoice = { word: 'recommended', mayBeWeaker: false }
/** TIM-3: of a run that checks rules, how strong its models are; nothing where there is nothing to choose. */
const modelOfBody = (words: ProjectModelWords | null, { word, mayBeWeaker }: WorkModelChoice) => (mayChooseModel(words) ? { model: word, mayBeWeaker } : {})

export function PlanDialog({ client, params, may, onClose, onStale, onPlanned }: DialogProps & { params: ProjectParams; may: Pick<RecoveryRunList, 'maySetBudget'>; onPlanned(run: RecoveryRun): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const keyFor = useRequestKey()
  const [repositories, setRepositories] = useState<readonly UsesRepository[] | null>(null)
  const [unread, setUnread] = useState<RecoveryProblem | null>(null)
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [files, setFiles] = useState(String(RECOVERY_LIMITS.filesPerArea))
  const [withTests, setWithTests] = useState(false)
  const [withCovered, setWithCovered] = useState(false)
  const [withUnused, setWithUnused] = useState(false)
  const [budget, setBudget] = useState('')
  const [touched, setTouched] = useState(false)
  const amountFault = useAmountFault()
  const { orgId, projectId } = params
  // DBR-8: while it is off nothing is left out for being unused
  const unusedOn = useFlag('specs.unused_code', orgId)
  useEffect(() => {
    let open = true
    usesRepositories(client, orgId, projectId).then(
      (found) => open && setRepositories(found),
      (error: unknown) => open && setUnread(recoveryProblem(error)),
    )
    return () => {
      open = false
    }
  }, [client, orgId, projectId])

  const chosen = (repositories ?? []).filter((r) => !left.has(r.id))
  const size = wholeOf(files)
  const faults = {
    files: size === null || size < RECOVERY_LIMITS.filesPerAreaMin || size > RECOVERY_LIMITS.filesPerAreaMax ? t('specs.recovery.plan.filesWrong', { min: RECOVERY_LIMITS.filesPerAreaMin, max: RECOVERY_LIMITS.filesPerAreaMax }) : null,
    repositories: repositories && repositories.length > 0 && chosen.length === 0 ? t('specs.recovery.plan.repositoryMissing') : null,
    budget: budget.trim() === '' ? null : amountFault(budget),
  }
  const wrong = (['files', 'repositories', 'budget'] as const).find((f) => faults[f] !== null)
  const shown = (f: keyof typeof faults) => (touched ? faults[f] : null)
  const plan = () =>
    send(async () => {
      const body = {
        filesPerArea: size!,
        withTests,
        withCovered,
        ...(unusedOn ? { withUnused } : {}),
        ...(left.size > 0 ? { repositoryIds: chosen.map((r) => r.id) } : {}),
        ...(budget.trim() === '' ? {} : { budgetUsd: amountOf(budget)! }),
      }
      onPlanned(await client.call('specs.recovery.create', { params, body }, { idempotencyKey: keyFor(body) }))
    })
  const none = repositories?.length === 0
  return (
    <SettingsDialog
      name="recovery-plan"
      title={t('specs.recovery.plan.title')}
      description={<p>{t('specs.recovery.plan.text')}</p>}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (wrong) return void document.getElementById(`${id}-${wrong}`)?.focus()
        if (repositories && !none) void plan()
      }}
      actions={none || !repositories ? <SecondaryButton onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton> : <Buttons busy={busy} onClose={onClose} save={t('specs.recovery.plan.save')} />}
    >
      {!repositories && !unread && <SkeletonRows rows={3} label={t('specs.recovery.plan.reading')} />}
      <SpecsProblemNotice problem={unread} />
      {none && <p className="text-label-sm" data-recovery-no-repository="">{t('specs.recovery.errors.noRepository')}</p>}
      {repositories && !none && (
        <>
          {repositories.length > 1 && (
            <fieldset id={`${id}-repositories`} tabIndex={-1} className="flex min-w-0 flex-col outline-none" aria-describedby={describedBy(`${id}-repositories`, false, shown('repositories') !== null)}>
              <legend className="text-label-sm font-medium">{t('specs.recovery.plan.repositories')}</legend>
              {repositories.map((r) => (
                <Tick key={r.id} checked={!left.has(r.id)} busy={busy} data-recovery-repository={r.fullName} onChange={(on) => setLeft((now) => { const next = new Set(now); if (on) next.delete(r.id); else next.add(r.id); return next })}>
                  {r.fullName}
                </Tick>
              ))}
              {shown('repositories') && <p id={`${id}-repositories-fault`} className="text-label-sm text-destructive">{faults.repositories}</p>}
            </fieldset>
          )}
          <Field id={`${id}-files`} label={t('specs.recovery.plan.files')} hint={t('specs.recovery.plan.filesHint')} fault={shown('files')}>
            <input id={`${id}-files`} inputMode="numeric" autoComplete="off" className={SPECS_FIELD} value={files} disabled={busy} onChange={(event) => setFiles(event.target.value)} aria-invalid={shown('files') ? true : undefined} aria-describedby={describedBy(`${id}-files`, true, shown('files') !== null)} data-recovery-files="" />
          </Field>
          <div className="flex min-w-0 flex-col">
            <Tick checked={withTests} busy={busy} onChange={setWithTests} data-recovery-with-tests="">{t('specs.recovery.plan.withTests')}</Tick>
            <Tick checked={withCovered} busy={busy} onChange={setWithCovered} data-recovery-with-covered="">{t('specs.recovery.plan.withCovered')}</Tick>
            {unusedOn && <Tick checked={withUnused} busy={busy} onChange={setWithUnused} data-recovery-with-unused="">{t('specs.recovery.plan.withUnused')}</Tick>}
          </div>
          {may.maySetBudget && (
            <Field id={`${id}-budget`} label={t('specs.recovery.budget.label')} hint={t('specs.recovery.plan.budgetHint')} fault={shown('budget')}>
              <AmountInput id={`${id}-budget`} value={budget} busy={busy} fault={shown('budget')} hint onChange={setBudget} />
            </Field>
          )}
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** OLD-3: a run that reads the rules that are there beside their code. It is planned like any other: nothing is spent before somebody starts it. */
export function CheckDialog({ client, params, may, onClose, onStale, onPlanned }: DialogProps & { params: ProjectParams; may: Pick<RecoveryRunList, 'maySetBudget'>; onPlanned(run: RecoveryRun): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const keyFor = useRequestKey()
  const [budget, setBudget] = useState('')
  const [model, setModel] = useState(RECOMMENDED)
  const words = useModelWords(client, params.orgId, useSetFlag('specs.full_depth', params.orgId) ? params.projectId : null, 'agent')
  const [touched, setTouched] = useState(false)
  const amountFault = useAmountFault()
  const fault = budget.trim() === '' ? null : amountFault(budget)
  const shown = touched ? fault : null
  return (
    <SettingsDialog
      name="recovery-check"
      title={t('specs.recovery.check.title')}
      description={
        <>
          <p>{t('specs.recovery.check.text')}</p>
          <p>{t('specs.recovery.check.onlyNew')}</p>
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        const body = { kind: 'check' as const, ...(budget.trim() === '' ? {} : { budgetUsd: amountOf(budget)! }), ...modelOfBody(words, model) }
        void send(async () => onPlanned(await client.call('specs.recovery.create', { params, body }, { idempotencyKey: keyFor(body) })))
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.recovery.check.save')} />}
    >
      {may.maySetBudget && (
        <Field id={id} label={t('specs.recovery.budget.label')} hint={t('specs.recovery.plan.budgetHint')} fault={shown}>
          <AmountInput id={id} value={budget} busy={busy} fault={shown} hint onChange={setBudget} />
        </Field>
      )}
      <WorkModelField words={words} value={model} busy={busy} onChange={setModel} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- the run ----

/** `goesOn`: the run lacks money for its next part and works for this person, so one press allows more and has it go on. */
export function BudgetDialog({ client, params, run, goesOn, onClose, onStale, onSaved }: DialogProps & { params: RunParams; run: Pick<RecoveryRun, 'budgetUsd' | 'leastBudgetUsd' | 'spentUsd' | 'estimate' | 'state' | 'pause' | 'way'>; goesOn: boolean; onSaved(run: RecoveryRun): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  // as it was when the dialog opened: the run may go on while the answer is on its way
  const [least] = useState(moneyOfPause(run) === 'lacks' ? run.leastBudgetUsd! : null)
  const [typed, setTyped] = useState(() => (least !== null ? amountText(raiseOffered(run)) : run.budgetUsd === null ? '' : amountText(run.budgetUsd)))
  const [touched, setTouched] = useState(false)
  const amountFault = useAmountFault()(typed, run.spentUsd)
  // #2231: the one amount that is enough stands there at once, not first "from $1.00" and "at least what is spent", which are not enough either
  const fault = least !== null && (amountOf(typed) ?? least) < least ? t('specs.recovery.budget.belowLeast', { least: usd(least) }) : amountFault
  const shown = touched ? fault : null
  const isUnpriced = useWithoutPrice(params.projectId)
  return (
    <SettingsDialog
      name="recovery-budget"
      title={t('specs.recovery.budget.title')}
      description={<p>{t(run.way === 'tree' ? 'specs.recovery.budget.textTree' : 'specs.recovery.budget.text')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => {
          const now = await client.call('specs.recovery.setBudget', { params, body: { budgetUsd: amountOf(typed)! } })
          onSaved(goesOn ? await client.call('specs.recovery.continue', { params }) : now)
        })
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(goesOn ? 'specs.recovery.budget.saveAndGoOn' : 'specs.recovery.budget.save')} />}
    >
      <Field id={id} label={t('specs.recovery.budget.label')} hint={run.estimate && !isUnpriced ? t('specs.recovery.budget.hint', { low: usd(run.estimate.lowUsd), high: usd(run.estimate.highUsd), spent: usd(run.spentUsd) }) : undefined} fault={shown}>
        <AmountInput id={id} value={typed} busy={busy} fault={shown} hint={run.estimate !== null && !isUnpriced} onChange={setTyped} />
      </Field>
      {isUnpriced && <p className="text-label-sm"><WithoutPrice of="amount" /></p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** While the run is planned or paused: another word for what is left. `was` is what the page shows, so a change that somebody made meanwhile is not lost. */
export function ModelDialog({ client, params, words, run, isUnpriced, onClose, onStale, onSaved }: { client: SpecsClient; params: RunParams; words: ModelWordsHere; run: Pick<RecoveryRun, 'spentUsd'> & { model: RunModel }; isUnpriced: boolean; onClose(): void; onStale(): void; onSaved(run: RecoveryRun): void }) {
  const { t } = useTranslation()
  const { model } = run
  const { busy, problem, send } = useSend(onStale)
  const [word, setWord] = useState<ModelWord | null>(model.word)
  const [mayBeWeaker, setWeaker] = useState(model.mayBeWeaker)
  const costs = word && !isUnpriced ? estimateWords(model, word, run.spentUsd) : null
  return (
    <SettingsDialog
      name="recovery-model"
      title={t('specs.recovery.models.changeTitle')}
      description={<p>{t('specs.recovery.models.changeText')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (word === model.word && mayBeWeaker === model.mayBeWeaker) return onClose()
        void send(async () => onSaved(await client.call('specs.recovery.setModel', { params, body: { ...(word ? { word } : {}), mayBeWeaker, was: { word: model.word, mayBeWeaker: model.mayBeWeaker } } })))
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.recovery.models.changeSave')} />}
    >
      <WorkWord
        words={words}
        value={word}
        busy={busy}
        prices={isUnpriced ? null : pricesOfRun(model)}
        hint={<><p>{t(word ? wordHint(word) : 'specs.recovery.models.before')}</p>{costs && <p data-recovery-model-costs={word}>{t(costs.key, costs.values)}</p>}</>}
        onChange={setWord}
      />
      <WeakerTick value={mayBeWeaker} busy={busy} onChange={setWeaker} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export type RunStep = 'start' | 'continue' | 'stop'
const STEP_ROUTES = { start: 'specs.recovery.start', continue: 'specs.recovery.continue', stop: 'specs.recovery.stop' } as const

/** Start, continue for another person, and stop: what it means, before it happens. A start without a budget asks for one: whoever may say it needs no other dialog. */
export function StepDialog({ client, params, step, run, onClose, onStale, onSaved, onFirstWeek }: DialogProps & { params: RunParams; step: RunStep; /** SWI-1: what came of the automations that were ticked. */ onFirstWeek?(answers: readonly FirstWeekAnswer[]): void; run: Pick<RecoveryRun, 'kind' | 'areas' | 'rules' | 'budgetUsd' | 'spentUsd' | 'estimate' | 'state' | 'startedAt' | 'treeVersion'>; onSaved(run: RecoveryRun): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const [asksBudget] = useState(step === 'start' && run.budgetUsd === null)
  // an amount that the run ends with, as the sorting and the comparison offer one: whoever wants less writes less
  const [typed, setTyped] = useState(() => (asksBudget && run.estimate ? String(budgetOffered(run)) : ''))
  const [touched, setTouched] = useState(false)
  const amountFault = useAmountFault()
  const fault = asksBudget ? amountFault(typed) : null
  const shown = touched ? fault : null
  const isUnpriced = useWithoutPrice(params.projectId)
  // OLD-3: a run that only checks rules
  const isCheck = isCheckRun(run)
  const open = run.rules?.open ?? 0
  // SWI-1: with the run, what keeps its documents true from then on
  const firstWeek = useFirstWeek(client, params.orgId, params.projectId, step === 'start' && !isCheck)
  const [chosen, setChosen] = useState<ReadonlySet<AutomationOfferId>>(new Set())
  const stop = stopWords(run)
  const budget = asksBudget ? t('specs.recovery.start.yourBudget') : usd(run.budgetUsd ?? 0)
  const words = {
    start: isCheck
      ? { title: t('specs.recovery.check.start.title'), text: t('specs.recovery.check.start.text', { count: open, number: formatNumber(open), budget }), save: t('specs.recovery.start.save') }
      : { title: t('specs.recovery.start.title'), text: t('specs.recovery.start.text', { count: run.areas.waiting, areas: formatNumber(run.areas.waiting), budget }), save: t('specs.recovery.start.save') },
    continue: { title: t('specs.recovery.continue.title'), text: t('specs.recovery.continue.text'), save: t('specs.recovery.continue.save') },
    stop: { title: t(stop.title), text: t(stop.text), save: t(stop.save) },
  }[step]
  return (
    <SettingsDialog
      name={`recovery-${step}`}
      title={words.title}
      description={
        <>
          <p>{words.text}</p>
          {step !== 'stop' && <p>{t(isCheck ? 'specs.recovery.check.start.yours' : 'specs.recovery.start.yours')}</p>}
        </>
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => {
          if (asksBudget) await client.call('specs.recovery.setBudget', { params, body: { budgetUsd: amountOf(typed)! } })
          const now = await client.call(STEP_ROUTES[step], { params }).catch(async (error: unknown) => {
            // somebody else started or stopped it a moment before; to continue it is to take it over, so that is said
            const same = step !== 'continue' && recoveryProblem(error).stale ? await client.call('specs.recovery.get', { params }).catch(() => null) : null
            if (same === null || !isAsPressed(same, step === 'stop' ? 'stop' : 'start')) throw error
            return same
          })
          // the run is what was approved: it has started, whatever comes of the ticks
          const switched = step === 'start' && chosen.size > 0 ? await switchOnFirstWeek(client, params, chosen) : []
          onSaved(now)
          if (switched.length > 0) onFirstWeek?.(switched)
        })
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={words.save} danger={step === 'stop'} />}
    >
      {asksBudget && (
        <Field id={id} label={t('specs.recovery.budget.label')} hint={run.estimate && !isUnpriced ? t('specs.recovery.budget.hint', { low: usd(run.estimate.lowUsd), high: usd(run.estimate.highUsd), spent: usd(run.spentUsd) }) : undefined} fault={shown}>
          <AmountInput id={id} value={typed} busy={busy} fault={shown} hint={run.estimate !== null && !isUnpriced} onChange={setTyped} />
        </Field>
      )}
      {step !== 'stop' && isUnpriced && <p className="text-label-sm"><WithoutPrice of={asksBudget ? 'amount' : 'run'} /></p>}
      <FirstWeek lines={firstWeek} chosen={chosen} busy={busy} onChoose={setChosen} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- an area ----

export type AreaChange = 'change' | 'leave_out' | 'split' | 'join' | 'limit'
interface AreaDialogProps extends DialogProps {
  params: RunParams
  area: RecoveryArea
  areas: readonly RecoveryArea[]
  onSaved(): void
}
interface AreaFormProps extends AreaDialogProps {
  versionOf(area: RecoveryArea): number
}

/** Changes an area. What is stored already, by a press whose answer never came, is no conflict. */
function changeArea({ client, params, area, versionOf }: Pick<AreaFormProps, 'client' | 'params' | 'area' | 'versionOf'>, change: Omit<UpdateRecoveryAreaBody, 'version'>): Promise<RecoveryArea | undefined> {
  return sendUnlessSo<RecoveryArea | undefined>(
    change,
    () => client.call('specs.recovery.updateArea', { params: { ...params, areaId: area.id }, body: { version: versionOf(area), ...change } }),
    async () => (await client.call('specs.recovery.areas', { params, query: { after: area.position - 1, limit: 1 } })).items.find((a) => a.id === area.id),
    (now) => now && { ...now, leftOut: now.state === 'left_out', maxCostUsd: now.branch?.maxCostUsd },
  )
}

/** Not a place of the list: the area stays where it is. */
const STAYS = '-'

function ChangeArea({ client, params, area, areas, onClose, onStale, onSaved, versionOf }: AreaFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const first = useRef(area)
  const [name, setName] = useState(area.name)
  const [after, setAfter] = useState(STAYS)
  const [touched, setTouched] = useState(false)
  const fault = name.trim() === '' ? t('specs.recovery.change.nameMissing') : name.trim().length > RECOVERY_LIMITS.nameChars ? t('specs.cutover.form.tooLong', { max: formatNumber(RECOVERY_LIMITS.nameChars) }) : null
  const shown = touched ? fault : null
  const others = areas.filter((a) => a.id !== area.id && a.state === 'waiting')
  const save = () =>
    send(async () => {
      const body = { ...(name.trim() !== first.current.name ? { name: name.trim() } : {}), ...(after === STAYS ? {} : { after: after || null }) }
      if (Object.keys(body).length > 0) await changeArea({ client, params, area, versionOf }, body)
      onSaved()
    })
  return (
    <SettingsDialog
      name="recovery-area"
      title={t('specs.recovery.change.title')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(`${id}-name`)?.focus()
        void save()
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.recovery.change.save')} />}
    >
      <Field id={`${id}-name`} label={t('specs.recovery.change.name')} fault={shown}>
        <input id={`${id}-name`} className={SPECS_FIELD} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(`${id}-name`, false, shown !== null)} data-recovery-area-name="" />
      </Field>
      {area.state === 'waiting' && others.length > 0 && (
        <Field id={`${id}-after`} label={t('specs.recovery.change.place')}>
          <select id={`${id}-after`} className={`${SPECS_FIELD} max-w-full truncate`} value={after} disabled={busy} onChange={(event) => setAfter(event.target.value)} data-recovery-area-after="">
            <option value={STAYS}>{t('specs.recovery.change.stays')}</option>
            <option value="">{t('specs.recovery.change.first')}</option>
            {others.map((a) => <option key={a.id} value={a.id}>{t('specs.recovery.change.after', { number: formatNumber(a.position), name: a.name })}</option>)}
          </select>
        </Field>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function LeaveOut({ client, params, area, onClose, onStale, onSaved, versionOf }: AreaFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const [reason, setReason] = useState('')
  const typed = reason.trim()
  const fault = typed.length > RECOVERY_LIMITS.reasonChars ? t('specs.cutover.form.tooLong', { max: formatNumber(RECOVERY_LIMITS.reasonChars) }) : null
  return (
    <SettingsDialog
      name="recovery-leave-out"
      title={t('specs.recovery.leave.title', { name: area.name })}
      description={<p>{t('specs.recovery.leave.text')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => {
          await changeArea({ client, params, area, versionOf }, { leftOut: true, ...(typed ? { reason: typed } : {}) })
          onSaved()
        })
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.recovery.leave.save')} />}
    >
      <Field id={id} label={t('specs.recovery.leave.reason')} fault={fault}>
        <input id={id} className={SPECS_FIELD} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, false, fault !== null)} data-recovery-reason="" />
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function Split({ client, params, area, onClose, onStale, onSaved, versionOf }: AreaFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set())
  const [touched, setTouched] = useState(false)
  const paths = area.paths.filter((p) => taken.has(p.path)).map((p) => p.path)
  const fault = paths.length === 0 ? t('specs.recovery.split.none') : paths.length === area.paths.length ? t('specs.recovery.split.all') : null
  return (
    <SettingsDialog
      name="recovery-split"
      title={t('specs.recovery.split.title', { name: area.name })}
      description={<p>{t('specs.recovery.split.text')}</p>}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => {
          await client.call('specs.recovery.splitArea', { params: { ...params, areaId: area.id }, body: { version: versionOf(area), paths } })
          onSaved()
        })
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t('specs.recovery.split.save')} />}
    >
      <fieldset id={id} tabIndex={-1} className="flex min-w-0 flex-col outline-none" aria-describedby={describedBy(id, false, touched && fault !== null)}>
        <legend className="text-label-sm font-medium">{t('specs.recovery.split.places')}</legend>
        {area.paths.map((p) => (
          <Tick key={p.path} checked={taken.has(p.path)} busy={busy} data-recovery-path={p.path} onChange={(on) => setTaken((now) => { const next = new Set(now); if (on) next.add(p.path); else next.delete(p.path); return next })}>
            <PlaceName path={p.path} /> <span className="text-foreground/70">{t('specs.recovery.area.files', { count: p.files, files: formatNumber(p.files) })}</span>
          </Tick>
        ))}
      </fieldset>
      {touched && fault && <p id={`${id}-fault`} className="text-label-sm text-destructive">{fault}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function Join({ client, params, area, areas, onClose, onStale, onSaved, versionOf }: AreaFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const [chosen, setChosen] = useState('')
  const [touched, setTouched] = useState(false)
  const others = canJoin(area, areas)
  const other = others.find((a) => a.id === chosen)
  const shown = touched && !other ? t('specs.recovery.join.missing') : null
  return (
    <SettingsDialog
      name="recovery-join"
      title={t('specs.recovery.join.title', { name: area.name })}
      description={<p>{t('specs.recovery.join.text', { max: RECOVERY_LIMITS.filesPerAreaMax })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (!other) return void document.getElementById(id)?.focus()
        void send(async () => {
          await client.call('specs.recovery.mergeAreas', { params: { ...params, areaId: area.id }, body: { version: versionOf(area), areaId: other.id, areaVersion: versionOf(other) } })
          onSaved()
        })
      }}
      actions={others.length === 0 ? <SecondaryButton onClick={onClose}>{t('specs.recovery.close')}</SecondaryButton> : <Buttons busy={busy} onClose={onClose} save={t('specs.recovery.join.save')} />}
    >
      {others.length === 0 ? (
        <p className="text-label-sm" data-recovery-join-none="">{t('specs.recovery.join.none')}</p>
      ) : (
        <Field id={id} label={t('specs.recovery.join.other')} fault={shown}>
          <select id={id} className={`${SPECS_FIELD} max-w-full truncate`} value={other ? chosen : ''} disabled={busy} onChange={(event) => setChosen(event.target.value)} aria-invalid={shown ? true : undefined} aria-describedby={describedBy(id, false, shown !== null)} data-recovery-join="">
            <option value="" disabled>{t('specs.recovery.join.choose')}</option>
            {others.map((a) => <option key={a.id} value={a.id}>{t('specs.recovery.join.option', { number: formatNumber(a.position), name: a.name, count: a.files, files: formatNumber(a.files) })}</option>)}
          </select>
        </Field>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** WHL-3: what one branch of the tree may cost. One that ended because its limit was spent goes on with the new one. */
function Limit({ client, params, area, onClose, onStale, onSaved, versionOf }: AreaFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const [typed, setTyped] = useState(area.branch?.maxCostUsd ? amountText(area.branch.maxCostUsd) : '')
  const [touched, setTouched] = useState(false)
  const amount = typed.trim() === '' ? null : amountOf(typed)
  const isWrong = typed.trim() !== '' && (amount === null || amount < RECOVERY_LIMITS.branchMinUsd || amount > RECOVERY_LIMITS.budgetMaxUsd)
  const fault = isWrong ? t('specs.recovery.branch.limit.wrong', { min: usd(RECOVERY_LIMITS.branchMinUsd), max: usd(RECOVERY_LIMITS.budgetMaxUsd) }) : amount !== null && amount <= area.costUsd ? t('specs.recovery.branch.limit.belowSpent', { spent: usd(area.costUsd) }) : null
  const shown = touched ? fault : null
  const ended = area.state === 'failed' || area.state === 'left_out'
  return (
    <SettingsDialog
      name="recovery-limit"
      title={t('specs.recovery.branch.limit.title', { name: area.name })}
      description={<p>{t('specs.recovery.branch.limit.text')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        void send(async () => {
          await changeArea({ client, params, area, versionOf }, { maxCostUsd: amount, ...(ended ? { leftOut: false } : {}) })
          onSaved()
        })
      }}
      actions={<Buttons busy={busy} onClose={onClose} save={t(ended ? 'specs.recovery.branch.limit.saveAndGoOn' : 'specs.recovery.branch.limit.save')} />}
    >
      <Field id={id} label={t('specs.recovery.branch.limit.label')} hint={t('specs.recovery.branch.limit.hint', { spent: usd(area.costUsd) })} fault={shown}>
        <AmountInput id={id} value={typed} busy={busy} fault={shown} hint onChange={setTyped} />
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

const AREA_DIALOGS = { change: ChangeArea, leave_out: LeaveOut, split: Split, join: Join, limit: Limit } as const satisfies Record<AreaChange, unknown>

/** The page behind the dialog goes on being read, so what a person decides is about the areas as they were when it opened. */
export function AreaDialog({ change, ...props }: AreaDialogProps & { change: AreaChange }) {
  const [seen] = useState(() => versionsSeen(props.areas))
  const Dialog = AREA_DIALOGS[change]
  const stale = () => {
    seen.forget()
    props.onStale()
  }
  return <Dialog {...props} onStale={stale} versionOf={seen.of} />
}
