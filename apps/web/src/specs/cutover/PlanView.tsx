/**
 * RPL-5: one plan for a switch-over: its window and whether the steps fit in it, what does not fit yet, what the agent
 * proposes, the steps with the times the plan works out, and its rehearsals and run. Editors change it here; everyone
 * who reads the project reads it, prints it and takes it along as a file.
 */
import { serverNow } from '../../server-clock'
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, Bot, Link2, Pencil, Play, Plus, Printer, Rocket, Trash2, TriangleAlert } from 'lucide-react'
import type { CutoverPlan, CutoverPlanList, CutoverProposedStep, CutoverRunKind, CutoverRunSummary, CutoverStep, SpecProjectDetail } from '@nexgile/platform-client'
import { cutoverFindings, instantOf, MINUTE, scheduleOf, type CutoverFinding, type CutoverSchedule } from '@nexgile/spec-model/cutover'
import { formatList, formatNumber, zoneName } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { DocumentFileButton } from '../doc-files'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useMembers, type Members } from '../open-points/parts'
import { parityPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { askForSteps, askForStepsShown } from './ask-agent'
import { DeleteDialog, PlanDialog, StartRunDialog, StepDialog } from './dialogs'
import { cutoverProblem, findingLines, KIND_KEYS, modelOf, OUTCOME_KEYS, type CutoverProblem } from './model'
import { Boxed, KindBadge, StepTitle, StepWords, useLength, usePlanClock, useSend, useStepNames, Who, type PlanClock } from './parts'
import { Sheet } from './Sheet'

type Dialog = { kind: 'change' | 'delete' | 'add' } | { kind: 'changeStep' | 'deleteStep'; step: string } | { kind: 'start'; run: CutoverRunKind }

/** What does not fit yet, each in one sentence that names the steps. */
export function Findings({ findings, steps }: { findings: readonly CutoverFinding[]; steps: readonly CutoverStep[] }) {
  const { t } = useTranslation()
  const names = useStepNames(steps)
  const length = useLength()
  if (findings.length === 0) return null
  const lines = findingLines(findings)
  return (
    <section aria-labelledby="cutover-findings" className="flex min-w-0 flex-col gap-2 rounded-md border border-info/50 bg-info-tint px-4 py-3" data-cutover-findings={findings.length}>
      <h3 id="cutover-findings" className="flex items-center gap-2 text-label-sm font-semibold"><TriangleAlert aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.finding.title')}</h3>
      <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-label-sm">
        {lines.map((l, n) => (
          <li key={n} className="wrap-anywhere" data-cutover-finding={l.kind}>
            {t(l.key, { count: l.steps.length, steps: formatList(l.steps.map((s) => names.get(s) ?? '')), length: l.minutes === null ? '' : length(l.minutes) })}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The window, when the last step is over, and whether that fits. */
function Window({ plan, schedule, clock }: { plan: CutoverPlan; schedule: CutoverSchedule; clock: PlanClock }) {
  const { t } = useTranslation()
  const length = useLength()
  const spare = Math.round((schedule.windowEnd - schedule.end) / MINUTE)
  return (
    <div className="min-w-0 text-label-sm">
      <p className="wrap-anywhere">{t('specs.cutover.file.windowOf', { start: clock.full(schedule.start), end: clock.full(schedule.windowEnd), zone: zoneName(plan.timeZone) })}</p>
      {plan.steps.length > 0 && (
        <div className="font-medium" data-cutover-end={new Date(schedule.end).toISOString()} data-cutover-spare={spare}>
          <p>{t('specs.cutover.file.ends', { end: clock.full(schedule.end) })}</p>
          <p>{t(spare < 0 ? 'specs.cutover.file.tooLong' : 'specs.cutover.file.fits', { length: length(spare) })}</p>
        </div>
      )}
    </div>
  )
}

export function PlanStep({ step, number, names, time, onChain, clock, mayEdit, onChange, onDelete }: { step: CutoverStep; number: number; names: ReadonlyMap<string, string>; time: { start: number; end: number }; onChain: boolean; clock: PlanClock; mayEdit: boolean; onChange(): void; onDelete(): void }) {
  const { t } = useTranslation()
  const length = useLength()
  const name = names.get(step.id)
  return (
    <li className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`} data-cutover-step={number}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="text-label-sm font-semibold wrap-anywhere"><StepTitle number={number} name={step.name} /></h4>
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm">
            <span className="font-medium" data-cutover-time={new Date(time.start).toISOString()}>{clock.range(time)}</span>
            <span className="text-foreground/80">{length(step.minutes)}</span>
            {onChain && <span className="inline-flex items-center gap-1 rounded bg-accent-tint px-1.5 text-accent" data-cutover-chain=""><Link2 aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.cutover.onChain')}</span>}
          </p>
        </div>
        <KindBadge kind={step.kind} />
      </div>
      <p className="text-label-sm"><Who step={step} /></p>
      {step.waitsFor.length > 0 && <p className="text-label-sm text-foreground/80 wrap-anywhere" data-cutover-waits="">{t('specs.cutover.step.waitsForNames', { steps: formatList([...names].flatMap(([id, name]) => (step.waitsFor.includes(id) ? [name] : []))) })}</p>}
      {step.conditions.length > 0 && (
        <div className="min-w-0 text-label-sm">
          <p className="font-medium">{t('specs.cutover.step.conditions')}</p>
          <ul className="list-disc pl-5">{step.conditions.map((c, n) => <li key={n} className="wrap-anywhere">{c}</li>)}</ul>
        </div>
      )}
      <StepWords step={step} />
      {mayEdit && (
        <div className="flex min-w-0 flex-wrap gap-2">
          <SecondaryButton className="gap-2" onClick={onChange} aria-label={t('specs.cutover.step.changeOf', { step: name })} data-cutover-change-step=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.head.change')}</SecondaryButton>
          <SecondaryButton className="gap-2" onClick={onDelete} aria-label={t('specs.cutover.step.deleteOf', { step: name })} data-cutover-delete-step=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.head.delete')}</SecondaryButton>
        </div>
      )}
    </li>
  )
}

/** What the agent proposes: the person ticks what the plan takes over, or refuses all of it. */
export function Proposal({ plan, client, params, onSaved, onStale }: { plan: CutoverPlan; client: SpecsClient; params: { orgId: string; projectId: string; planId: string }; onSaved(plan: CutoverPlan): void; onStale(found: CutoverProblem): void }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const length = useLength()
  const { busy, problem, send } = useSend(onStale)
  const proposal = plan.proposal!
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set())
  const chosen = proposal.steps.map((_, n) => n + 1).filter((n) => !left.has(n))
  // the steps of the plan that it waits for; one that was deleted since is not among them
  const names = new Map(plan.steps.map((s, n) => [s.id, t('specs.cutover.stepOf', { number: formatNumber(n + 1), name: s.name })]))
  const after = (s: CutoverProposedStep) => (s.waitsForPlan ?? []).flatMap((id) => names.get(id) ?? [])
  return (
    <section aria-labelledby="cutover-proposal" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-cutover-proposal={proposal.steps.length}>
      <div>
        <h3 id="cutover-proposal" className="flex items-center gap-2 text-label-sm font-semibold"><Bot aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.proposal.title', { count: proposal.steps.length, formatted: formatNumber(proposal.steps.length) })}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.cutover.proposal.text', { time: dateTime(proposal.at) })}</p>
      </div>
      <ol className={SPECS_LIST}>
        {proposal.steps.map((s, i) => {
          const n = i + 1
          return (
            <li key={n} className="flex min-w-0 items-start gap-3 px-3 py-2 text-label-sm" data-cutover-proposed={n}>
              {plan.mayEdit && (
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0"
                  checked={!left.has(n)}
                  disabled={busy}
                  aria-label={t('specs.cutover.stepOf', { number: formatNumber(n), name: s.name })}
                  onChange={(event) => {
                    const next = new Set(left)
                    if (event.target.checked) next.delete(n)
                    else next.add(n)
                    setLeft(next)
                  }}
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="font-medium wrap-anywhere"><StepTitle number={n} name={s.name} /></p>
                <p className="text-foreground/80 wrap-anywhere">{[t(KIND_KEYS[s.kind]), length(s.minutes), ...(s.owner ? [s.owner] : []), ...(s.waitsFor.length > 0 ? [t('specs.cutover.proposal.after', { numbers: formatList([...s.waitsFor].sort((a, b) => a - b).map((w) => formatNumber(w))) })] : [])].join(' · ')}</p>
                {after(s).length > 0 && <p className="text-foreground/80 wrap-anywhere" data-cutover-proposed-after="">{t('specs.cutover.proposal.afterPlan', { steps: formatList(after(s)) })}</p>}
                {s.conditions.length > 0 && <ul className="list-disc pl-5" aria-label={t('specs.cutover.step.conditions')}>{s.conditions.map((c, m) => <li key={m} className="wrap-anywhere">{c}</li>)}</ul>}
                <StepWords step={{ check: s.check ?? null, undo: s.undo ?? null }} />
              </div>
            </li>
          )
        })}
      </ol>
      {plan.mayEdit && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <PrimaryButton
            disabled={busy || chosen.length === 0}
            aria-disabled={busy || chosen.length === 0}
            onClick={() => void send(async () => onSaved(await client.call('specs.cutover.acceptProposal', { params, body: { proposalId: proposal.id, ...(left.size > 0 ? { steps: chosen } : {}) } })))}
            data-cutover-accept={chosen.length}
          >
            {left.size === 0 ? t('specs.cutover.proposal.acceptAll') : t('specs.cutover.proposal.accept', { count: chosen.length, formatted: formatNumber(chosen.length) })}
          </PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => void send(async () => onSaved(await client.call('specs.cutover.dropProposal', { params, query: { proposalId: proposal.id } })))} data-cutover-refuse="">{t('specs.cutover.proposal.refuse')}</SecondaryButton>
        </div>
      )}
      {/* somebody answered it, or a newer one is there: this panel goes, and the page says why */}
      <SpecsProblemNotice problem={problem?.stale ? null : problem} />
    </section>
  )
}

/** The rehearsals and the runs, the newest first, at the times that their own pages say: those of the plan's time zone. */
export function Runs({ runs, timeZone, hrefOf }: { runs: readonly CutoverRunSummary[]; timeZone: string; hrefOf(runId: string): string }) {
  const { t } = useTranslation()
  const clock = usePlanClock(timeZone, runs.length > 0 ? runs.map((r) => Date.parse(r.startedAt)) : [0])
  const length = useLength()
  if (runs.length === 0) return null
  return (
    <section aria-labelledby="cutover-runs" className="flex min-w-0 flex-col gap-2">
      <h3 id="cutover-runs" className="text-label-sm font-semibold">{t('specs.cutover.runs')}</h3>
      <ul className={SPECS_LIST}>
        {runs.map((r) => (
          <li key={r.id} className="min-w-0 px-3 py-2 text-label-sm" data-cutover-run={r.kind}>
            <ShellLink href={hrefOf(r.id)} className="font-medium text-accent hover:underline">{t(r.kind === 'real' ? 'specs.cutover.run.real' : 'specs.cutover.run.rehearsal')}, {clock.full(Date.parse(r.startedAt))}</ShellLink>
            <span className="text-foreground/80">
              {' · '}
              {r.outcome === null ? t('specs.cutover.run.going') : t(OUTCOME_KEYS[r.outcome])}
              {r.behind !== null && r.outcome === 'done' && <> · {r.behind === 0 ? t('specs.cutover.file.onTime') : t(r.behind > 0 ? 'specs.cutover.file.behind' : 'specs.cutover.file.ahead', { length: length(r.behind) })}</>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function PlanView({ org, project, client, planId, seq, parityPlans, runHref, onChanged, onDeleted }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'id' | 'key'>; client: SpecsClient; planId: string; seq: number; parityPlans: CutoverPlanList['parityPlans']; runHref(runId: string): string; onChanged(started?: string): void; onDeleted(): void }) {
  const { t } = useTranslation()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id, planId }), [org.orgId, project.id, planId])
  const [plan, setPlan] = useState<CutoverPlan | null>(null)
  const [problem, setProblem] = useState<CutoverProblem | null>(null)
  // a dialog keeps what it was opened with, so that it can still say so when that is gone
  const [dialog, setDialog] = useState<{ of: Dialog; opened: CutoverPlan } | null>(null)
  const [gone, setGone] = useState<CutoverProblem | null>(null)
  const members = useMembers(org, project.id, client)
  const round = useRef(0)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.cutover.get', { params })
      if (mine !== round.current) return
      setPlan(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(cutoverProblem(error))
    }
  }, [client, params])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read, seq])
  const taken = (answer: CutoverPlan) => {
    // a read that started before this answer is older than it
    round.current += 1
    setPlan(answer)
    setGone(null)
    onChanged()
  }
  // only what a dialog saved closes it: the answer about a proposal can come while the next dialog is open
  const saved = (answer: CutoverPlan) => {
    taken(answer)
    setDialog(null)
  }

  const own = useMemo(() => (plan ? modelOf(plan) : null), [plan])
  const schedule = useMemo(() => (own ? scheduleOf(own) : null), [own])
  const findings = useMemo(() => (own && schedule ? cutoverFindings(own, schedule) : []), [own, schedule])
  const clock = usePlanClock(plan?.timeZone ?? 'UTC', schedule ? [schedule.start, schedule.end, schedule.windowEnd] : [0])
  const names = useStepNames(plan?.steps ?? [])
  if (!plan || !schedule) return problem ? <SpecsProblemNotice problem={problem} onRetry={() => void read()} /> : <SkeletonRows rows={4} label={t('specs.cutover.loading')} />

  const chain = new Set(schedule.chain)
  const running = plan.runs.find((r) => r.endedAt === null)
  const wasReal = plan.runs.some((r) => r.kind === 'real')
  const open = (of: Dialog) => setDialog({ of, opened: plan })
  const common = { client, params, onClose: () => setDialog(null), onStale: () => void read() }

  function dialogOf(d: Dialog, opened: CutoverPlan, now: CutoverPlan, people: Members) {
    if ('run' in d) {
      const starts = instantOf(now.startsAt, now.timeZone).at
      return <StartRunDialog {...common} plan={now} kind={d.run} open={findings.length} early={starts > serverNow() ? clock.full(starts) : null} onStarted={(run) => onChanged(run.id)} />
    }
    if (!('step' in d)) {
      if (d.kind === 'change') return <PlanDialog {...common} plan={now} parityPlans={parityPlans} onSaved={saved} />
      return d.kind === 'delete' ? <DeleteDialog {...common} plan={now} onDone={onDeleted} /> : <StepDialog {...common} plan={now} members={people} onSaved={saved} />
    }
    // deleted while its form is open: the form stays, and says so when it is sent
    const from = now.steps.some((s) => s.id === d.step) ? now : opened
    const step = from.steps.find((s) => s.id === d.step)!
    return d.kind === 'changeStep' ? <StepDialog {...common} plan={from} step={step} members={people} onSaved={saved} /> : <DeleteDialog {...common} plan={now} step={step} onDone={(answer) => answer && saved(answer)} />
  }

  return (
    <div className="flex min-w-0 flex-col gap-4" data-cutover-plan={plan.id}>
      <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`}>
        <h2 className="text-label-lg font-semibold wrap-anywhere" {...nameProps(plan.name, 200)} />
        <Window plan={plan} schedule={schedule} clock={clock} />
        {plan.parityPlan && <p className="text-label-sm wrap-anywhere">{t('specs.cutover.plan.parityOf')} <ShellLink href={`${parityPath(org.slug, project.key)}?plan=${plan.parityPlan.id}&view=steps`} className="text-accent hover:underline"><span {...nameProps(plan.parityPlan.name, 100)} /></ShellLink></p>}
        {plan.contacts && (
          <div className="min-w-0 text-label-sm">
            <p className="font-medium">{t('specs.cutover.contacts')}</p>
            <p className="whitespace-pre-wrap wrap-anywhere" data-cutover-contacts-text="">{plan.contacts}</p>
          </div>
        )}
        {running && (
          <Boxed data-cutover-running={running.kind}>
            {t(running.kind === 'real' ? 'specs.cutover.run.realGoing' : 'specs.cutover.run.rehearsalGoing')}{' '}
            <ShellLink href={runHref(running.id)} className="font-medium underline underline-offset-2">{t('specs.cutover.run.open')}</ShellLink>
          </Boxed>
        )}
        <div className="flex min-w-0 flex-wrap gap-2">
          {plan.mayEdit && plan.steps.length > 0 && !running && (
            <>
              <PrimaryButton className="gap-2" onClick={() => open({ kind: 'start', run: 'rehearsal' })} data-cutover-start="rehearsal"><Play aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.start.rehearse')}</PrimaryButton>
              <SecondaryButton className="gap-2" onClick={() => open({ kind: 'start', run: 'real' })} data-cutover-start="real"><Rocket aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.start.run')}</SecondaryButton>
            </>
          )}
          {plan.steps.length > 0 && (
            <>
              <SecondaryButton className="gap-2" onClick={() => window.print()} data-cutover-print=""><Printer aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.print')}</SecondaryButton>
              <DocumentFileButton orgId={org.orgId} target={{ of: 'cutover', projectId: project.id, planId: plan.id }} />
            </>
          )}
          {plan.mayEdit && <SecondaryButton className="gap-2" onClick={() => open({ kind: 'change' })} data-cutover-change=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.plan.change')}</SecondaryButton>}
          {plan.mayEdit && !wasReal && !running && <SecondaryButton className="gap-2" onClick={() => open({ kind: 'delete' })} data-cutover-delete=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.parity.head.delete')}</SecondaryButton>}
        </div>
      </div>
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void read()} />}
      <SpecsProblemNotice problem={gone} />
      {plan.proposal && (
        <Proposal
          key={plan.proposal.id}
          plan={plan}
          client={client}
          params={params}
          onSaved={taken}
          onStale={(found) => {
            setGone(found)
            void read()
          }}
        />
      )}
      <Findings findings={findings} steps={plan.steps} />
      <Runs runs={plan.runs} timeZone={plan.timeZone} hrefOf={runHref} />

      <section aria-labelledby="cutover-steps" className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 id="cutover-steps" className="text-label-sm font-semibold">{t('specs.cutover.steps')}</h3>
          {plan.steps.length > 0 && plan.mayEdit && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {askForStepsShown(org.orgId, plan) && <SecondaryButton className="gap-2" onClick={() => askForSteps(org.orgId, project.id, plan)} data-cutover-ask=""><Bot aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.agent.ask')}</SecondaryButton>}
              <SecondaryButton className="gap-2" onClick={() => open({ kind: 'add' })} data-cutover-add-step=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.step.add')}</SecondaryButton>
            </div>
          )}
        </div>
        {plan.steps.length === 0 ? (
          <ProjectEmpty icon={ArrowDown} data-cutover-no-steps="">
            <p className="max-w-xl text-label-sm text-muted-foreground">{t(plan.mayEdit ? 'specs.cutover.step.empty' : 'specs.cutover.noSteps')}</p>
            {plan.mayEdit && (
              <div className="flex min-w-0 flex-wrap justify-center gap-2">
                <PrimaryButton className="gap-2" onClick={() => open({ kind: 'add' })} data-cutover-add-step=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.step.addFirst')}</PrimaryButton>
                {askForStepsShown(org.orgId, plan) && <SecondaryButton className="gap-2" onClick={() => askForSteps(org.orgId, project.id, plan)} data-cutover-ask=""><Bot aria-hidden="true" className="size-4 shrink-0" />{t('specs.cutover.agent.ask')}</SecondaryButton>}
              </div>
            )}
          </ProjectEmpty>
        ) : (
          <ol className="flex min-w-0 flex-col gap-3">
            {plan.steps.map((s, n) => (
              <PlanStep key={s.id} step={s} number={n + 1} names={names} time={schedule.steps.get(s.id)!} onChain={chain.has(s.id)} clock={clock} mayEdit={plan.mayEdit} onChange={() => open({ kind: 'changeStep', step: s.id })} onDelete={() => open({ kind: 'deleteStep', step: s.id })} />
            ))}
          </ol>
        )}
      </section>
      <Sheet title={plan.name} plan={plan} schedule={schedule} clock={clock} />
      {dialog && dialogOf(dialog.of, dialog.opened, plan, members)}
    </div>
  )
}
