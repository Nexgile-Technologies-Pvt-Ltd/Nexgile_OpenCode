/**
 * What a person decides about an entry (ONT-6): approve, change, reject with a reason, give it to somebody else, or say that it is not right
 * any more. Only for who has the right to; everybody else sees the entry without these.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_MAP_LIMITS, type StudioMapDecide, type StudioMapEntry } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { StudioClient } from '../home-store'
import { ChangeForm } from './ChangeForm'
import { waits } from './map-store'
import { FIELD, LABEL } from './parts'

type Open = 'reject' | 'change' | 'give' | 'stop' | 'note'

export interface DecisionsProps {
  entry: StudioMapEntry
  sending: StudioMapDecide['decision'] | null
  client: StudioClient
  orgId: string
  /** Roles that other entries of this map belong to. */
  roles: readonly string[]
  onDecide(body: StudioMapDecide): void
  /** Saves a change, and approves it when the person wants that. */
  onChange(content: Record<string, unknown>, approve: boolean): void
  onLater(): void
}

function Reason({ id, label, hint, value, onChange, isMissing, disabled }: { id: string; label: string; hint?: ReactNode; value: string; onChange(value: string): void; isMissing?: boolean; disabled: boolean }) {
  const { t } = useTranslation()
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => field.current?.focus(), [])
  useEffect(() => { if (isMissing) field.current?.focus() }, [isMissing])
  const described = [hint ? `${id}-hint` : '', isMissing ? `${id}-missing` : ''].filter(Boolean).join(' ') || undefined
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      {hint && <div id={`${id}-hint`} className="text-label-sm wrap-anywhere">{hint}</div>}
      <textarea ref={field} id={id} dir="auto" rows={3} maxLength={STUDIO_MAP_LIMITS.note} value={value} disabled={disabled} aria-invalid={isMissing || undefined} aria-describedby={described} onChange={(event) => onChange(event.target.value)} className={`${FIELD} py-1.5`} />
      {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t('studio.map.decide.reasonMissing')}</p>}
    </div>
  )
}

interface Approver { email: string; name: string | null }
/** The people who could be the owner: the owners and admins of the organisation. Null while they are read; the error when they cannot be. */
function useApprovers(client: StudioClient, orgId: string): Approver[] | null | 'failed' {
  const [people, setPeople] = useState<Approver[] | null | 'failed'>(null)
  useEffect(() => {
    let isHere = true
    const read = async (role: 'owner' | 'admin') => (await client.call('orgs.members.list', { params: { orgId }, query: { role, limit: 100 } })).items
    Promise.all([read('owner'), read('admin')]).then(
      (lists) => { if (isHere) setPeople(lists.flat().flatMap(({ email, displayName }) => (email ? [{ email, name: displayName }] : []))) },
      () => { if (isHere) setPeople('failed') },
    )
    return () => { isHere = false }
  }, [client, orgId])
  return people
}

function Give({ entry, client, orgId, roles, busy, onGive, onCancel }: { entry: StudioMapEntry; client: StudioClient; orgId: string; roles: readonly string[]; busy: boolean; onGive(owner: string, note: string): void; onCancel(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const people = useApprovers(client, orgId)
  const [to, setTo] = useState<'role' | 'person'>('role')
  const [role, setRole] = useState('')
  const [person, setPerson] = useState('')
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [])
  const others = roles.filter((name) => name !== entry.owner)
  const give = () => {
    const name = role.trim().replace(/^role:/, '')
    if (to === 'role' && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return setProblem(t('studio.map.give.roleWrong'))
    if (to === 'person' && person === '') return setProblem(t('studio.map.give.personMissing'))
    onGive(to === 'role' ? `role:${name}` : `person:${person}`, note.trim())
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); give() }} aria-label={t('studio.map.give.title')} className="flex min-w-0 flex-col gap-3" data-give-entry="">
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className={LABEL}>{t('studio.map.give.to')}</legend>
        {(['role', 'person'] as const).map((one) => (
          <label key={one} className="flex items-center gap-2 text-label">
            <input ref={one === 'role' ? first : undefined} type="radio" name={`${id}-to`} checked={to === one} disabled={busy} onChange={() => { setTo(one); setProblem(null) }} className="size-4 accent-[var(--accent-solid)]" />
            {t(one === 'role' ? 'studio.map.give.role' : 'studio.map.give.person')}
          </label>
        ))}
      </fieldset>
      {to === 'role' ? (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-role`} className={LABEL}>{t('studio.map.give.roleName')}</label>
          <input id={`${id}-role`} dir="ltr" autoComplete="off" list={`${id}-roles`} value={role} disabled={busy} aria-invalid={problem !== null || undefined} aria-describedby={`${id}-role-hint${problem ? ` ${id}-problem` : ''}`} onChange={(event) => { setRole(event.target.value); setProblem(null) }} className={`${FIELD} h-9 w-full max-w-96`} />
          <datalist id={`${id}-roles`}>{others.map((name) => <option key={name} value={name.replace(/^role:/, '')} />)}</datalist>
          <p id={`${id}-role-hint`} className="text-label-sm text-secondary">{t('studio.map.give.roleHint')}</p>
        </div>
      ) : people === 'failed' ? (
        <Notice>{t('studio.map.give.peopleFailed')}</Notice>
      ) : (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-person`} className={LABEL}>{t('studio.map.give.personName')}</label>
          <select id={`${id}-person`} value={person} disabled={busy || people === null} aria-invalid={problem !== null || undefined} aria-describedby={problem ? `${id}-problem` : undefined} onChange={(event) => { setPerson(event.target.value); setProblem(null) }} className={`${FIELD} h-9 w-full max-w-96`}>
            <option value="">{people === null ? t('studio.map.loading') : t('studio.map.give.choose')}</option>
            {people?.filter(({ email }) => `person:${email}` !== entry.owner).map(({ email, name }) => <option key={email} value={email}>{name ? t('studio.map.give.personOption', { name, email }) : email}</option>)}
          </select>
        </div>
      )}
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p>}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('studio.map.decide.note')}</label>
        <textarea id={`${id}-note`} dir="auto" rows={2} maxLength={STUDIO_MAP_LIMITS.note} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} className={`${FIELD} py-1.5`} />
      </div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-decide="give">{t('studio.map.give.do')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

export function Decisions({ entry, sending, client, orgId, roles, onDecide, onChange, onLater }: DecisionsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<Open | null>(null)
  const [note, setNote] = useState('')
  const [isMissing, setIsMissing] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const { revision, state, rejectMeans } = entry
  const busy = sending !== null
  const inUse = entry.approved !== null
  const canApprove = entry.blocks.length === 0 && entry.digest !== null
  const show = (what: Open) => { setOpen(what); setNote(''); setIsMissing(false) }
  // the button that opened a form gets the focus back when the form is closed
  const opened = useRef<Open | null>(null)
  useEffect(() => {
    if (open === null && opened.current !== null) bar.current?.querySelector<HTMLElement>(`[data-open="${opened.current}"]`)?.focus()
    opened.current = open
  }, [open])
  const cancel = () => setOpen(null)
  const withReason = (send: (reason: string) => void) => {
    const reason = note.trim()
    if (reason === '') return setIsMissing(true)
    send(reason)
  }
  const approve = () => onDecide({ decision: 'approve', seen: entry.digest!, revision, note: note.trim() })

  if (state === 'removed') {
    return <div ref={bar}><SecondaryButton onClick={() => onDecide({ decision: 'bring_back', revision })} disabled={busy} data-decide="bring_back">{t('studio.map.decide.bringBack')}</SecondaryButton></div>
  }
  const buttons = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {waits(entry) && canApprove && (
        <PrimaryButton onClick={approve} disabled={busy} data-decide="approve">
          {entry.approvals.needed > 1 ? t('studio.map.decide.approveOf', { at: entry.approvals.given.length + 1, of: entry.approvals.needed }) : t('studio.map.decide.approve')}
        </PrimaryButton>
      )}
      <SecondaryButton onClick={() => show('change')} disabled={busy} data-open="change">{t('studio.map.decide.change')}</SecondaryButton>
      <SecondaryButton onClick={() => show('reject')} disabled={busy} data-open="reject">{t(rejectMeans === 'back' ? 'studio.map.decide.rejectChange' : waits(entry) ? 'studio.map.decide.reject' : 'studio.map.decide.takeOut')}</SecondaryButton>
      <SecondaryButton onClick={() => show('give')} disabled={busy} data-open="give">{t('studio.map.decide.give')}</SecondaryButton>
      {inUse && state !== 'outdated' && <SecondaryButton onClick={() => show('stop')} disabled={busy} data-open="stop">{t('studio.map.decide.stop')}</SecondaryButton>}
      {waits(entry) && canApprove && <SecondaryButton onClick={() => show('note')} disabled={busy} data-open="note">{t('studio.map.decide.withNote')}</SecondaryButton>}
      {waits(entry) && <SecondaryButton onClick={onLater} disabled={busy} data-later="">{t('studio.map.decide.later')}</SecondaryButton>}
    </div>
  )
  return (
    <div ref={bar} role="group" aria-label={t('studio.map.decide.title')} className={`flex min-w-0 flex-col gap-3 border-t border-border bg-background px-4 py-3 ${open === null ? '[@media(min-height:32rem)]:sticky [@media(min-height:32rem)]:bottom-0' : ''}`} data-map-decisions={open ?? 'buttons'}>
      {open === null && buttons}
      {open === 'change' && <ChangeForm entry={entry} busy={busy} onSave={onChange} onCancel={cancel} />}
      {open === 'give' && <Give entry={entry} client={client} orgId={orgId} roles={roles} busy={busy} onGive={(owner, words) => onDecide({ decision: 'give', revision, owner, note: words })} onCancel={cancel} />}
      {open === 'note' && (
        <form onSubmit={(event) => { event.preventDefault(); approve() }} className="flex min-w-0 flex-col gap-3">
          <Reason id={`${id}-note`} label={t('studio.map.decide.note')} value={note} onChange={setNote} disabled={busy} />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} data-decide="approve">{t('studio.map.decide.approve')}</PrimaryButton>
            <SecondaryButton onClick={cancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
      {(open === 'reject' || open === 'stop') && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            withReason((reason) => onDecide(open === 'stop' ? { decision: 'stop', revision, note: reason } : { decision: 'reject', revision, note: reason, means: rejectMeans }))
          }}
          className="flex min-w-0 flex-col gap-3"
        >
          <Reason
            id={`${id}-reason`} label={t('studio.map.decide.reason')} value={note} isMissing={isMissing} disabled={busy}
            hint={<>
              <p>{t(open === 'stop' ? 'studio.map.decide.stopMeans' : rejectMeans === 'back' ? 'studio.map.decide.backMeans' : 'studio.map.decide.outMeans')}</p>
              {inUse && <p className="mt-1 font-medium" data-in-use="">{t(open === 'reject' && rejectMeans === 'back' ? 'studio.map.decide.inUseBack' : 'studio.map.decide.inUse')}</p>}
            </>}
            onChange={(value) => { setNote(value); setIsMissing(false) }}
          />
          <div className="flex flex-wrap gap-2">
            <DangerButton type="submit" disabled={busy} data-decide={open}>{t(open === 'stop' ? 'studio.map.decide.stopDo' : rejectMeans === 'back' ? 'studio.map.decide.rejectChangeDo' : waits(entry) ? 'studio.map.decide.rejectDo' : 'studio.map.decide.takeOutDo')}</DangerButton>
            <SecondaryButton onClick={cancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
    </div>
  )
}
