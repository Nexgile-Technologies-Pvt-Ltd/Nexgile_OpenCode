/**
 * One demand (SCP-1): its words as the source has them and where they stand, the requirements that answer it or were
 * proposed for it, and the project's answer. A clause of a contract also says what is delivered, how far it is, and that the
 * customer accepted it (SCP-2). **Save and next** goes on through the list.
 *
 * Requirements are linked and taken away at once; the answer is stored by **Save**, from the revision that was shown. When
 * somebody else changed the demand meanwhile, the dialog shows what they stored and lets the person decide.
 *
 * SCP-7: a control of a regulation shows the state Nexgile worked out, its tests and its proofs (`../controls`). On the
 * organisation's page (`projectKey` null) it has none of its own: the answer there holds for all projects.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_KINDS, DEMAND_LIMITS, type Demand, type DemandList, type DemandState, type UpdateDemandBody } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ControlSection } from '../controls/ControlSection'
import { useFlag } from '../../shell/flags'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useOneAction } from '../hooks/useOneAction'
import { ChoiceList, useChoices } from '../sources/SourceTarget'
import type { Choices } from '../sources/choices'
import { useVersionTimes } from '../versions/parts'
import { CLAUSE_FIELDS, ClauseFacts, clauseFormOf, ClauseFields, clauseSays, DeliveryState, firstFault, type ClauseForm } from './clause'
import { unlessGone } from '../specs-errors'
import { CHANGE_KEYS, characters, demandsProblem, KIND_KEYS, needsReason, NOTE_KEYS, REASON_KEYS, stateKey, statesOf, whyEmpty, type DemandKind } from './model'
import { describedBy, FIELD, KindBadge, Labelled, Quote, RequirementName, SELECT, StateBadge, type DemandsClient } from './parts'

export interface Person {
  userId: string
  name: string
}

interface Form extends ClauseForm {
  title: string
  state: DemandState
  kind: DemandKind
  reason: string
  answer: string
  ownerUserId: string
  dueOn: string
}
const formOf = (d: Demand): Form => ({ title: d.title ?? '', state: d.state, kind: d.kind, reason: d.reason, answer: d.answer, ownerUserId: d.ownerUserId ?? '', dueOn: d.dueOn ?? '', ...clauseFormOf(d.clause) })
const FIELDS = ['title', 'state', 'kind', 'reason', 'answer', 'ownerUserId', 'dueOn', ...CLAUSE_FIELDS] as const satisfies ReadonlyArray<keyof Form>

/** What the person changed, as the API takes it. */
export function answerBody(d: Demand, form: Form): UpdateDemandBody | null {
  const before = formOf(d)
  const now = { ...form, title: form.title.trim(), reason: form.reason.trim(), answer: form.answer.trim(), deliverable: form.deliverable.trim(), acceptance: form.acceptance.trim(), proof: form.proof.trim() }
  if (FIELDS.every((f) => now[f] === before[f])) return null
  return {
    revision: d.revision,
    ...(now.title !== before.title ? { title: now.title || null } : {}),
    ...(now.state !== before.state ? { state: now.state } : {}),
    ...(now.kind !== before.kind ? { kind: now.kind } : {}),
    ...(now.reason !== before.reason ? { reason: now.reason } : {}),
    ...(now.answer !== before.answer ? { answer: now.answer } : {}),
    ...(now.ownerUserId !== before.ownerUserId ? { ownerUserId: now.ownerUserId || null } : {}),
    ...(now.dueOn !== before.dueOn ? { dueOn: now.dueOn || null } : {}),
    ...(now.deliverable !== before.deliverable ? { deliverable: now.deliverable || null } : {}),
    ...(now.acceptance !== before.acceptance ? { acceptance: now.acceptance || null } : {}),
    ...(now.penalty !== before.penalty ? { hasPenalty: now.penalty === '' ? null : now.penalty === 'yes' } : {}),
    ...(now.acceptedOn !== before.acceptedOn || now.proof !== before.proof ? { accepted: now.acceptedOn ? { on: now.acceptedOn, proof: now.proof } : null } : {}),
  }
}

/** The form once the server has a newer demand: what the person did not touch follows it. A state and its reason are one. */
export function followed(form: Form, before: Demand, now: Demand): Form {
  const [old, next] = [formOf(before), formOf(now)]
  const out = { ...form }
  const isStated = form.state !== old.state || form.reason !== old.reason
  for (const f of FIELDS) if (form[f] === old[f] && !(isStated && (f === 'state' || f === 'reason'))) Object.assign(out, { [f]: next[f] })
  return out
}

/** Both changed the same of it, to something else: then the person decides, when they save. */
export function meets(form: Form, before: Demand, now: Demand): boolean {
  const [old, next] = [formOf(before), formOf(now)]
  const bothChanged = (fields: readonly (keyof Form)[]) => fields.some((f) => form[f] !== old[f]) && fields.some((f) => next[f] !== old[f]) && fields.some((f) => form[f] !== next[f])
  return bothChanged(['state', 'reason']) || FIELDS.some((f) => bothChanged([f]))
}

/** Where the words stand: the file, its headings, the row of a sheet. */
export function DemandSourceLine({ demand: d, files }: { demand: Demand; files: DemandList['files'] }) {
  const { t } = useTranslation()
  const file = files.find((f) => f.fileId === d.fileId)
  const parts = [file ? (file.name ?? t('specs.demands.files.hidden')) : null, ...d.headingPath, d.row === null ? null : t('specs.demands.field.row', { row: d.row })].filter((x): x is string => x !== null && x !== '')
  if (parts.length === 0) return <p className="text-label-sm text-foreground/70">{t('specs.demands.field.byHand')}</p>
  return <p className="text-label-sm wrap-anywhere text-foreground/70" dir="auto" data-demand-source="">{parts.join(' › ')}</p>
}

export interface DemandDialogProps {
  client: DemandsClient
  orgId: string
  orgSlug: string
  projectId: string
  /** Null on the organisation's page: only a project links requirements and adds proofs. */
  projectKey: string | null
  list: Pick<DemandList, 'id' | 'files'>
  demandId: string
  /** The demand as the page has it; else it is read. */
  known: Demand | null
  mayEdit: boolean
  /** The list is the project's own, so its demands can be changed too, not only the answers. */
  mayEditList: boolean
  /** The demands are controls, whose state is worked out (SCP-7). */
  isControls: boolean
  people: readonly Person[]
  /** Another demand after this one; null: this is the last. */
  onNext: (() => void) | null
  onClose(): void
  /** Something was stored: the page reads its list again. */
  onChanged(demand: Demand): void
}

export function DemandDialog({ client, orgId, orgSlug, projectId, projectKey, list, demandId, known, mayEdit, mayEditList, isControls, people, onNext, onClose, onChanged }: DemandDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const params = useMemo(() => ({ orgId, projectId, listId: list.id }), [orgId, projectId, list.id])
  const [demand, setDemand] = useState<Demand | null>(known)
  const [failed, setFailed] = useState<unknown>(null)
  const [form, setForm] = useState<Form | null>(known ? formOf(known) : null)
  const [tried, setTried] = useState(false)
  const [isLeaving, setLeaving] = useState(false)
  /** What somebody else stored while the person wrote. */
  const [theirs, setTheirs] = useState<Demand | null>(null)
  const [said, setSaid] = useState('')
  const { busy, problem, setProblem, run } = useOneAction(demandsProblem)
  const controlParams = useMemo(() => ({ ...params, demandId }), [params, demandId])
  const clauseOn = useFlag('specs.contract_scope', orgId)

  const read = useCallback(async (): Promise<Demand | null> => (await client.call('specs.demands.list', { params, query: { view: 'listed', demandId, limit: 1 } })).items[0] ?? null, [client, params, demandId])
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (known && round === 0) return
    let live = true
    setFailed(null)
    read().then(
      (d) => {
        if (!live) return
        if (d) {
          setDemand(d)
          setForm(formOf(d))
        } else setFailed('gone')
      },
      (error: unknown) => live && setFailed(error),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page makes a new dialog for each demand
  }, [read, round])

  if (demand === null || form === null) {
    return (
      <SettingsDialog name="demand" title={t('specs.demands.demand.title')} wide="lg" onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('specs.demands.close')}</SecondaryButton>}>
        {failed === null ? <SkeletonRows rows={3} label={t('specs.demands.loading')} /> : failed === 'gone' ? <Notice>{t('specs.demands.demand.gone')}</Notice> : <SpecsProblemNotice problem={demandsProblem(failed)} onRetry={() => setRound((n) => n + 1)} />}
      </SettingsDialog>
    )
  }

  // The list behind the dialog was read again: it goes on from there. Who opened it right after a change of their own is not asked about that change
  if (known && known.revision > demand.revision && theirs === null && !busy && !meets(form, demand, known)) {
    setForm(followed(form, demand, known))
    setDemand(known)
  }

  const body = answerBody(demand, form)
  const isClause = demand.clause !== null && clauseOn && mayEdit
  const accepted = demand.requirements.filter((r) => r.status === 'accepted')
  const proposed = demand.requirements.filter((r) => r.status === 'proposed')
  const isMissing = needsReason(form.state, form.reason, accepted.some((r) => !r.isGone), isControls)
  const tooLong = characters(form.reason.trim()) > DEMAND_LIMITS.reasonChars
  const reasonFault = tooLong ? t('specs.demands.answer.tooLong', { max: DEMAND_LIMITS.reasonChars }) : isMissing && (tried || problem?.needsReason) ? t(form.state === 'met' ? 'specs.demands.answer.metNeeds' : 'specs.demands.answer.needsReason') : null
  const answerFault = characters(form.answer.trim()) > DEMAND_LIMITS.answerChars ? t('specs.demands.answer.tooLong', { max: DEMAND_LIMITS.answerChars }) : null
  const change = (next: Partial<Form>) => {
    setLeaving(false)
    setProblem(null)
    setForm((f) => ({ ...f!, ...next }))
  }
  /** The server's newer demand; what the person wrote stays. */
  const take = (now: Demand) => {
    setForm((f) => followed(f!, demand, now))
    setDemand(now)
    onChanged(now)
  }
  const leave = () => {
    if (mayEdit && body !== null && !isLeaving) setLeaving(true)
    else onClose()
  }
  const save = (then: 'close' | 'next') => {
    setTried(true)
    if (isMissing || tooLong) return document.getElementById(`${id}-reason`)?.focus()
    if (answerFault) return document.getElementById(`${id}-answer`)?.focus()
    const wrong = isClause ? firstFault(form) : null
    if (wrong) return document.getElementById(`${id}-${wrong}`)?.focus()
    const go = then === 'next' && onNext ? onNext : onClose
    if (body === null) return go()
    void run(async () => {
      try {
        const now = await client.call('specs.demands.update', { params: { ...params, demandId }, body })
        onChanged(now)
        go()
      } catch (error) {
        if (demandsProblem(error).stale) {
          const now = await read()
          if (now) return setTheirs(now)
        }
        throw error
      }
    })
  }

  return (
    <SettingsDialog
      name="demand"
      title={<span dir="auto" className="wrap-anywhere">{demand.number ?? t('specs.demands.demand.title')}</span>}
      busy={busy}
      wide="lg"
      scrollBody
      onClose={leave}
      onSubmit={() => {
        if (mayEdit && !theirs) save('close')
      }}
      actions={
        mayEdit ? (
          <>
            <SecondaryButton onClick={leave} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
            {onNext && <SecondaryButton onClick={(event) => !saysHalfDate(event.currentTarget.form) && save('next')} disabled={busy || theirs !== null} data-demand-save-next="">{t('specs.demands.answer.saveNext')}</SecondaryButton>}
            <PrimaryButton type="submit" disabled={busy || theirs !== null} aria-disabled={busy || theirs !== null} data-demand-save="">{t(busy ? 'specs.demands.saving' : 'specs.demands.save')}</PrimaryButton>
          </>
        ) : (
          <>
            {onNext && <SecondaryButton onClick={onNext}>{t('specs.demands.demand.next')}</SecondaryButton>}
            <SecondaryButton onClick={onClose}>{t('specs.demands.close')}</SecondaryButton>
          </>
        )
      }
    >
      {isLeaving && (
        <div role="alert" className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-demand-unsaved="">
          <span className="min-w-0 flex-1 basis-48">{t('specs.demands.answer.unsaved')}</span>
          <SecondaryButton onClick={onClose} data-demand-discard="">{t('specs.demands.answer.discard')}</SecondaryButton>
          <SecondaryButton onClick={() => setLeaving(false)}>{t('specs.demands.answer.keep')}</SecondaryButton>
        </div>
      )}
      <section className="flex min-w-0 flex-col gap-2" aria-label={t('specs.demands.demand.words')}>
        <div className="flex flex-wrap items-center gap-2">
          <KindBadge kind={demand.kind} />
          {/* the state of a control is worked out: its own section says it */}
          {(!isControls || projectKey === null) && <StateBadge state={demand.state} isControl={isControls} />}
          {demand.change && <span className="rounded border border-accent/40 px-1.5 py-0.5 text-label-sm text-accent">{t(CHANGE_KEYS[demand.change])}</span>}
        </div>
        {demand.title !== null && <p className="font-semibold wrap-anywhere" dir="auto" data-demand-title="">{demand.title}</p>}
        <Quote className="max-h-60" scrolls={t('specs.demands.demand.words')}>{demand.text}</Quote>
        <DemandSourceLine demand={demand} files={list.files} />
        {demand.previousText !== null && (
          <details className="text-label-sm">
            <summary className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.demands.demand.before')}</summary>
            <Quote className="mt-2 text-foreground/70">{demand.previousText}</Quote>
          </details>
        )}
        {demand.note && demand.state === 'open' && (
          <p className="text-label-sm font-medium" data-demand-note={demand.note}>
            {t(NOTE_KEYS[demand.note])}
            {demand.noteDetail && <span className="font-normal text-foreground/70" dir="auto"> {demand.noteDetail}</span>}
          </p>
        )}
      </section>

      {isControls && projectKey !== null && demand.status === 'listed' && (
        <ControlSection
          client={client}
          params={controlParams}
          at={{ orgSlug, projectKey }}
          mayEdit={mayEdit}
          changeKey={[demand.revision, demand.state, ...demand.requirements.map((r) => `${r.id}${r.status}${r.isGone}`)].join(' ')}
          onChanged={(now) => (now ? take(now.demand) : onChanged(demand))}
        />
      )}

      {projectKey !== null && <section className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-requirements`} data-demand-requirements={accepted.length} data-demand-proposed={proposed.length}>
        <h3 id={`${id}-requirements`} tabIndex={-1} className="text-label-sm font-semibold outline-none">{t('specs.demands.requirement.title')}</h3>
        <p role="status" className="sr-only">{said}</p>
        {demand.requirements.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.demands.requirement.none')}</p>}
        {demand.requirements.length > 0 && (
          <ul className="flex min-w-0 flex-col gap-2">
            {demand.requirements.map((r) => {
              const decide = (decision: 'accept' | 'decline') =>
                void run(async () => {
                  await client.call('specs.demandLinks.decide', { params, body: { decision, linkIds: [r.id] } })
                  const now = await read()
                  if (now) take(now)
                  setSaid(t(decision === 'accept' ? 'specs.demands.requirement.accepted' : 'specs.demands.requirement.declined'))
                  document.getElementById(`${id}-requirements`)?.focus()
                })
              return (
                <li key={r.id} className="flex min-w-0 flex-col gap-1 rounded-md border border-border px-2 py-1.5 text-label-sm" data-demand-requirement={r.anchor} data-status={r.status}>
                  <RequirementName orgSlug={orgSlug} projectKey={projectKey} requirement={r} />
                  {r.status === 'proposed' && <span className="text-foreground/70">{t('specs.demands.requirement.proposed')}{r.reason && <span dir="auto"> {r.reason}</span>}</span>}
                  {/* a criterion or a rule is the sentence itself, and stands above with its words */}
                  {r.quote !== null && (
                    <span className="flex min-w-0 flex-col gap-1" data-requirement-sentence="">
                      <span className="text-foreground/70">{t('specs.demands.requirement.sentence')}</span>
                      <Quote>{r.quote}</Quote>
                    </span>
                  )}
                  {mayEdit && (
                    <span className="flex flex-wrap gap-2">
                      {r.status === 'proposed' ? (
                        <>
                          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy || r.isGone} onClick={() => decide('accept')} aria-label={t('specs.demands.requirement.acceptOf', { name: `${r.title} ${r.anchor}` })} data-requirement-accept="">{t('specs.demands.accept')}</SecondaryButton>
                          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={() => decide('decline')} aria-label={t('specs.demands.requirement.declineOf', { name: `${r.title} ${r.anchor}` })} data-requirement-decline="">{t('specs.demands.decline')}</SecondaryButton>
                        </>
                      ) : (
                        <SecondaryButton
                          className="h-7 px-2 text-label-sm"
                          disabled={busy}
                          aria-label={t('specs.demands.requirement.removeOf', { name: `${r.title} ${r.anchor}` })}
                          data-requirement-remove=""
                          onClick={() =>
                            void run(async () => {
                              const now = (await unlessGone(client.call('specs.demandLinks.delete', { params: { ...params, demandId, linkId: r.id } }))) ?? (await read())
                              if (now) take(now)
                              setSaid(t('specs.demands.requirement.removed'))
                              document.getElementById(`${id}-requirements`)?.focus()
                            })
                          }
                        >
                          {t('specs.demands.requirement.remove')}
                        </SecondaryButton>
                      )}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {mayEdit && demand.requirements.length < DEMAND_LIMITS.linksPerDemand && (
          <RequirementPicker
            client={client}
            orgId={orgId}
            projectId={projectId}
            taken={new Set(accepted.map((r) => `${r.documentId} ${r.anchor}`))}
            busy={busy}
            onPick={(documentId, anchor) =>
              run(async () => {
                take(await client.call('specs.demandLinks.create', { params: { ...params, demandId }, body: { documentId, anchor } }))
                setSaid(t('specs.demands.requirement.added'))
              })
            }
          />
        )}
      </section>}

      <section className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-answer-title`}>
        <h3 id={`${id}-answer-title`} className="text-label-sm font-semibold">{t(projectKey === null ? 'specs.controls.org.answer' : 'specs.demands.answer.title')}</h3>
        {projectKey === null && <p className="text-label-sm text-foreground/70">{t('specs.controls.org.answerHint')}</p>}
        {theirs && (
          <div role="alert" className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-demand-stale="">
            <p>{t('specs.demands.answer.stale')}</p>
            <p className="flex min-w-0 flex-wrap items-center gap-2"><StateBadge state={theirs.state} isControl={isControls} /><span className="min-w-0 whitespace-pre-wrap wrap-anywhere" dir="auto">{[theirs.title === demand.title ? null : theirs.title, theirs.reason, theirs.answer].filter(Boolean).join('\n')}</span></p>
            {clauseSays(theirs) && <ClauseFacts demand={theirs} />}
            {theirs.clause?.accepted && <DeliveryState clause={theirs.clause} />}
            <div className="flex flex-wrap gap-2">
              <SecondaryButton
                data-demand-theirs=""
                onClick={() => {
                  setDemand(theirs)
                  setForm(formOf(theirs))
                  setTheirs(null)
                  onChanged(theirs)
                }}
              >
                {t('specs.demands.answer.theirs')}
              </SecondaryButton>
              <SecondaryButton
                data-demand-mine=""
                onClick={() => {
                  take(theirs)
                  setTheirs(null)
                }}
              >
                {t('specs.demands.answer.mine')}
              </SecondaryButton>
            </div>
          </div>
        )}
        {mayEdit ? (
          <AnswerFields id={id} form={form} demand={demand} mayEditList={mayEditList} isControls={isControls} people={people} busy={busy || theirs !== null} reasonFault={reasonFault} answerFault={answerFault} onChange={change} />
        ) : (
          <AnswerText demand={demand} isControl={isControls} />
        )}
        {!(problem?.needsReason && reasonFault) && !isClause && <SpecsProblemNotice problem={problem} />}
      </section>
      {demand.clause !== null && (
        <section className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-clause-title`} data-demand-clause={demand.clause.delivery}>
          <h3 id={`${id}-clause-title`} className="text-label-sm font-semibold">{t('specs.demands.clause.title')}</h3>
          <DeliveryState clause={demand.clause} />
          {isClause ? <ClauseFields id={id} form={form} busy={busy || theirs !== null} tried={tried} onChange={change} /> : <ClauseFacts demand={demand} />}
          {isClause && !(problem?.needsReason && reasonFault) && <SpecsProblemNotice problem={problem} />}
        </section>
      )}
    </SettingsDialog>
  )
}

const reasonKey = (state: DemandState, isControl: boolean) => (isControl && state === 'not_a_demand' ? 'specs.controls.answer.whyNotRelevant' : REASON_KEYS[state])

function AnswerFields({ id, form, demand, mayEditList, isControls, people, busy, reasonFault, answerFault, onChange }: { id: string; form: Form; demand: Demand; mayEditList: boolean; isControls: boolean; people: readonly Person[]; busy: boolean; reasonFault: string | null; answerFault: string | null; onChange(next: Partial<Form>): void }) {
  const { t } = useTranslation()
  const isKnown = form.ownerUserId === '' || people.some((p) => p.userId === form.ownerUserId)
  const answerHint = t('specs.demands.answer.textHint')
  return (
    <>
      {isControls && mayEditList && (
        <Labelled id={`${id}-title`} label={t('specs.demands.add.ownTitle')}>
          <input id={`${id}-title`} dir="auto" autoComplete="off" maxLength={DEMAND_LIMITS.titleChars} className={FIELD} value={form.title} disabled={busy} onChange={(event) => onChange({ title: event.target.value })} data-demand-field="title" />
        </Labelled>
      )}
      <div className="flex min-w-0 flex-wrap gap-3">
        <Labelled id={`${id}-state`} label={t('specs.demands.field.state')}>
          <select id={`${id}-state`} autoFocus className={SELECT} value={form.state} disabled={busy} onChange={(event) => onChange({ state: event.target.value as DemandState })} data-demand-field="state">
            {/* a state from before the list was a regulation's stays until somebody chooses another */}
            {!statesOf(isControls).includes(demand.state) && <option value={demand.state}>{t(stateKey(demand.state, isControls))}</option>}
            {statesOf(isControls).map((s) => <option key={s} value={s}>{t(stateKey(s, isControls))}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-kind`} label={t('specs.demands.field.kind')}>
          <select id={`${id}-kind`} className={SELECT} value={form.kind} disabled={busy || !mayEditList} onChange={(event) => onChange({ kind: event.target.value as DemandKind })} data-demand-field="kind">
            {DEMAND_KINDS.map((k) => <option key={k} value={k}>{t(KIND_KEYS[k])}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-owner`} label={t('specs.demands.field.owner')}>
          <select id={`${id}-owner`} className={SELECT} value={form.ownerUserId} disabled={busy} onChange={(event) => onChange({ ownerUserId: event.target.value })} data-demand-field="owner">
            <option value="">{t('specs.demands.owner.none')}</option>
            {!isKnown && <option value={form.ownerUserId}>{demand.ownerName ?? t('specs.demands.owner.former')}</option>}
            {people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-due`} label={t('specs.demands.field.due')}>
          <input id={`${id}-due`} type="date" className={SELECT} value={form.dueOn} disabled={busy} onChange={(event) => onChange({ dueOn: event.target.value })} data-demand-field="due" />
        </Labelled>
      </div>
      <Labelled id={`${id}-reason`} label={t(reasonKey(form.state, isControls))} fault={reasonFault}>
        <textarea id={`${id}-reason`} rows={2} dir="auto" className={FIELD} value={form.reason} disabled={busy} onChange={(event) => onChange({ reason: event.target.value })} {...describedBy(`${id}-reason`, { fault: reasonFault })} data-demand-field="reason" />
      </Labelled>
      <Labelled id={`${id}-answer`} label={t('specs.demands.field.answer')} hint={answerHint} fault={answerFault}>
        <textarea id={`${id}-answer`} rows={4} dir="auto" className={FIELD} value={form.answer} disabled={busy} onChange={(event) => onChange({ answer: event.target.value })} {...describedBy(`${id}-answer`, { hint: answerHint, fault: answerFault })} data-demand-field="answer" />
      </Labelled>
    </>
  )
}

function AnswerText({ demand: d, isControl }: { demand: Demand; isControl: boolean }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const facts: Array<[string, string]> = [
    [t('specs.demands.field.state'), t(stateKey(d.state, isControl))],
    ...(d.reason ? [[t(reasonKey(d.state, isControl)), d.reason] as [string, string]] : []),
    ...(d.answer ? [[t('specs.demands.field.answer'), d.answer] as [string, string]] : []),
    ...(d.ownerUserId ? [[t('specs.demands.field.owner'), d.ownerName ?? t('specs.demands.owner.former')] as [string, string]] : []),
    ...(d.dueOn ? [[t('specs.demands.field.due'), day(d.dueOn)] as [string, string]] : []),
  ]
  return (
    <dl className="flex min-w-0 flex-col gap-2 text-label-sm" data-demand-answer="">
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-foreground/70">{label}</dt>
          <dd className="whitespace-pre-wrap wrap-anywhere" dir="auto">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The project's requirements by their words; one is linked when it is pressed. */
function RequirementPicker({ client, orgId, projectId, taken, busy, onPick }: { client: DemandsClient; orgId: string; projectId: string; taken: ReadonlySet<string>; busy: boolean; onPick(documentId: string, anchor: string): Promise<void> }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [isOpen, setOpen] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const load = useMemo(
    () =>
      isOpen
        ? async (q: string): Promise<Choices> => {
            const found = await client.call('specs.demandRequirements.search', { params: { orgId, projectId }, query: q.trim() ? { q: q.trim() } : {} })
            return { more: found.isMore, items: found.items.map((r) => ({ id: `${r.documentId} ${r.anchor}`, text: r.text || r.title, note: `${r.title}${r.anchor.startsWith('#') ? '' : ` ${r.anchor}`}` })) }
          }
        : null,
    [client, orgId, projectId, isOpen],
  )
  const { state, retry } = useChoices(load, query)
  useEffect(() => {
    if (isOpen) area.current?.querySelector('input')?.focus()
  }, [isOpen])
  if (!isOpen) return <SecondaryButton className="h-8 w-fit px-3 text-label-sm" disabled={busy} onClick={() => setOpen(true)} data-requirement-add="">{t('specs.demands.requirement.add')}</SecondaryButton>
  return (
    <div ref={area}>
      <ChoiceList
        name="requirement"
        searchLabel={t('specs.demands.requirement.search')}
        listLabel={t('specs.demands.requirement.list')}
        query={query}
        state={{ ...state, items: state.items.filter((i) => !taken.has(i.id)) }}
        empty={t({ taken: 'specs.demands.requirement.noMore', nothing: 'specs.sources.add.nothing', none: 'specs.demands.requirement.empty' }[whyEmpty(query, state.items.length)])}
        fault={null}
        onQuery={setQuery}
        onChoose={(chosen) => {
          if (busy) return
          const [documentId, ...anchor] = chosen.split(' ')
          void onPick(documentId!, anchor.join(' ')).then(() => area.current?.querySelector('input')?.focus())
        }}
        onRetry={retry}
      />
    </div>
  )
}
