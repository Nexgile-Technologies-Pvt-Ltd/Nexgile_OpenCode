/**
 * **Invite a guest** (SGN-2.2): the address, what they may do, on which documents, until which day and a few words. One
 * sentence above the buttons says what the person will see and until when, and changes with the form. Opened from a
 * document's Share dialog (this document, or its whole specification) and from the project's Guests settings (a
 * specification, whole or some documents of it, a part of the project, which is features with everything under them (SGN-7), or a role
 * on the whole project, SGN-10).
 *
 * A new guest gets an email with a link; the same link is shown once, to send another way. Somebody who is a guest of
 * the organisation already sees the documents at once. The link is never stored.
 *
 * What the members commented until now stays with them, unless the box is cleared: they wrote it before anybody from outside
 * read along (docs/specs/comments.md#only-for-members).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GUEST_LIMITS, isSpecPhase, type FeatureTreeNode, type GuestGrantRole, type InviteGuestResult, type Spec, type SpecDocument } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { CopyLinkButton } from '../../cloud/agents/CopyLinkButton'
import { useErrorSummary } from '../../pages/error-summary'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { checkInviteEmail } from '../../settings/pages/members-model'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { lastDay, GUEST_ROLE_KEYS } from '../../guest/model'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { AreaPicker } from '../areas/AreaPicker'
import { AREAS_FLAG } from '../areas/model'
import { guestsChanged } from '../comments/people'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { END_FAULT_KEYS, endDays, endFault, guestsProblem, PROJECT_GUESTS_FLAG, rolesOf, willSee, type GuestsProblem, type InviteWhat } from './model'

const FIELD = 'h-9 w-full min-w-0 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
const ROLE_HELP_KEYS: Readonly<Record<GuestGrantRole, string>> = {
  approver: 'specs.guests.roleHelp.approver',
  commenter: 'specs.guests.roleHelp.commenter',
  viewer: 'specs.guests.roleHelp.viewer',
  editor: 'specs.guests.roleHelp.editor',
}

/** Where the invitation was started: at a document (`specId` null for one of the project itself), or for the project. */
export type InviteFrom = { documentId: string; title: string; specId: string | null; /** A feature is also given with everything under it (SGN-7), and only the text of a phase is approved. */ kind: SpecDocument['kind'] } | 'project'

export interface InviteGuestDialogProps {
  orgId: string
  projectId: string
  from: InviteFrom
  /** The mail domains the organisation allows; empty: every one. */
  allowedDomains: readonly string[]
  client?: SpecsClient
  onClose(): void
  /** Somebody was invited or added: the lists read themselves again. */
  onInvited(): void
}

export function InviteGuestDialog({ orgId, projectId, from, allowedDomains, client = platform, onClose, onInvited }: InviteGuestDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [now] = useState(serverNow)
  const days = useMemo(() => endDays(now), [now])
  const [email, setEmail] = useState('')
  const [wantedRole, setRole] = useState<GuestGrantRole>('approver')
  const [scope, setScope] = useState<Scope | null>(from === 'project' ? null : oneDocument(from))
  // SGN-7: a feature with everything under it, to read or to comment
  const areasOn = useFlag(AREAS_FLAG, orgId)
  const mayBeArea = areasOn && from !== 'project' && from.kind === 'feature'
  const [area, setArea] = useState(false)
  // SGN-10: a role on the project itself
  const projectGuestsOn = useFlag(PROJECT_GUESTS_FLAG, orgId)
  const gifts: readonly Gives[] = from === 'project' ? ['spec', ...(areasOn ? ['part' as const] : []), ...(projectGuestsOn ? ['project' as const] : [])] : ['spec']
  const [chosen, setChosen] = useState<Gives>('spec')
  // a switch that goes off while the dialog is open takes its choice along
  const gives = gifts.includes(chosen) ? chosen : 'spec'
  const wholeProject = gives === 'project'
  const withArea = (mayBeArea && area) || gives === 'part'
  const roles = rolesOf({ wholeProject, withArea: gives === 'part' })
  // nobody approves a page of the product or an API contract by itself: an Approver of it would look for a button that is not there
  const nothingToApprove = scope !== null && 'ids' in scope && !scope.isApproved && roles.includes('approver')
  const role = nothingToApprove && wantedRole === 'approver' ? 'commenter' : wantedRole
  const choose = (next: Gives) => {
    setChosen(next)
    setScope(next === 'project' ? { project: true, what: { kind: 'project' } } : null)
    if (!rolesOf({ wholeProject: next === 'project', withArea: next === 'part' }).includes(role)) setRole(next === 'spec' ? 'approver' : next === 'part' ? 'viewer' : 'commenter')
  }
  const [endsOn, setEndsOn] = useState(days.usual)
  const [keepComments, setKeepComments] = useState(true)
  const [message, setMessage] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<GuestsProblem | null>(null)
  const [result, setResult] = useState<InviteGuestResult | null>(null)
  const running = useRef(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (result) doneRef.current?.focus()
  }, [result])

  const emailFault = checkInviteEmail(email)
  const dayFault = endFault(endsOn, now)
  const messageTooLong = message.trim().length > GUEST_LIMITS.messageChars
  const emailError = problem?.at === 'email' ? t(problem.key, { ...problem.values, domains: allowedDomains.join(', ') }) : touched && emailFault ? t(emailFault === 'required' ? 'web.settings.members.emailRequired' : 'web.settings.members.emailInvalid') : null
  const dayError = problem?.at === 'endsOn' ? t(problem.key) : dayFault ? t(END_FAULT_KEYS[dayFault]) : null
  const scopeError = touched && !scope ? t('specs.guests.invite.scopeRequired') : null
  const messageError = messageTooLong ? t('specs.guests.invite.messageTooLong', { max: GUEST_LIMITS.messageChars }) : null
  const errors = useErrorSummary([
    { id: `${id}-email`, label: t('web.settings.members.email'), message: emailError },
    { id: `${id}-scope`, label: t('specs.guests.invite.scope'), message: scopeError },
    { id: `${id}-ends`, label: t('specs.guests.invite.endsOn'), message: dayError },
    { id: `${id}-message`, label: t('specs.guests.invite.message'), message: messageError },
  ])

  async function submit() {
    if (running.current) return
    setTouched(true)
    setProblem(null)
    if (emailFault || dayFault || messageTooLong || !scope) {
      errors.show()
      if (emailFault) emailRef.current?.focus()
      return
    }
    running.current = true
    setBusy(true)
    try {
      const words = message.trim()
      const answer = await client.call('specs.guests.invite', {
        params: { orgId, projectId },
        body: { email: email.trim(), role, endsOn, ...('project' in scope ? { wholeProject: true as const } : 'specId' in scope ? { specId: scope.specId } : { documentIds: scope.ids }), ...(withArea ? { withArea: true as const } : {}), ...(keepComments ? { keepComments: true as const } : {}), ...(words ? { message: words } : {}) },
      })
      setResult(answer)
      guestsChanged()
      onInvited()
    } catch (error) {
      const found = guestsProblem(error)
      setProblem(found)
      if (found.at) errors.show()
      if (found.at === 'email') focusSoon(() => emailRef.current)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  if (result) {
    return (
      <SettingsDialog
        name="invite-guest"
        title={t(result.result === 'invited' ? (result.emailed === false ? 'specs.guests.invite.madeTitle' : 'specs.guests.invite.sentTitle') : 'specs.guests.invite.addedTitle')}
        description={<p>{t(result.result === 'invited' ? (result.emailed === false ? 'specs.guests.invite.made' : 'specs.guests.invite.sent') : 'specs.guests.invite.added', { email: email.trim() })}</p>}
        wide
        onClose={onClose}
        onSubmit={onClose}
        actions={
          <>
            <SecondaryButton
              onClick={() => {
                setResult(null)
                setEmail('')
                // It was written to the person before
                setMessage('')
                setTouched(false)
              }}
            >
              {t('specs.guests.invite.another')}
            </SecondaryButton>
            <PrimaryButton type="submit" ref={doneRef} data-invite-guest-done="">{t('web.settings.members.done')}</PrimaryButton>
          </>
        }
      >
        {result.result === 'invited' ? (
          <InvitationLinkField acceptUrl={result.acceptUrl} />
        ) : (
          message.trim() !== '' && (
            <div className="flex flex-col gap-1 text-label-sm" data-guest-message-unsent="">
              <p>{t('specs.guests.invite.addedMessage')}</p>
              <blockquote className="whitespace-pre-wrap break-words border-s-2 border-border ps-3">{message.trim()}</blockquote>
            </div>
          )
        )}
        {result.keptThreads !== undefined && result.keptThreads > 0 && <p className="text-label-sm" data-guest-kept-comments={result.keptThreads}>{t('specs.guests.invite.kept', { count: result.keptThreads })}</p>}
      </SettingsDialog>
    )
  }

  return (
    <SettingsDialog
      name="invite-guest"
      title={t('specs.guests.invite.title')}
      description={<p>{t('specs.guests.invite.description')}</p>}
      wide
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-invite-guest-send="">{busy ? t('web.settings.members.inviting') : t('web.settings.members.sendInvite')}</PrimaryButton>
        </>
      }
    >
      {errors.summary}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-email`} className="text-label-sm font-medium">{t('web.settings.members.email')}</label>
        <input
          ref={emailRef}
          id={`${id}-email`}
          type="email"
          name="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
          maxLength={320}
          value={email}
          disabled={busy}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? `${id}-email-error` : allowedDomains.length > 0 ? `${id}-email-hint` : undefined}
          onChange={event => {
            setEmail(event.target.value)
            if (problem?.at === 'email') setProblem(null)
          }}
          className={`${FIELD} ${emailError ? 'border-destructive' : 'border-border'}`}
          data-guest-email=""
        />
        {emailError ? <p id={`${id}-email-error`} className="text-label-sm text-destructive">{emailError}</p> : allowedDomains.length > 0 && <p id={`${id}-email-hint`} className="break-words text-label-sm text-foreground/70">{t('specs.guests.invite.allowedDomains', { domains: allowedDomains.join(', ') })}</p>}
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.guests.invite.role')}</legend>
        {roles.map(item => (
          <label key={item} className="flex items-start gap-2 text-label-sm">
            <input type="radio" name={`${id}-role`} value={item} checked={item === role} disabled={busy || (item === 'approver' && (withArea || nothingToApprove))} aria-describedby={item === 'approver' && nothingToApprove ? `${id}-nothing-to-approve` : undefined} onChange={() => setRole(item)} className="mt-0.5 shrink-0" data-guest-role-option={item} />
            <span className="min-w-0"><span className="font-medium">{t(GUEST_ROLE_KEYS[item])}</span> <span className="text-foreground/70">{t(ROLE_HELP_KEYS[item])}</span></span>
          </label>
        ))}
        {nothingToApprove && <p id={`${id}-nothing-to-approve`} className="text-label-sm text-foreground/70" data-guest-nothing-to-approve="">{t('specs.guests.invite.nothingToApprove')}</p>}
      </fieldset>
      <div id={`${id}-scope`} tabIndex={-1} className="flex flex-col gap-1.5 outline-none">
        {gifts.length > 1 && (
          <fieldset className="flex flex-col gap-1.5" data-guest-gives={gives}>
            <legend className="mb-1 text-label-sm font-medium">{t('specs.guests.invite.gives')}</legend>
            {gifts.map(item => (
              <label key={item} className="flex items-start gap-2 text-label-sm">
                <input type="radio" name={`${id}-gives`} checked={gives === item} disabled={busy} onChange={() => choose(item)} className="mt-0.5 shrink-0" data-guest-gives-option={item} />
                <span className="min-w-0"><span className="font-medium">{t(GIVES_KEYS[item])}</span>{GIVES_HINT_KEYS[item] && <span className="text-foreground/70"> {t(GIVES_HINT_KEYS[item])}</span>}</span>
              </label>
            ))}
          </fieldset>
        )}
        {wholeProject ? null : gives === 'part' ? (
          <PartScope orgId={orgId} projectId={projectId} client={client} disabled={busy} onChange={setScope} />
        ) : from === 'project' ? (
          <ProjectScope orgId={orgId} projectId={projectId} client={client} disabled={busy} onChange={setScope} />
        ) : from.specId !== null ? (
          <DocumentScope orgId={orgId} from={from} specId={from.specId} client={client} disabled={busy} onChange={setScope} />
        ) : mayBeArea ? (
          <div className="flex flex-col gap-1">
            <label className="flex items-start gap-2 text-label-sm">
              <input
                type="checkbox"
                checked={area}
                disabled={busy}
                aria-describedby={`${id}-area-hint`}
                onChange={(event) => {
                  setArea(event.target.checked)
                  if (event.target.checked && role === 'approver') setRole('commenter')
                  setScope(event.target.checked ? { ids: [from.documentId], isApproved: false, what: { kind: 'feature', title: from.title } } : oneDocument(from))
                }}
                className="mt-0.5 shrink-0"
                data-guest-with-area=""
              />
              <span className="min-w-0 font-medium">{t('specs.guests.invite.withArea')}</span>
            </label>
            <p id={`${id}-area-hint`} className="ms-6 text-label-sm text-foreground/70">{t('specs.guests.invite.withAreaHint')}</p>
          </div>
        ) : null}
        {scopeError && <p className="text-label-sm text-destructive">{scopeError}</p>}
      </div>
      <div className="flex flex-col gap-1">
        <label className="flex items-start gap-2 text-label-sm">
          <input type="checkbox" checked={keepComments} disabled={busy} aria-describedby={`${id}-comments-hint`} onChange={event => setKeepComments(event.target.checked)} className="mt-0.5 shrink-0" data-guest-keep-comments="" />
          <span className="min-w-0 font-medium">{t('specs.guests.invite.keepComments')}</span>
        </label>
        <p id={`${id}-comments-hint`} className="ms-6 text-label-sm text-foreground/70">{t('specs.guests.invite.keepCommentsHint')}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-ends`} className="text-label-sm font-medium">{t('specs.guests.invite.endsOn')}</label>
        <input
          id={`${id}-ends`}
          type="date"
          min={days.min}
          max={days.max}
          value={endsOn}
          disabled={busy}
          aria-invalid={dayError ? true : undefined}
          aria-describedby={dayError ? `${id}-ends-error` : undefined}
          onChange={event => {
            setEndsOn(event.target.value)
            if (problem?.at === 'endsOn') setProblem(null)
          }}
          className={`${FIELD} sm:max-w-52 ${dayError ? 'border-destructive' : 'border-border'}`}
          data-guest-ends=""
        />
        {dayError && <p id={`${id}-ends-error`} className="text-label-sm text-destructive">{dayError}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-message`} className="text-label-sm font-medium">{t('specs.guests.invite.message')}</label>
        <textarea
          id={`${id}-message`}
          rows={3}
          value={message}
          disabled={busy}
          maxLength={GUEST_LIMITS.messageChars + 100}
          aria-invalid={messageError ? true : undefined}
          aria-describedby={`${id}-message-hint`}
          onChange={event => setMessage(event.target.value)}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${messageError ? 'border-destructive' : 'border-border'}`}
          data-guest-message=""
        />
        <p id={`${id}-message-hint`} className={`text-label-sm ${messageError ? 'text-destructive' : 'text-foreground/70'}`}>{messageError ?? t('specs.guests.invite.messageHint', { used: message.length, max: GUEST_LIMITS.messageChars })}</p>
      </div>
      {scope && !dayFault && (
        <p className="break-words rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" aria-live="polite" data-guest-will-see="">
          {willSee(t, role, scope.what, lastDay(endsOn, locale))}
        </p>
      )}
      {problem && !problem.at && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}

/** The invitation's link, read only and selectable, with Copy. */
export function InvitationLinkField({ acceptUrl }: { acceptUrl: string }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-link`} className="text-label-sm font-medium">{t('web.settings.members.inviteLink')}</label>
      <input id={`${id}-link`} readOnly value={acceptUrl} onFocus={event => event.currentTarget.select()} className={`${FIELD} border-border font-mono`} data-guest-link="" />
      <CopyLinkButton url={() => acceptUrl} failedKey="web.settings.members.copyFailed" />
    </div>
  )
}

/** What the project's Guests settings give: documents of a spec, a part of the project, or a role on all of it. */
type Gives = 'spec' | 'part' | 'project'
const GIVES_KEYS: Readonly<Record<Gives, string>> = { spec: 'specs.guests.invite.givesSpec', part: 'specs.guests.invite.givesPart', project: 'specs.guests.invite.givesProject' }
const GIVES_HINT_KEYS: Readonly<Partial<Record<Gives, string>>> = { part: 'specs.guests.invite.givesPartHint', project: 'specs.guests.invite.givesProjectHint' }

/** `isApproved`: one of these documents is the text of a phase, so there is something that an Approver approves. */
type Scope = { specId: string; what: InviteWhat } | { ids: string[]; isApproved: boolean; what: InviteWhat } | { project: true; what: InviteWhat }

const oneDocument = (from: Exclude<InviteFrom, 'project'>): Scope => ({ ids: [from.documentId], isApproved: from.specId !== null && isSpecPhase(from.kind), what: { kind: 'document', title: from.title } })

/** This document alone, or the specification it belongs to. */
function DocumentScope({ orgId, from, specId, client, disabled, onChange }: { orgId: string; from: Exclude<InviteFrom, 'project'>; specId: string; client: SpecsClient; disabled: boolean; onChange(scope: Scope): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [whole, setWhole] = useState(false)
  const [specTitle, setSpecTitle] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    client.call('specs.specs.get', { params: { orgId, specId } }).then(
      spec => live && setSpecTitle(spec.title),
      // without its title the choice is not offered: the sentence could not say what the person will see
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, orgId, specId])
  if (specTitle === null) return null
  const choose = (all: boolean) => {
    setWhole(all)
    onChange(all ? { specId, what: { kind: 'spec', title: specTitle } } : oneDocument(from))
  }
  return (
    <fieldset className="flex flex-col gap-1.5" data-guest-scope={whole ? 'spec' : 'document'}>
      <legend className="mb-1 text-label-sm font-medium">{t('specs.guests.invite.scope')}</legend>
      {[false, true].map(all => (
        <label key={String(all)} className="flex items-start gap-2 text-label-sm">
          <input type="radio" name={`${id}-scope`} checked={whole === all} disabled={disabled} onChange={() => choose(all)} className="mt-0.5 shrink-0" data-guest-scope-option={all ? 'spec' : 'document'} />
          <span className="min-w-0 break-words">{all ? t('specs.guests.invite.scopeSpec') : t('specs.guests.invite.scopeDocument')}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** Features of the project, each with everything under it. */
function PartScope({ orgId, projectId, client, disabled, onChange }: { orgId: string; projectId: string; client: SpecsClient; disabled: boolean; onChange(scope: Scope | null): void }) {
  const { t } = useTranslation()
  const [tree, setTree] = useState<{ status: 'loading' } | { status: 'ready'; nodes: FeatureTreeNode[] } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [selected, setSelected] = useState<string[]>([])
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    client.call('specs.features.tree', { params: { orgId, projectId } }).then(
      ({ items }) => live && setTree({ status: 'ready', nodes: items }),
      (error: unknown) => live && setTree({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, round])
  if (tree.status === 'loading') return <SkeletonRows rows={2} label={t('specs.guests.invite.featuresLoading')} />
  if (tree.status === 'error') return <SpecsProblemNotice problem={specsProblem(tree.error)} onRetry={() => { setTree({ status: 'loading' }); setRound(n => n + 1) }} />
  if (tree.nodes.length === 0) return <p className="text-label-sm text-foreground/70" data-guest-no-features="">{t('specs.guests.invite.noFeatures')}</p>
  return (
    <AreaPicker
      nodes={tree.nodes}
      selected={selected}
      busy={disabled}
      error={null}
      onChange={ids => {
        setSelected(ids)
        const only = ids.length === 1 ? tree.nodes.find(node => node.id === ids[0]) : undefined
        onChange(ids.length === 0 ? null : { ids, isApproved: false, what: only ? { kind: 'feature', title: only.title } : { kind: 'features', count: ids.length } })
      }}
    />
  )
}

/** A specification of the project, whole or some of its documents. */
function ProjectScope({ orgId, projectId, client, disabled, onChange }: { orgId: string; projectId: string; client: SpecsClient; disabled: boolean; onChange(scope: Scope | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [specs, setSpecs] = useState<{ status: 'loading' } | { status: 'ready'; items: Spec[]; more: string | null } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [specId, setSpecId] = useState('')
  const [whole, setWhole] = useState(true)
  const [chosen, setChosen] = useState<readonly string[]>([])
  const load = useRef<(cursor?: string) => Promise<void>>(async () => {})
  load.current = async cursor => {
    try {
      const page = await client.call('specs.specs.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
      setSpecs(before => ({ status: 'ready', items: [...(cursor && before.status === 'ready' ? before.items : []), ...page.items], more: page.nextCursor }))
    } catch (error) {
      setSpecs(before => (before.status === 'ready' ? before : { status: 'error', error }))
    }
  }
  useEffect(() => void load.current(), [orgId, projectId])

  const spec = specs.status === 'ready' ? specs.items.find(item => item.id === specId) : undefined
  const change = (next: Spec | undefined, all: boolean, ids: readonly string[]) => {
    if (!next) return onChange(null)
    if (all) return onChange({ specId: next.id, what: { kind: 'spec', title: next.title } })
    const documents = next.documents.filter(d => ids.includes(d.id))
    if (documents.length === 0) return onChange(null)
    onChange({ ids: documents.map(d => d.id), isApproved: documents.some(d => isSpecPhase(d.kind)), what: documents.length === 1 ? { kind: 'document', title: `${next.title}: ${documents[0]!.title}` } : { kind: 'documents', count: documents.length, specTitle: next.title } })
  }
  if (specs.status === 'loading') return <SkeletonRows rows={2} label={t('specs.guests.invite.specsLoading')} />
  if (specs.status === 'error') return <SpecsProblemNotice problem={specsProblem(specs.error)} onRetry={() => { setSpecs({ status: 'loading' }); void load.current() }} />
  if (specs.items.length === 0) return <p className="text-label-sm text-foreground/70" data-guest-no-specs="">{t('specs.guests.invite.noSpecs')}</p>
  return (
    <>
      <label htmlFor={`${id}-spec`} className="text-label-sm font-medium">{t('specs.guests.invite.spec')}</label>
      <select
        id={`${id}-spec`}
        value={specId}
        disabled={disabled}
        onChange={event => {
          const next = specs.items.find(item => item.id === event.target.value)
          setSpecId(event.target.value)
          setWhole(true)
          setChosen([])
          change(next, true, [])
        }}
        className={`${FIELD} border-border`}
        data-guest-spec=""
      >
        <option value="">{t('specs.guests.invite.chooseSpec')}</option>
        {specs.items.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
      {specs.more && <SecondaryButton className="self-start" disabled={disabled} onClick={() => void load.current(specs.more ?? undefined)}>{t('specs.guests.invite.moreSpecs')}</SecondaryButton>}
      {spec && (
        <fieldset className="mt-1 flex flex-col gap-1.5" data-guest-scope={whole ? 'spec' : 'documents'}>
          <legend className="mb-1 text-label-sm font-medium">{t('specs.guests.invite.scope')}</legend>
          {[true, false].map(all => (
            <label key={String(all)} className="flex items-start gap-2 text-label-sm">
              <input
                type="radio"
                name={`${id}-scope`}
                checked={whole === all}
                disabled={disabled}
                onChange={() => {
                  setWhole(all)
                  change(spec, all, chosen)
                }}
                className="mt-0.5 shrink-0"
                data-guest-scope-option={all ? 'spec' : 'documents'}
              />
              <span className="min-w-0 break-words">{all ? t('specs.guests.invite.scopeSpec') : t('specs.guests.invite.scopeDocuments')}</span>
            </label>
          ))}
          {!whole && (
            <ul className="ms-6 flex flex-col gap-1">
              {spec.documents.map(document => (
                <li key={document.id}>
                  <label className="flex items-start gap-2 text-label-sm">
                    <input
                      type="checkbox"
                      checked={chosen.includes(document.id)}
                      disabled={disabled}
                      onChange={event => {
                        const next = event.target.checked ? [...chosen, document.id] : chosen.filter(item => item !== document.id)
                        setChosen(next)
                        change(spec, false, next)
                      }}
                      className="mt-0.5 shrink-0"
                      data-guest-document={document.id}
                    />
                    <span className="min-w-0 break-words">{document.title}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      )}
    </>
  )
}
