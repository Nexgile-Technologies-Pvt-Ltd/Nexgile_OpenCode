/**
 * A guest's approval of the document they read (SGN-2.2): where it stands, who approved so far, and **Approve**,
 * **Take back my approval** and **Send back** as the server offers them (`GuestDocumentDetail.signing`). An approval
 * shows the guest's name, their mail domain and that they are a guest, and the dialog says so before they give it.
 * Someone without a name is asked for it there, first (`GuestName`).
 *
 * The revision approved is the one of the read that opening the dialog makes, also when the page reads itself again behind it
 * (each minute, and when the window gets the focus back); when the text moves on meanwhile, the refusal (409 `stale_revision`)
 * says so and the person looks again before they approve the newer one.
 * SGN-11: where the policy asks for a signature they choose what it means and sign in again, and `SignReturn` signs.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { APPROVAL_LIMITS, isSpecPhase, type GuestDocumentDetail, type PlatformClient } from '@nexgile/platform-client'
import { formatDateTime } from '../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { nameProps } from '../shell/display'
import { platform } from '../shell/platform'
import { useSession } from '../shell/session'
import { approverName, approveRevision } from '../specs/approvals/model'
import { nameWords } from '../specs/approvals/name-words'
import { EARLIER_WORDS } from '../specs/approvals/SendBackDialog'
import { commentStoreFor } from '../specs/comments/store'
import { ShellLink, SpecsProblemNotice } from '../specs/components/parts'
import { useOpenedWith } from '../specs/components/SavedMeanwhile'
import type { SpecsClient } from '../specs/hooks/useSpecsProject'
import { leaveToSignIn, signingBody } from '../specs/signatures/model'
import { MeaningField, meaningFor } from '../specs/signatures/SignatureFields'
import { SignReturn } from '../specs/signatures/SignReturn'
import { GuestName } from './GuestName'
import { blockedKey, guestApprovalProblem, nameOfDocument, waitsForMe, type GuestProblem, type GuestSigningView } from './model'
import { guestDocumentPath } from './paths'

const STATE_KEYS: Record<GuestSigningView['state'], string> = {
  turn: 'web.guest.signing.turn',
  changed: 'web.guest.signing.changed',
  waiting: 'web.guest.signing.waiting',
  given: 'web.guest.signing.given',
  approved: 'web.guest.signing.approved',
  later: 'web.guest.signing.later',
}

export interface GuestSigningProps {
  orgId: string
  orgSlug: string
  doc: GuestDocumentDetail
  onChanged(doc: GuestDocumentDetail): void
  /** Reads the document again (the dialog opens, or a call was refused). */
  /** Reads the document again. */
  onReload(): Promise<void>
  client?: SpecsClient
}

export function GuestSigning(props: GuestSigningProps) {
  const { doc, orgSlug } = props
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState<'approve' | 'withdraw' | 'sendBack' | null>(null)
  const signing = doc.signing
  if (!signing) {
    if (doc.role !== 'approver' || !isSpecPhase(doc.kind)) return null
    // the spec's approval settings do not name them (any more), while the page says above that they can approve it
    return (
      <section aria-labelledby="guest-signing" className="flex flex-col gap-3 rounded-lg border border-border p-4" data-guest-signing="not_asked">
        <h2 id="guest-signing" className="text-label-lg font-semibold">{t('web.guest.signing.title')}</h2>
        <p className="text-label-sm">{t('web.guest.signing.notAsked')}</p>
      </section>
    )
  }
  const file = nameOfDocument(doc)
  const blocked = blockedKey(signing.blockedBy)
  const mine = waitsForMe(signing.state)
  // sent back, it waits for the people who write it: "waits for your approval" beside that would say the opposite
  const withAuthors = signing.state === 'turn' && signing.sentBackAt !== undefined
  const close = () => setOpen(null)
  const done = (next: GuestDocumentDetail) => {
    setOpen(null)
    props.onChanged(next)
  }
  return (
    <section aria-labelledby="guest-signing" className={`flex flex-col gap-3 rounded-lg border p-4 ${mine && !withAuthors ? 'border-accent/50 bg-accent/5' : 'border-border'}`} data-guest-signing={signing.state}>
      <h2 id="guest-signing" className="text-label-lg font-semibold">{t('web.guest.signing.title')}</h2>
      {!withAuthors && (
        <p className="text-label-sm" data-guest-signing-state="">
          {signing.state === 'waiting' && signing.waitingFor.length > 0 ? t('web.guest.signing.waitingFor', { steps: signing.waitingFor.join(', ') }) : t(STATE_KEYS[signing.state])}
        </p>
      )}
      {signing.sentBackAt && <p className="text-label-sm" data-guest-sent-back="">{t('web.guest.signing.sentBack', { date: formatDateTime(signing.sentBackAt, { locale: i18n.language || 'en' }) })}</p>}
      {signing.contracts.length > 0 && (
        <div className="text-label-sm" data-guest-contracts={signing.contracts.length}>
          <p>{t('web.guest.signing.contracts', { count: signing.contracts.length })}</p>
          <ul className="mt-1 flex flex-col gap-1.5">
            {signing.contracts.map(contract => (
              <li key={contract.documentId}>
                <ShellLink href={guestDocumentPath(orgSlug, contract.documentId)} className="break-all font-mono underline underline-offset-2">{contract.name}</ShellLink>
              </li>
            ))}
          </ul>
        </div>
      )}
      {mine && blocked && <p className="text-label-sm text-destructive" data-guest-blocked="">{t(blocked, { count: signing.blockedBy.comments || signing.blockedBy.suggestions || signing.blockedBy.openPoints || signing.blockedBy.sources })}</p>}
      {signing.approvals.length > 0 && (
        <ul aria-label={t('web.guest.signing.list')} className="flex flex-col gap-1.5 text-label-sm" data-guest-approvals={signing.approvals.length}>
          {signing.approvals.map(approval => (
            <li key={approval.id} className="min-w-0 break-words" data-approval-by-guest={approval.guestDomain ?? undefined}>
              <span aria-hidden="true" className={approval.outdated ? 'text-foreground/50' : 'text-success'}>✓ </span>
              <span className="font-medium" {...nameProps(approverName({ displayName: approval.name, ...(approval.standingInFor ? { standingInFor: { displayName: approval.standingInFor.name } } : {}) }, nameWords(t)), 420)} />
              {approval.guestDomain && <span className="text-foreground/70"> ({t('specs.guests.mark', { domain: approval.guestDomain })})</span>}
              <span className="text-foreground/70">
                {approval.stepName ? `, ${approval.stepName}` : ''}, <time dateTime={approval.at}>{formatDateTime(approval.at, { locale: i18n.language || 'en' })}</time>
                {approval.outdated ? `, ${t('web.guest.signing.outdated')}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {signing.state !== 'approved' && signing.required > 1 && <p className="text-label-sm text-foreground/70">{t('web.guest.signing.count', { done: signing.count, required: signing.required })}</p>}
      {(mine || signing.maySendBack || signing.mayWithdraw) && (
        <div className="flex flex-wrap gap-2">
          {mine && (
            <PrimaryButton
              onClick={() => setOpen('approve')}
              data-guest-approve=""
            >
              {t(signing.state === 'changed' ? 'web.guest.signing.approveAgain' : 'web.guest.signing.approve')}
            </PrimaryButton>
          )}
          {signing.maySendBack && <SecondaryButton onClick={() => setOpen('sendBack')} data-guest-send-back="">{t('specs.approvals.actions.sendBack')}</SecondaryButton>}
          {signing.mayWithdraw && <SecondaryButton onClick={() => setOpen('withdraw')} data-guest-withdraw="">{t('web.guest.signing.withdraw')}</SecondaryButton>}
        </div>
      )}
      <SignReturn client={props.client ?? platform} orgId={props.orgId} onSigned={() => void props.onReload()} />
      {open === 'approve' && <ApproveAsGuest {...props} signing={signing} file={file} onClose={close} onDone={done} />}
      {open === 'withdraw' && <WithdrawAsGuest {...props} file={file} onClose={close} onDone={done} />}
      {open === 'sendBack' && <SendBackAsGuest {...props} file={file} onClose={close} onDone={done} />}
    </section>
  )
}

interface DialogProps extends GuestSigningProps {
  file: string
  onClose(): void
  onDone(doc: GuestDocumentDetail): void
}

/** One call at a time, for as long as the dialog is there; what failed stays in the dialog. */
function useOneCall(onReload: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<GuestProblem | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const run = async <T,>(call: () => Promise<T>, done: (answer: T) => void) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await call()
      if (open.current) done(answer)
    } catch (error) {
      if (open.current) {
        setProblem(guestApprovalProblem(error))
        // the page shows what is true now: another text, somebody else's approval, an access that is over
        void onReload()
      }
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, run }
}

function ApproveAsGuest({ orgId, doc, signing, file, client = platform, onClose, onDone, onReload }: DialogProps & { signing: GuestSigningView }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const id = useId()
  const { busy: calling, problem, run } = useOneCall(onReload)
  const [leaving, setLeaving] = useState(false)
  const busy = calling || leaving
  const [note, setNote] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const name = session?.user.displayName?.trim() ?? ''
  const domain = (session?.user.email ?? '').split('@').at(-1) ?? ''
  const tooLong = note.length > APPROVAL_LIMITS.noteChars
  const steps = signing.steps
  const stepId = steps.find(step => step.id === chosen)?.id ?? steps[0]?.id
  // what was there when the dialog opened: the page behind it reads on, and nobody approves what they did not see
  const [isRead, setIsRead] = useState(false)
  const read = useRef(onReload)
  useEffect(() => {
    let isHere = true
    void read.current().then(() => isHere && setIsRead(true))
    return () => {
      isHere = false
    }
  }, [])
  const opened = useOpenedWith({ revision: signing.revision, contracts: signing.contracts.map(({ documentId, revision: at }) => ({ documentId, revision: at })) }, isRead)
  const revision = approveRevision(opened.seen.revision, problem?.revision)
  // somebody else may have closed the phase, or the access may have changed, while the dialog was open
  const possible = waitsForMe(signing.state)
  const rule = signing.signature
  const [picked, setPicked] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const meaning = meaningFor(rule, picked)

  const body = () => {
    const trimmed = note.trim()
    return {
      revision: revision!,
      ...(trimmed ? { note: trimmed } : {}),
      ...(steps.length > 1 && stepId ? { stepId } : {}),
      ...(opened.seen.contracts.length > 0 ? { contracts: opened.seen.contracts } : {}),
    }
  }
  const sign = (means: string) =>
    run(
      () => opened.send(() => client.call('guest.documents.startSigning', { params: { orgId, documentId: doc.documentId }, body: { ...body(), ...signingBody(means, window.location) } })),
      (request) => {
        setLeaving(true)
        leaveToSignIn(request, () => setLeaving(false))
      },
    )
  const approve = () => run(() => opened.send(() => client.call('guest.documents.approve', { params: { orgId, documentId: doc.documentId }, body: body() })), onDone)

  // An approval shows a name: asked for alone, before anything else
  if (!name) return <GuestName client={client} onClose={onClose} />
  return (
    <SettingsDialog
      name="guest-approve"
      title={t('web.guest.approve.title', { file })}
      description={<p>{t('web.guest.approve.description', { name, domain })}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        if (busy || tooLong || !possible) return
        setTouched(true)
        if (!rule) void approve()
        else if (meaning !== null) void sign(meaning)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || tooLong || !possible} aria-disabled={busy || tooLong || !possible} data-guest-approve-confirm="">
            {rule ? t(busy ? 'specs.signatures.approve.leaving' : 'specs.signatures.approve.action') : busy ? t('specs.approvals.approve.approving') : problem?.revision !== undefined ? t('web.guest.approve.newer') : t('web.guest.signing.approve')}
          </PrimaryButton>
        </>
      }
    >
      {steps.length > 1 && (
        <fieldset className="flex flex-col gap-1.5" data-guest-steps={steps.length}>
          <legend className="mb-1 text-label-sm font-medium">{t('specs.approvals.approve.chooseStep')}</legend>
          {steps.map(step => (
            <label key={step.id} className="flex items-start gap-2 text-label-sm">
              <input type="radio" name={`${id}-step`} className="mt-0.5 shrink-0" checked={step.id === stepId} disabled={busy} onChange={() => setChosen(step.id)} />
              <span className="min-w-0 break-words">{step.name}</span>
            </label>
          ))}
        </fieldset>
      )}
      <TextArea id={`${id}-note`} label={t('specs.approvals.approve.note')} value={note} disabled={busy} onChange={setNote} rows={3} invalid={tooLong} hint={t('specs.approvals.approve.noteHint', { used: note.length, max: APPROVAL_LIMITS.noteChars })} />
      {rule && <MeaningField rule={rule} value={meaning} onChange={setPicked} touched={touched} busy={busy} />}
      {!possible && !problem && !busy && <Notice>{t(STATE_KEYS[signing.state])}</Notice>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function WithdrawAsGuest({ orgId, doc, file, client = platform, onClose, onDone, onReload }: DialogProps) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneCall(onReload)
  return (
    <SettingsDialog
      name="guest-withdraw"
      title={t('web.guest.withdraw.title', { file })}
      description={<p>{t('web.guest.withdraw.description')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void run(() => client.call('guest.documents.withdrawApproval', { params: { orgId, documentId: doc.documentId } }), onDone)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-guest-withdraw-confirm="">
            {busy ? t('specs.approvals.withdraw.busy') : t('web.guest.signing.withdraw')}
          </DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** What sending back does, in two sentences: who reads the reason, and what the policy does to the approvals given before. */
export const sendBackKeys = (signing: Pick<NonNullable<GuestDocumentDetail['signing']>, 'earlierApprovals'> | null) => ['web.guest.sendBack.description', EARLIER_WORDS[signing?.earlierApprovals ?? 'again_if_changed']]

/** The server writes the reason as a comment. A guest's page is told of no change, so its comments are read again here: the reason is there to see at once. */
export async function sendBackAsGuest(client: Pick<PlatformClient, 'call'>, orgId: string, documentId: string, reason: string): Promise<GuestDocumentDetail> {
  const next = await client.call('guest.documents.sendBack', { params: { orgId, documentId }, body: { reason } })
  void commentStoreFor(client, orgId, documentId).refresh()
  return next
}

function SendBackAsGuest({ orgId, doc, file, client = platform, onClose, onDone, onReload }: DialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useOneCall(onReload)
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const trimmed = reason.trim()
  const fault = !trimmed ? 'specs.approvals.sendBack.reasonRequired' : trimmed.length > APPROVAL_LIMITS.noteChars ? 'specs.approvals.sendBack.reasonTooLong' : null
  const shown = touched && fault ? t(fault, { max: APPROVAL_LIMITS.noteChars }) : null
  return (
    <SettingsDialog
      name="guest-send-back"
      title={t('specs.approvals.sendBack.title', { file })}
      description={<p>{sendBackKeys(doc.signing).map((key) => t(key)).join(' ')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (!fault) void run(() => sendBackAsGuest(client, orgId, doc.documentId, trimmed), onDone)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.approvals.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-guest-send-back-confirm="">
            {busy ? t('specs.approvals.sendBack.busy') : t('specs.approvals.actions.sendBack')}
          </PrimaryButton>
        </>
      }
    >
      <TextArea id={`${id}-reason`} label={t('specs.approvals.sendBack.reason')} value={reason} disabled={busy} onChange={setReason} rows={4} autoFocus invalid={shown !== null} hint={shown ?? t('specs.approvals.sendBack.reasonHint', { used: reason.length, max: APPROVAL_LIMITS.noteChars })} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function TextArea({ id, label, value, hint, invalid, disabled, rows, autoFocus, onChange }: { id: string; label: string; value: string; hint: string; invalid: boolean; disabled: boolean; rows: number; autoFocus?: boolean; onChange(value: string): void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        maxLength={APPROVAL_LIMITS.noteChars + 100}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={`${id}-hint`}
        onChange={event => onChange(event.target.value)}
        className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${invalid ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
      />
      <p id={`${id}-hint`} className={`text-label-sm ${invalid ? 'text-destructive' : 'text-foreground/70'}`}>{hint}</p>
    </div>
  )
}
