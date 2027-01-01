/**
 * RPL-9: closing the old system of a parity plan (`?view=closing`): the list of what has to be done with its proofs, what
 * the agent proposes for it, closing itself, and what comes years later. Editors work on the list; an owner or admin of
 * both projects closes the system; everyone who reads the project reads it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, Bot, ListPlus, Plus } from 'lucide-react'
import { needsSecondPerson, type Closing, type ClosingDate, type ClosingPoint, type ParityPlan, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { useFlag } from '../../../shell/flags'
import { useSession } from '../../../shell/session'
import { AddSomebody, addSomebodyHref } from '../../components/AddSomebody'
import { ProjectEmpty } from '../../components/ProjectEmpty'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { useMembers } from '../../open-points/parts'
import type { ParityProblem } from '../model'
import { ALONE } from '../parts'
import { askToFill, askToFillShown, CLOSING_AGENT_FLAGS } from './ask-agent'
import { AskDialog, CloseDialog, DateDialog, DoneDialog, PointDialog, ProofDialog, useSave, type Asked } from './dialogs'
import { closingProblem } from './model'
import { ClosedNote, DateList, PointList, Progress, Proposal } from './parts'

type Dialog = { kind: 'point'; point?: ClosingPoint } | { kind: 'prove'; point: ClosingPoint } | { kind: 'close' } | { kind: 'date'; date?: ClosingDate } | { kind: 'done'; date: ClosingDate } | { kind: 'ask'; asked: Asked }

export function ClosingView({ org, project, client, plan, seq }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'allowed' | 'id' | 'key'>; client: SpecsClient; plan: ParityPlan; seq: number }) {
  const { t } = useTranslation()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id, planId: plan.id }), [org.orgId, project.id, plan.id])
  const [data, setData] = useState<Closing | null>(null)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [now] = useState(() => new Date(serverNow()))
  const round = useRef(0)
  const me = useSession().session?.user.id ?? ''
  const members = useMembers(org, project.id, client)
  // the button shows again when a switch changes while the page is open
  useFlag(CLOSING_AGENT_FLAGS[0], org.orgId)
  useFlag(CLOSING_AGENT_FLAGS[1], org.orgId)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.closing.get', { params })
      if (mine !== round.current) return
      setData(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(closingProblem(error))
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
  /** A read that started before this answer is older than it. */
  const put = (answer: Closing) => {
    round.current += 1
    setData(answer)
  }
  const saved = (words: string | null) => (answer: Closing) => {
    put(answer)
    setDialog(null)
    setDone(words)
  }
  if (!data) return problem ? <SpecsProblemNotice problem={problem} onRetry={() => void read()} /> : <SkeletonRows rows={4} label={t('specs.parity.loading')} />

  const { list, old, mayEdit } = data
  const open = (d: Dialog) => {
    setDone(null)
    setDialog(d)
  }
  const act = (words: string | null, call: () => Promise<Closing>) => {
    setDone(null)
    void run(async () => saved(words)(await call()))
  }
  const common = { client, params, onClose: () => setDialog(null), onStale: () => void read() }
  const alone = org.personal
  const onlyYou = !alone && data.onlyYou === true
  const closed = list?.closed ?? null
  const left = list?.points.filter((p) => !p.done) ?? []
  const withoutItem = left.filter((p) => p.item === null)
  /** The point or date as it is now; one that somebody deleted meanwhile stays as it was, and the API says that it is gone. */
  const pointNow = (p: ClosingPoint) => list?.points.find((x) => x.id === p.id) ?? p
  const dateNow = (d: ClosingDate) => list?.dates.find((x) => x.id === d.id) ?? d

  return (
    <div className="flex min-w-0 flex-col gap-5" data-closing={list ? (closed ? 'closed' : 'open') : 'none'}>
      <div className="min-w-0">
        <h2 className="text-label-lg font-semibold wrap-anywhere">{t('specs.closing.heading', { name: old.name })}</h2>
        <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.closing.intro')}</p>
      </div>
      {!data.enabled && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-closing-off="">{t('specs.closing.off')}</p>}
      <div role="status" data-press-result="" className="empty:hidden">{done && <p className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere" data-closing-done-note="">{done}</p>}</div>
      <SpecsProblemNotice problem={problem ?? failed} onRetry={problem ? () => void read() : undefined} />

      {!list ? (
        <ProjectEmpty icon={Archive} data-closing-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t('specs.closing.empty')}</p>
          {mayEdit && <PrimaryButton className="gap-2" disabled={busy} onClick={() => act(null, () => client.call('specs.closing.start', { params }))} data-closing-start=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.closing.start')}</PrimaryButton>}
        </ProjectEmpty>
      ) : (
        <>
          <section aria-label={t('specs.closing.stand')} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border border-border px-4 py-3">
            {closed ? <ClosedNote closed={closed} name={old.name} open={left.length} readOnly={old.readOnly} /> : <Progress points={list.points} />}
            {data.mayClose && (closed ? <SecondaryButton disabled={busy} onClick={() => open({ kind: 'ask', asked: { kind: 'reopen' } })} data-closing-reopen="">{t('specs.closing.reopen.open')}</SecondaryButton> : data.enabled && <PrimaryButton className="gap-2" disabled={busy} onClick={() => open({ kind: 'close' })} data-closing-close=""><Archive aria-hidden="true" className="size-4 shrink-0" />{t('specs.closing.close.button')}</PrimaryButton>)}
            {!data.mayClose && mayEdit && !closed && <p className="basis-full text-label-sm text-foreground/70">{t('specs.closing.close.who')}</p>}
          </section>

          {list.proposal && (
            <Proposal
              key={list.proposal.id}
              proposal={list.proposal}
              points={list.points}
              mayEdit={mayEdit}
              busy={busy}
              orgSlug={org.slug}
              onAccept={(points) => act(t('specs.closing.done.accepted'), () => client.call('specs.closing.acceptProposal', { params, body: { proposalId: list.proposal!.id, ...(points ? { points } : {}) } }))}
              onRefuse={() => act(t('specs.closing.done.refused'), () => client.call('specs.closing.dropProposal', { params, query: { proposalId: list.proposal!.id } }))}
            />
          )}

          <section aria-labelledby="closing-points" className="flex min-w-0 flex-col gap-3" data-closing-points={list.points.length}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h3 id="closing-points" className="text-label-sm font-semibold">{t('specs.closing.points')}</h3>
              {mayEdit && (
                <span className="flex min-w-0 flex-wrap gap-2">
                  {askToFillShown(org.orgId, data) && <SecondaryButton className="gap-2" onClick={() => askToFill(org.orgId, project.id, plan)} data-closing-ask-agent=""><Bot aria-hidden="true" className="size-4 shrink-0" />{t('specs.closing.agent.ask')}</SecondaryButton>}
                  {withoutItem.length > 0 && <SecondaryButton className="gap-2" disabled={busy} onClick={() => act(t('specs.closing.done.items', { count: withoutItem.length, formatted: formatNumber(withoutItem.length) }), () => client.call('specs.closing.makeItems', { params, body: {} }))} data-closing-items={withoutItem.length}><ListPlus aria-hidden="true" className="size-4 shrink-0" />{t('specs.closing.items', { count: withoutItem.length, formatted: formatNumber(withoutItem.length) })}</SecondaryButton>}
                  {!closed && <SecondaryButton className="gap-2" disabled={busy} onClick={() => open({ kind: 'point' })} data-closing-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.closing.point.add')}</SecondaryButton>}
                </span>
              )}
            </div>
            {onlyYou && !closed && list.points.some((p) => !p.done && needsSecondPerson(p.kind)) && (
              <p className={ALONE} data-closing-only-you="">{t('specs.closing.onlyYou')}<AddSomebody href={addSomebodyHref(org.slug, project)} /></p>
            )}
            {list.points.length === 0 ? (
              <p className="text-label-sm text-foreground/70">{t('specs.closing.noPoints')}</p>
            ) : (
              <PointList
                points={list.points}
                mayEdit={mayEdit}
                closed={closed !== null}
                busy={busy}
                me={me}
                orgSlug={org.slug}
                projectKey={project.key}
                onEdit={(point) => open({ kind: 'point', point })}
                onProve={(point) => open({ kind: 'prove', point })}
                onDelete={(point) => open({ kind: 'ask', asked: { kind: 'point', point } })}
                onConfirm={(p) => act(t('specs.closing.done.confirmed', { name: p.name }), () => client.call('specs.closing.confirm', { params: { ...params, pointId: p.id }, body: { version: p.version } }))}
              />
            )}
          </section>

          <DateList
            dates={list.dates}
            points={list.points}
            mayKeep={data.mayKeepDates}
            mayAdd={mayEdit}
            alone={alone}
            busy={busy}
            me={me}
            onAdd={() => open({ kind: 'date' })}
            onDone={(date) => open({ kind: 'done', date })}
            onEdit={(date) => open({ kind: 'date', date })}
            onDelete={(date) => open({ kind: 'ask', asked: { kind: 'date', date } })}
            onConfirm={(d) => act(t('specs.closing.done.confirmed', { name: d.name }), () => client.call('specs.closing.confirmDate', { params: { ...params, dateId: d.id }, body: { version: d.version } }))}
          />
        </>
      )}

      {list && dialog?.kind === 'point' && <PointDialog {...common} {...(dialog.point ? { point: pointNow(dialog.point) } : {})} members={members} onSaved={saved(t(dialog.point ? 'specs.closing.done.changed' : 'specs.closing.done.added'))} />}
      {list && dialog?.kind === 'prove' && <ProofDialog {...common} point={pointNow(dialog.point)} alone={alone} onlyYou={onlyYou} onHalf={put} onSaved={saved(t('specs.closing.done.proved'))} />}
      {list && dialog?.kind === 'close' && <CloseDialog {...common} closing={data} list={list} now={now} onSaved={saved(t('specs.closing.done.closed', { name: old.name }))} />}
      {list && dialog?.kind === 'date' && <DateDialog {...common} {...(dialog.date ? { date: dateNow(dialog.date) } : {})} points={list.points} now={now} alone={alone} onlyYou={onlyYou} onSaved={saved(t(dialog.date ? 'specs.closing.done.dateChanged' : 'specs.closing.done.dateAdded'))} />}
      {list && dialog?.kind === 'done' && <DoneDialog {...common} date={dateNow(dialog.date)} alone={alone} onlyYou={onlyYou} onSaved={saved(t('specs.closing.done.dateDone'))} />}
      {list && dialog?.kind === 'ask' && <AskDialog {...common} asked={dialog.asked} list={list} onSaved={saved(t(dialog.asked.kind === 'reopen' ? 'specs.closing.done.reopened' : 'specs.closing.done.deleted'))} />}
    </div>
  )
}
