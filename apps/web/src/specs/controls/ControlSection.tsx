/**
 * What Nexgile works out about a control, in its dialog (SCP-7): the state with its reasons, the tests behind each
 * requirement, and the proofs with **Add a proof**, **Renew** and **Delete**. It is read again whenever the dialog's
 * demand changes, since a requirement or an answer changes the state.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTROL_LIMITS, type Control, type ControlProof } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { unlessGone } from '../specs-errors'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { demandsProblem } from '../demands/model'
import { describedBy, Labelled, SELECT, type DemandsClient } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'
import { useVersionTimes } from '../versions/parts'
import { dayFault, lastDay, todayUtc } from './model'
import { ControlBadge, GoodUntil, NotRelevant, ProofName, Reasons, TestsSummary, type ProjectPlace } from './parts'
import { ProofFields, type ControlParams } from './ProofFields'

/**
 * `changeKey` names what the state depends on in the dialog; `onChanged` brings the control as it is now, or null
 * when only the page's numbers may have changed.
 */
export function ControlSection({ client, params, at, mayEdit, changeKey, onChanged }: { client: DemandsClient; params: ControlParams; at: ProjectPlace; mayEdit: boolean; changeKey: string; onChanged(now: Control | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { dateTime } = useVersionTimes()
  const [control, setControl] = useState<Control | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [round, setRound] = useState(0)
  const [isAdding, setAdding] = useState(false)
  const [said, setSaid] = useState('')
  const { busy, problem, run } = useOneAction(demandsProblem)
  const { orgId, projectId, listId, demandId } = params
  const place = useMemo(() => ({ orgId, projectId, listId, demandId }), [orgId, projectId, listId, demandId])
  const heading = useRef<HTMLHeadingElement>(null)
  const latest = useRef(0)
  const read = useCallback(async () => {
    const mine = ++latest.current
    try {
      const page = await client.call('specs.controls.list', { params: { orgId, projectId, listId }, query: { demandId, limit: 1 } })
      if (mine !== latest.current) return
      setControl(page.items[0] ?? null)
      setFailed(page.items.length === 0 ? 'gone' : null)
    } catch (error) {
      if (mine === latest.current) setFailed(error)
    }
  }, [client, orgId, projectId, listId, demandId])
  useEffect(() => {
    void read()
    return () => {
      latest.current += 1
    }
  }, [read, changeKey, round])

  const take = (now: Control | null, words: string) => {
    latest.current += 1
    if (now) setControl(now)
    else void read()
    setSaid(t(words))
    onChanged(now)
    // the button that was pressed may be gone with its proof
    focusSoon(() => heading.current)
  }
  /** Only the proof that was added closes its form: a colleague's proof that is renewed beside it takes no typed word away. */
  const added = (now: Control | null) => {
    setAdding(false)
    take(now, 'specs.controls.proof.added')
  }
  const holds = () => void run(async () => take(await client.call('specs.controls.check', { params: place }), 'specs.controls.gaps.held'))

  // what only explains has no state
  if (failed === 'gone') return null
  if (failed !== null && control === null) return <SpecsProblemNotice problem={demandsProblem(failed)} onRetry={() => setRound((n) => n + 1)} />
  if (control === null) return <SkeletonRows rows={2} label={t('specs.demands.loading')} />
  return (
    <>
      <section className="flex min-w-0 flex-col gap-2 text-label-sm" aria-labelledby={`${id}-state`} data-control-section={control.state}>
        <h3 id={`${id}-state`} className="font-semibold">{t('specs.controls.section.state')}</h3>
        <p className="flex min-w-0 flex-wrap items-center gap-2">
          <ControlBadge state={control.state} />
          {control.since !== null && control.notRelevant === null && <span className="text-foreground/70">{t('specs.controls.matrix.since', { at: dateTime(control.since) })}</span>}
        </p>
        {control.notRelevant ? <NotRelevant said={control.notRelevant} /> : <Reasons reasons={control.reasons} />}
        <p>{t('specs.controls.file.columns.tests')}: <TestsSummary control={control} at={at} /></p>
        {mayEdit && control.reasons.includes('control_changed') && (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <p className="text-foreground/70">{t('specs.controls.gaps.step.controlChanged')}</p>
            <SecondaryButton className="h-8 px-3 text-label-sm" disabled={busy} onClick={holds} data-control-holds="">{t('specs.controls.gaps.holds')}</SecondaryButton>
          </div>
        )}
      </section>
      <section className="flex min-w-0 flex-col gap-2 text-label-sm" aria-labelledby={`${id}-proofs`} data-control-proofs={control.proofs.length}>
        <h3 ref={heading} tabIndex={-1} id={`${id}-proofs`} className="font-semibold outline-none">{t('specs.controls.file.columns.proofs')}</h3>
        <p role="status" className="sr-only">{said}</p>
        <p className="text-foreground/70">{t(control.proofs.length === 0 ? 'specs.controls.proof.none' : 'specs.controls.proof.intro')}</p>
        {control.proofs.length > 0 && (
          <ul className="flex min-w-0 flex-col gap-2">
            {control.proofs.map((p) => <ProofRow key={p.id} client={client} params={place} proof={p} at={at} mayEdit={mayEdit} onDone={take} />)}
          </ul>
        )}
        <SpecsProblemNotice problem={problem} />
        {isAdding ? (
          <ProofFields client={client} params={place} onAdded={added} onClose={() => setAdding(false)} />
        ) : (
          mayEdit && control.proofs.length < CONTROL_LIMITS.proofsPerControl && <SecondaryButton className="h-8 w-fit px-3 text-label-sm" onClick={() => setAdding(true)} data-proof-add="">{t('specs.controls.proof.add')}</SecondaryButton>
        )}
      </section>
    </>
  )
}

function ProofRow({ client, params, proof: p, at, mayEdit, onDone }: { client: DemandsClient; params: ControlParams; proof: ControlProof; at: ProjectPlace; mayEdit: boolean; onDone(control: Control | null, words: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [doing, setDoing] = useState<'renew' | 'delete' | null>(null)
  const [day, setDay] = useState('')
  const [tried, setTried] = useState(false)
  const { busy, problem, setProblem, run } = useOneAction(demandsProblem)
  const today = todayUtc()
  const wrong = tried ? dayFault(day, today) : null
  const fault = wrong && t(wrong.key, wrong.values)
  const begin = (what: 'renew' | 'delete' | null) => {
    setProblem(null)
    setTried(false)
    setDay('')
    setDoing(what)
  }
  const renew = () => {
    setTried(true)
    if (dayFault(day, todayUtc())) return document.getElementById(`${id}-day`)?.focus()
    void run(async () => {
      const now = await client.call('specs.controlProofs.update', { params: { ...params, proofId: p.id }, body: { revision: p.revision, goodUntil: day } })
      begin(null)
      onDone(now, 'specs.controls.proof.renewed')
    })
  }
  const button = 'h-7 px-2 text-label-sm'
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md border border-border px-2 py-1.5" data-proof={p.id} data-proof-kind={p.kind}>
      <span className="min-w-0"><ProofName proof={p} at={at} />, <GoodUntil proof={p} /></span>
      <span className="text-foreground/70">{t('specs.controls.proof.by', { name: p.createdByName ?? t('specs.demands.owner.former') })}</span>
      {mayEdit && doing === null && (
        <span className="flex flex-wrap gap-2">
          <SecondaryButton className={button} onClick={() => begin('renew')} aria-label={t('specs.controls.proof.renewOf', { name: p.title })} data-proof-renew="">{t('specs.controls.proof.renew')}</SecondaryButton>
          <SecondaryButton className={button} onClick={() => begin('delete')} aria-label={t('specs.controls.proof.deleteOf', { name: p.title })} data-proof-delete="">{t('specs.controls.proof.delete')}</SecondaryButton>
        </span>
      )}
      {doing === 'renew' && (
        <div
          role="group"
          aria-label={t('specs.controls.proof.renewOf', { name: p.title })}
          className="flex min-w-0 flex-wrap items-end gap-2"
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
            event.preventDefault()
            renew()
          }}
        >
          <Labelled id={`${id}-day`} label={t('specs.controls.file.columns.goodUntil')} fault={fault}>
            <input id={`${id}-day`} type="date" autoFocus className={SELECT} min={today} max={lastDay(today)} value={day} disabled={busy} onChange={(event) => setDay(event.target.value)} {...describedBy(`${id}-day`, { fault })} data-proof-day="" />
          </Labelled>
          <PrimaryButton type="button" disabled={busy} onClick={renew} data-proof-renew-save="">{t(busy ? 'specs.demands.saving' : 'specs.controls.proof.renew')}</PrimaryButton>
          <SecondaryButton disabled={busy} onClick={() => begin(null)}>{t('specs.project.cancel')}</SecondaryButton>
        </div>
      )}
      {doing === 'delete' && (
        <div role="group" aria-label={t('specs.controls.proof.deleteOf', { name: p.title })} className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 basis-48">{t(p.kind === 'file' ? 'specs.controls.proof.deleteFile' : 'specs.controls.proof.deleteSure')}</span>
          <DangerButton type="button" autoFocus disabled={busy} onClick={() => void run(async () => onDone(await unlessGone(client.call('specs.controlProofs.delete', { params: { ...params, proofId: p.id } })), 'specs.controls.proof.deleted'))} data-proof-delete-confirm="">{t('specs.controls.proof.delete')}</DangerButton>
          <SecondaryButton disabled={busy} onClick={() => begin(null)}>{t('specs.project.cancel')}</SecondaryButton>
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}
