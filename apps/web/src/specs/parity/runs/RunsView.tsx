/**
 * RPL-6: what the old and the new system answered differently on the same input (`?view=runs`): how many runs in a row
 * came without a new difference, the kinds of differences that wait for a decision, the numbers day by day, and the
 * differences people expect. Editors send a run and decide here; everyone who reads the project reads it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, FileUp, Plus, Scale } from 'lucide-react'
import { PARITY_RUN_LIMITS, type DecidedRunGroups, type ImportedRun, type ParityPlan, type ParityRuns, type RunGroup, type RunRule, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { useFlag } from '../../../shell/flags'
import { ProjectEmpty } from '../../components/ProjectEmpty'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { useVersionTimes } from '../../versions/parts'
import type { ParityProblem } from '../model'
import { askForReasons, askForReasonsShown, RUNS_AGENT_FLAGS } from './ask-agent'
import { DecideDialog, DeleteDialog, GoalDialog, ImportDialog, RowsDialog, RuleDialog, useSave, type Gone } from './dialogs'
import { dayOf, kindName, runsProblem, STATE_KEYS, type Decision } from './model'
import { GroupList, QuietCount, RuleList, RunTable } from './parts'

type Dialog =
  | { kind: 'import' }
  | { kind: 'goal' }
  | { kind: 'decide'; groups: readonly RunGroup[]; itemName: string | null }
  | { kind: 'rows'; runId: string; of?: string; title: string }
  | { kind: 'rule'; rule?: RunRule }
  | { kind: 'delete'; what: Gone }

export function RunsView({ org, project, client, plan, seq }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'id' | 'key'>; client: SpecsClient; plan: ParityPlan; seq: number }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id, planId: plan.id }), [org.orgId, project.id, plan.id])
  const [data, setData] = useState<ParityRuns | null>(null)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const [done, setDone] = useState<string | null>(null)
  const [now] = useState(() => new Date(serverNow()))
  const round = useRef(0)
  const chat = useFlag(RUNS_AGENT_FLAGS[0], org.orgId)
  const writes = useFlag(RUNS_AGENT_FLAGS[1], org.orgId)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.parityRuns.get', { params })
      if (mine !== round.current) return
      setData(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(runsProblem(error))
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
  const saved = (answer: ParityRuns, words: string | null) => {
    // a read that started before this answer is older than it
    round.current += 1
    setData(answer)
    setDialog(null)
    setTicked(new Set())
    setDone(words)
  }
  if (!data) return problem ? <SpecsProblemNotice problem={problem} onRetry={() => void read()} /> : <SkeletonRows rows={4} label={t('specs.parity.loading')} />

  const chosen = data.open.filter((g) => ticked.has(g.id))
  const none = data.runsInAll === 0
  // the rules count for the day of a run, so that a run of last week is not judged by today's date
  const ruleDay = data.runs[0]?.day ?? dayOf(now)
  const common = { client, params, onClose: () => setDialog(null), onStale: () => void read() }
  const open = (d: Dialog) => {
    setDone(null)
    setDialog(d)
  }
  function decide(groups: readonly RunGroup[]) {
    const itemId = groups.length === 1 ? groups[0]!.suggestion?.itemId : null
    if (!itemId) return open({ kind: 'decide', groups, itemName: null })
    // the item's name, for the form; without it the form says that it is one
    void run(async () => {
      const item = await client.call('specs.parity.item', { params: { ...params, itemId } }).catch(() => null)
      const lead = item?.old ?? item?.new[0]
      open({ kind: 'decide', groups, itemName: lead ? [lead.name, lead.ref].filter(Boolean).join(': ') : null })
    })
  }
  const imported = (answer: ImportedRun) => {
    const { run: r } = answer
    const words = answer.already
      ? t('specs.parityRuns.done.already', { day: day(r.day) })
      : [
          t('specs.parityRuns.done.imported', { day: day(r.day), count: r.rows, formatted: formatNumber(r.rows), expected: formatNumber(r.expected), known: formatNumber(r.known), fresh: formatNumber(r.fresh) }),
          ...(answer.same > 0 ? [t('specs.parityRuns.done.same', { count: answer.same, formatted: formatNumber(answer.same) })] : []),
        ].join(' ')
    setDialog(null)
    setTicked(new Set())
    setDone(words)
    void read()
  }
  const decided = (answer: DecidedRunGroups, state: Decision) =>
    saved(
      answer.runs,
      [
        answer.bug ? t('specs.parityRuns.done.bug', { bug: `BUG-${answer.bug.number}` }) : t('specs.parityRuns.done.decided', { state: t(STATE_KEYS[state]) }),
        ...(answer.left > 0 ? [t('specs.parityRuns.done.left', { count: answer.left, formatted: formatNumber(answer.left) })] : []),
      ].join(' '),
    )
  const reopen = (g: RunGroup) => void run(async () => saved((await client.call('specs.parityRuns.decide', { params, body: { state: 'open', groups: [{ id: g.id, version: g.version }] } })).runs, t('specs.parityRuns.done.reopened')))
  const list = {
    busy,
    ticked,
    orgSlug: org.slug,
    projectKey: project.key,
    oldKey: plan.old.project?.key ?? null,
    onTick: (id: string, on: boolean) =>
      setTicked((was) => {
        const next = new Set(was)
        if (on) next.add(id)
        else next.delete(id)
        return next
      }),
    onDecide: decide,
    onRows: (g: RunGroup) => open({ kind: 'rows', runId: g.runId!, of: g.id, title: kindName(g, t) }),
    onReopen: reopen,
  }
  const mayAsk = chat && writes && askForReasonsShown(org.orgId, data)

  return (
    <div className="flex min-w-0 flex-col gap-5" data-runs={data.runsInAll}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-label-lg font-semibold">{t('specs.parityRuns.heading', { name: plan.name })}</h2>
          <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.parityRuns.intro')}</p>
        </div>
        {data.mayEdit && !none && <PrimaryButton className="gap-2" onClick={() => open({ kind: 'import' })} disabled={busy} data-runs-import=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t('specs.parityRuns.import.open')}</PrimaryButton>}
      </div>
      {!data.enabled && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-runs-off="">{t('specs.parityRuns.off')}</p>}
      <div role="status" data-press-result="" className="empty:hidden">{done && <p className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere" data-runs-done="">{done}</p>}</div>
      <SpecsProblemNotice problem={problem ?? failed} onRetry={problem ? () => void read() : undefined} />

      {none ? (
        <ProjectEmpty icon={Scale} data-runs-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t('specs.parityRuns.empty')}</p>
          {data.mayEdit && <PrimaryButton className="gap-2" onClick={() => open({ kind: 'import' })} data-runs-import=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t('specs.parityRuns.import.first')}</PrimaryButton>}
        </ProjectEmpty>
      ) : (
        <QuietCount runs={data} busy={busy} onGoal={() => open({ kind: 'goal' })} />
      )}

      {(!none || data.openInAll > 0) && (
        <section aria-labelledby="runs-open" className="flex min-w-0 flex-col gap-2" data-runs-open={data.openInAll}>
          <div className={`flex min-w-0 flex-wrap items-center justify-between gap-2 -mx-3 rounded-lg border px-3 py-2 ${chosen.length > 0 ? 'sticky top-2 z-10 border-border bg-raised shadow-elev-2' : 'border-transparent'}`}>
            <h3 id="runs-open" className="text-label-sm font-semibold">{t('specs.parityRuns.open.title', { count: data.openInAll, formatted: formatNumber(data.openInAll) })}</h3>
            <span className="flex min-w-0 flex-wrap gap-2">
              {chosen.length > 0 && <PrimaryButton onClick={() => decide(chosen)} disabled={busy || chosen.length > PARITY_RUN_LIMITS.decided} data-runs-decide-ticked={chosen.length}>{t('specs.parityRuns.decide.openMany', { count: chosen.length, formatted: formatNumber(chosen.length) })}</PrimaryButton>}
              {mayAsk && <SecondaryButton className="gap-2" onClick={() => askForReasons(org.orgId, project.id, plan)} data-runs-ask=""><Bot aria-hidden="true" className="size-4 shrink-0" />{t('specs.parityRuns.agent.ask')}</SecondaryButton>}
            </span>
          </div>
          {chosen.length > PARITY_RUN_LIMITS.decided && <p className="text-label-sm" role="alert">{t('specs.parityRuns.decide.tooMany', { max: PARITY_RUN_LIMITS.decided })}</p>}
          {data.open.length === 0 ? <p className="text-label-sm text-foreground/70" data-runs-all-decided="">{t('specs.parityRuns.open.none')}</p> : <GroupList {...list} groups={data.open} mayEdit={data.mayEdit} />}
          {data.openInAll > data.open.length && <p className="text-label-sm text-foreground/70">{t('specs.parityRuns.open.more', { count: data.openInAll - data.open.length, formatted: formatNumber(data.openInAll - data.open.length) })}</p>}
        </section>
      )}

      {!none && (
        <section aria-labelledby="runs-days" className="flex min-w-0 flex-col gap-2">
          <h3 id="runs-days" className="text-label-sm font-semibold">{t('specs.parityRuns.day.title')}</h3>
          <RunTable
            runs={data.runs}
            runsInAll={data.runsInAll}
            mayEdit={data.mayEdit}
            busy={busy}
            onDelete={(r) => open({ kind: 'delete', what: { kind: 'run', run: r } })}
            onRows={(r) => open({ kind: 'rows', runId: r.id, title: t('specs.parityRuns.rows.ofDay', { day: day(r.day) }) })}
          />
        </section>
      )}

      {(!none || data.rules.length > 0) && (
        <section aria-labelledby="runs-rules" className="flex min-w-0 flex-col gap-2" data-runs-rules={data.rules.length}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <h3 id="runs-rules" className="text-label-sm font-semibold">{t('specs.parityRuns.rule.title', { count: data.rules.length, formatted: formatNumber(data.rules.length) })}</h3>
            {data.mayEdit && <SecondaryButton className="gap-2" onClick={() => open({ kind: 'rule' })} disabled={busy} data-runs-add-rule=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.parityRuns.rule.add')}</SecondaryButton>}
          </div>
          {data.rules.length === 0 ? <p className="text-label-sm text-foreground/70">{t('specs.parityRuns.rule.none')}</p> : <RuleList rules={data.rules} day={ruleDay} mayEdit={data.mayEdit} busy={busy} onChange={(rule) => open({ kind: 'rule', rule })} onDelete={(rule) => open({ kind: 'delete', what: { kind: 'rule', rule } })} />}
        </section>
      )}

      {data.decided.length > 0 && (
        <details className="min-w-0" data-runs-decided={data.decidedInAll}>
          <summary className="cursor-pointer text-label-sm font-semibold">{t('specs.parityRuns.decided.title', { count: data.decidedInAll, formatted: formatNumber(data.decidedInAll) })}</summary>
          <div className="flex min-w-0 flex-col gap-2 pt-2">
            <GroupList {...list} groups={data.decided} mayEdit={data.mayEdit} />
            {data.decidedInAll > data.decided.length && <p className="text-label-sm text-foreground/70">{t('specs.parityRuns.open.more', { count: data.decidedInAll - data.decided.length, formatted: formatNumber(data.decidedInAll - data.decided.length) })}</p>}
          </div>
        </details>
      )}

      {dialog?.kind === 'import' && <ImportDialog {...common} now={now} onImported={imported} />}
      {dialog?.kind === 'goal' && <GoalDialog {...common} goal={data.goal} onSaved={(answer) => saved(answer, null)} />}
      {dialog?.kind === 'decide' && <DecideDialog {...common} groups={dialog.groups} now={[...data.open, ...data.decided, ...(data.openInAll > data.open.length ? dialog.groups : [])]} mayFile={data.mayFile} mayName={plan.old.project?.key != null} itemName={dialog.itemName} onDecided={decided} />}
      {dialog?.kind === 'rows' && <RowsDialog {...common} runId={dialog.runId} of={dialog.of} title={dialog.title} />}
      {dialog?.kind === 'rule' && <RuleDialog {...common} rule={dialog.rule && (data.rules.find((r) => r.id === dialog.rule!.id) ?? dialog.rule)} onSaved={(answer) => saved(answer, t(dialog.rule ? 'specs.parityRuns.done.ruleChanged' : 'specs.parityRuns.done.rule'))} />}
      {dialog?.kind === 'delete' && <DeleteDialog {...common} what={dialog.what} onSaved={(answer) => saved(answer, t(dialog.what.kind === 'run' ? 'specs.parityRuns.done.runDeleted' : 'specs.parityRuns.done.ruleDeleted'))} />}
    </div>
  )
}
