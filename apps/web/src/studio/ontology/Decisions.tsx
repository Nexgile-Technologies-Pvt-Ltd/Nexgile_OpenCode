/**
 * What a person decides about an entry (ONT-6): approve, change, reject with a reason, give it to somebody else, or say that it is not right
 * any more. Only for who has the right to; everybody else sees the entry without these. What they wrote and did not send is there again when
 * they come back to the entry, also when it says something else by then.
 */
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { STUDIO_MAP_LIMITS, type StudioAsked } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { StudioClient } from '../home-store'
import { useKeptBar } from '../kept-bar'
import { isGroup, isText, keepUnsent, unsentOf } from '../unsent'
import type { ChangeFormProps } from './ChangeForm'
import { isUnsavedChange, type UnsavedChange } from './change-values'
import { approveWords } from './entry-words'
import type { MapDecide, MapEntry } from './map-entry'
import { canApprove, isUndecided, waits } from './map-store'
import type { MapCalls } from './map-calls'
import { useMapText } from './map-text'
import { isChosenOwner, NOBODY, OwnerChoice, ownerOf, type ChosenOwner } from './OwnerChoice'
import { FIELD, LABEL } from './parts'
import { unsentAbout } from './place'

type Open = 'reject' | 'change' | 'give' | 'stop' | 'note' | 'take_out' | 'want_out'
const EVERYTHING = { write: true, approve: true }

interface Given { to: ChosenOwner; note: string }
type WithNote = 'note' | 'reject' | 'stop' | 'take_out' | 'want_out'
type Written = { open: WithNote; note: string } | ({ open: 'give' } & Given) | { open: 'change'; change: UnsavedChange }
/** `revision`: of the entry that it was written about. */
type Unsent = Written & { revision: number }

function isUnsent(kept: unknown): kept is Unsent {
  if (!isGroup(kept) || typeof kept.revision !== 'number') return false
  switch (kept.open) {
    case 'change': return isUnsavedChange(kept.change)
    case 'give': return isChosenOwner(kept.to) && isText(kept.note)
    case 'note': case 'reject': case 'stop': case 'take_out': case 'want_out': return isText(kept.note)
    default: return false
  }
}

export interface DecisionsProps {
  entry: MapEntry
  sending: MapDecide['decision'] | null
  calls: Pick<MapCalls, 'name' | 'get'>
  client: StudioClient
  orgId: string
  /** Roles that other entries of this map belong to. */
  roles: readonly string[]
  /** The tables and numbers beside it. Missing while that part of Studio is off. */
  asked?: StudioAsked | null
  /** What the person may do, where a map gives the right to write and the right to approve each by itself. Such a map also takes an entry out with a decision of its own. */
  may?: { write: boolean; approve: boolean }
  /** The form to change it: a project has another one than the company map. Null: nobody changes it here. */
  formOf: ((props: ChangeFormProps) => ReactNode) | null
  /** Beside a picture there is room for what decides about a proposal and no more. Everything else stands on the page of the entry. `change`: what is opened there to change it, and how its button is called. */
  small?: { change?: { says: string; open(): void } }
  /** What stands below the buttons, such as who has to approve it. */
  about?: ReactNode
  /** The form to change the entry is open now, or it is not any more. */
  onOpen?(isForm: boolean): void
  /** The button that approves stands above, beside the name of the entry. */
  hasApprove?: boolean
  /** What the person has to know before they approve, such as that nobody could work out what it changes. Then they press twice. */
  sure?: { says: string; yes: string; no: string } | null
  onDecide(body: MapDecide): void
  /** Saves a change, and approves it when the person wants that. */
  onChange(content: Record<string, unknown>, approve: boolean): void
  onLater(): void
}

function Reason({ id, isAgain, label, hint, value, onChange, isMissing, disabled }: { id: string; /** It is there with its entry, and nobody opened it now: the focus stays with the entry. */ isAgain: boolean; label: string; hint?: ReactNode; value: string; onChange(value: string): void; isMissing?: boolean; disabled: boolean }) {
  const t = useMapText()
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (!isAgain) field.current?.focus() }, [isAgain])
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

const NOT_GIVEN: Given = { to: NOBODY, note: '' }
/** In a map of the whole company it is mostly a colleague, and in a project, which agents carry to other places, a role. */
const TO_NOBODY: Given = { to: { ...NOBODY, to: 'person' }, note: '' }

function Give({ entry, client, orgId, roles, busy, isAgain, everyone, first: { to: firstTo, note: firstNote }, onWrite, onGive, onCancel }: { entry: MapEntry; client: StudioClient; orgId: string; roles: readonly string[]; busy: boolean; isAgain: boolean; everyone: boolean; first: Given; onWrite(given: Given | null): void; onGive(owner: string, note: string): void; onCancel(): void }) {
  const t = useMapText()
  const id = useId()
  const [given, setGiven] = useState<Given>({ to: firstTo, note: firstNote })
  const { to, note } = given
  const [problem, setProblem] = useState<string | null>(null)
  const write = (next: Given) => {
    setGiven(next)
    onWrite(next.note === '' && next.to.role === '' && next.to.person === '' ? null : next)
  }
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!isAgain) first.current?.focus() }, [isAgain])
  const give = () => {
    const chosen = ownerOf(to)
    if (typeof chosen === 'object') return onGive(chosen.owner, note.trim())
    setProblem(t(to.to === 'role' ? 'studio.map.give.roleWrong' : 'studio.map.give.personMissing'))
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); give() }} aria-label={t('studio.map.give.title')} className="flex min-w-0 flex-col gap-3" data-give-entry="">
      <OwnerChoice legend={t('studio.map.give.to')} value={to} onChange={(value) => { write({ to: value, note }); setProblem(null) }} problem={problem} client={client} orgId={orgId} roles={roles} except={entry.owner} busy={busy} first={first} everyone={everyone} />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('studio.map.decide.note')}</label>
        <textarea id={`${id}-note`} dir="auto" rows={2} maxLength={STUDIO_MAP_LIMITS.note} value={note} disabled={busy} onChange={(event) => write({ to, note: event.target.value })} className={`${FIELD} py-1.5`} />
      </div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-decide="give">{t('studio.map.give.do')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

export interface DecisionsHandle {
  /** Opens the form to change the entry, with the focus at this field. */
  change(field: string | null): void
  /** Opens the form with the reason of a rejection, where this person may reject it. */
  reject(): void
}

export const Decisions = forwardRef<DecisionsHandle, DecisionsProps>(function Decisions({ entry, sending, calls, client, orgId, roles, asked, may, formOf, small, about: below, onOpen, hasApprove = false, sure = null, onDecide, onChange, onLater }, handle) {
  const t = useMapText()
  const id = useId()
  const { revision, state, rejectMeans } = entry
  /** Its name, for whom it holds, who answers for it and whether it is there is not for whoever decides about this variant alone. */
  const isAll = may !== undefined || entry.decides === 'all'
  const busy = sending !== null
  const inUse = entry.approved !== null
  const { write: mayWrite, approve: mayApprove } = may ?? EVERYTHING
  const mayStop = mayApprove && inUse && state !== 'outdated'
  const mayNote = mayApprove && canApprove(entry)
  /** In a project a rejection takes an approved entry out. */
  const mayReject = mayApprove && (may === undefined || (isUndecided(entry) && !(state === 'outdated' && entry.approved?.changes.length === 0))) && (isAll || rejectMeans === 'back')
  /** What nobody approved yet counts for nobody, so whoever writes may drop it. */
  const mayTakeOut = may !== undefined && (inUse ? mayApprove : mayWrite && !mayReject)
  /** Whoever writes and does not decide can want one out that counts. */
  const mayWantOut = may !== undefined && inUse && mayWrite && !mayApprove && !entry.leave
  /** What only a map has that gives the right to write and the right to approve each by itself. Its page brings the words. */
  const says = (what: 'wantOut' | 'wantOutMeans' | 'wantOutDo' | 'keep') => t(`studio.map.decide.${what}`)
  const place = unsentAbout(calls.name, entry)
  const [unsent, setUnsent] = useState(() => {
    const kept = unsentOf(place, isUnsent)
    // somebody else may have decided meanwhile, so that there is nothing to approve or to stop
    return (kept?.open === 'stop' && !mayStop) || (kept?.open === 'note' && !mayNote) || (kept?.open === 'reject' && !mayReject) || (kept?.open === 'take_out' && !mayTakeOut) || (kept?.open === 'want_out' && !mayWantOut) || ((kept?.open === 'change' || kept?.open === 'give') && !mayWrite) || (!isAll && (kept?.open === 'give' || (kept?.open === 'reject' && rejectMeans === 'out'))) ? null : kept
  })
  const isOlder = unsent !== null && unsent.revision !== revision
  const keep = (written: Written | null) => keepUnsent(place, written && { ...written, revision: unsent?.revision ?? revision })
  const [open, setOpen] = useState<Open | null>(unsent?.open ?? null)
  const [note, setNote] = useState(unsent !== null && unsent.open !== 'change' && unsent.open !== 'give' ? unsent.note : '')
  const [isMissing, setIsMissing] = useState(false)
  const bar = useRef<HTMLDivElement | null>(null)
  const barRef = useKeptBar(bar)
  /** The field that the person came for. Another object each time, so that the same one can be asked for again. */
  const [about, setAbout] = useState<{ field: string | null } | null>(null)
  // said with the press and not after it: what the page hides then is gone before the form takes the focus and scrolls to it
  const openSays = useRef(onOpen)
  useEffect(() => { openSays.current = onOpen })
  useEffect(() => { openSays.current?.(unsent?.open === 'change'); return () => openSays.current?.(false) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, for what was written before
  const show = (what: Open) => { setOpen(what); onOpen?.(what === 'change'); setNote(''); setIsMissing(false); setAbout(null) }
  useImperativeHandle(handle, () => ({
    change: (field) => { if (open !== 'change') show('change'); setAbout({ field }) },
    reject: () => { if (mayReject && open !== 'reject') show('reject') },
  }))
  const writeNote = (about: WithNote, words: string) => {
    setNote(words)
    keep(words === '' ? null : { open: about, note: words })
  }
  // the button that opened a form gets the focus back when the form is closed
  const opened = useRef<Open | null>(null)
  useEffect(() => {
    if (open === null && opened.current !== null) bar.current?.querySelector<HTMLElement>(`[data-open="${opened.current}"]`)?.focus()
    // the field has the focus by now, and its buttons have to be seen too
    if (open !== null && open !== 'change' && open !== opened.current) bar.current?.scrollIntoView({ block: 'nearest' })
    opened.current = open
  }, [open])
  const cancel = () => {
    keepUnsent(place, null)
    setUnsent(null)
    setOpen(null)
    onOpen?.(false)
  }
  /** Escape closes a form for one sentence, as Cancel does, while nothing is written in it: a key takes no words away. */
  const onEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || open === null || open === 'change' || open === 'give' || note !== '') return
    event.stopPropagation()
    cancel()
  }
  const withReason = (send: (reason: string) => void) => {
    const reason = note.trim()
    if (reason === '') return setIsMissing(true)
    send(reason)
  }
  const approveNow = () => { setAskedOf(null); onDecide({ decision: 'approve', seen: entry.digest!, revision, note: note.trim() }) }
  /** The person pressed the button that approves, and is told first what they have to know. It is about the text that they see: another one begins again. */
  const [askedOf, setAskedOf] = useState<number | null>(null)
  const asksFirst = askedOf === revision && sure !== null
  const yes = useRef<HTMLDivElement>(null)
  useEffect(() => { if (asksFirst) yes.current?.querySelector<HTMLElement>('p')?.focus() }, [asksFirst])
  const approve = () => (sure === null ? approveNow() : setAskedOf(revision))
  const notYet = () => { setAskedOf(null); focusSoon(() => bar.current?.querySelector<HTMLElement>('[data-decide="approve"]') ?? null) }

  // what was not known is known now, or the text is another one: the person reads that first
  useEffect(() => { if (askedOf !== null && !asksFirst) notYet() }, [askedOf, asksFirst])

  if (state === 'removed') {
    // it is a draft again, which whoever writes may make
    if (!isAll || !(mayApprove || (may !== undefined && mayWrite))) return null
    return <div ref={bar}><SecondaryButton onClick={() => onDecide({ decision: 'bring_back', revision })} disabled={busy} data-decide="bring_back">{t('studio.map.decide.bringBack')}</SecondaryButton></div>
  }
  const buttons = (
    <div className="flex min-w-0 flex-wrap items-center gap-2 [&>button]:min-h-9 [&>button]:pointer-coarse:min-h-11 [&>button]:max-w-full [&>button]:max-sm:grow" data-print-hide="">
      {mayNote && !hasApprove && <PrimaryButton onClick={approve} disabled={busy} data-decide="approve">{approveWords(t, entry)}</PrimaryButton>}
      {(small ? small.change !== undefined : mayWrite) && <SecondaryButton onClick={() => (small?.change ? small.change.open() : show('change'))} disabled={busy} data-open="change">{small?.change?.says ?? t('studio.map.decide.change')}</SecondaryButton>}
      {mayReject && <SecondaryButton className="text-destructive" onClick={() => show('reject')} disabled={busy} data-open="reject">{t(rejectMeans === 'back' ? 'studio.map.decide.rejectChange' : waits(entry) ? 'studio.map.decide.reject' : 'studio.map.decide.takeOut')}</SecondaryButton>}
      {!small && isAll && mayWrite && <SecondaryButton onClick={() => show('give')} disabled={busy} data-open="give">{t('studio.map.decide.give')}</SecondaryButton>}
      {!small && mayStop && <SecondaryButton onClick={() => show('stop')} disabled={busy} data-open="stop">{t('studio.map.decide.stop')}</SecondaryButton>}
      {!small && mayTakeOut && <SecondaryButton className="text-destructive" onClick={() => show('take_out')} disabled={busy} data-open="take_out">{t('studio.map.decide.takeOut')}</SecondaryButton>}
      {!small && mayWantOut && <SecondaryButton onClick={() => show('want_out')} disabled={busy} data-open="want_out">{says('wantOut')}</SecondaryButton>}
      {entry.leave && (mayWrite || mayApprove) && <SecondaryButton onClick={() => onDecide({ decision: 'keep', revision })} disabled={busy} data-decide="keep">{says('keep')}</SecondaryButton>}
      {!small && mayNote && <SecondaryButton onClick={() => show('note')} disabled={busy} data-open="note">{t('studio.map.decide.withNote')}</SecondaryButton>}
      {waits(entry) && mayApprove && <SecondaryButton onClick={onLater} disabled={busy} data-later="">{t('studio.map.decide.later')}</SecondaryButton>}
    </div>
  )
  return (
    <div ref={barRef} data-kept-bar="" role="group" aria-label={t('studio.map.decide.title')} className={`kept-bar flex min-w-0 flex-col gap-3 border-t border-border bg-raised ${small ? `-mx-4 px-4 py-3 ${open === null ? 'sm:[@media(min-height:32rem)]:sticky sm:[@media(min-height:32rem)]:-bottom-1' : ''}` : `px-3 py-3 sm:px-5 ${open === null ? '[@media(min-height:32rem)]:sticky [@media(min-height:32rem)]:bottom-0' : ''}`}`} data-map-decisions={open ?? 'buttons'} onKeyDown={onEscape}>
      {asksFirst && (
        <div ref={yes} className="flex min-w-0 flex-col gap-3" data-sure="" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); notYet() } }}>
          <p tabIndex={-1} className="text-label outline-none wrap-anywhere">{sure.says}</p>
          <div className="flex flex-wrap gap-2">
            <PrimaryButton onClick={approveNow} disabled={busy} data-decide="approve-anyway">{sure.yes}</PrimaryButton>
            <SecondaryButton onClick={notYet} disabled={busy}>{sure.no}</SecondaryButton>
          </div>
        </div>
      )}
      {open === null && !asksFirst && buttons}
      {open === null && !asksFirst && below}
      {isOlder && open !== null && open !== 'change' && <Notice tone="info"><span data-written-before="">{t('studio.map.decide.older')}</span></Notice>}
      {open === 'change' && (
        formOf?.({ entry, busy, first: unsent?.open === 'change' ? unsent.change : null, about, asked, calls, isOlder, onWrite: (change) => keep(change && { open, change }), onSave: onChange, onCancel: cancel })
      )}
      {open === 'give' && <Give entry={entry} client={client} orgId={orgId} roles={roles} busy={busy} isAgain={unsent !== null} everyone={may !== undefined} first={unsent?.open === 'give' ? unsent : may !== undefined ? TO_NOBODY : NOT_GIVEN} onWrite={(given) => keep(given && { open, ...given })} onGive={(owner, words) => onDecide({ decision: 'give', revision, owner, note: words })} onCancel={cancel} />}
      {open === 'note' && !asksFirst && (
        <form onSubmit={(event) => { event.preventDefault(); approve() }} className="flex min-w-0 flex-col gap-3">
          <Reason id={`${id}-note`} isAgain={unsent !== null} label={t('studio.map.decide.note')} value={note} onChange={(words) => writeNote('note', words)} disabled={busy} />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} data-decide="approve">{t('studio.map.decide.approve')}</PrimaryButton>
            <SecondaryButton onClick={cancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
      {(open === 'reject' || open === 'stop' || open === 'take_out' || open === 'want_out') && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            withReason((reason) => onDecide(open !== 'reject' ? { decision: open, revision, note: reason } : { decision: 'reject', revision, note: reason, means: rejectMeans }))
          }}
          className="flex min-w-0 flex-col gap-3"
        >
          <Reason
            id={`${id}-reason`} isAgain={unsent !== null} label={t('studio.map.decide.reason')} value={note} isMissing={isMissing} disabled={busy}
            hint={<>
              <p>{open === 'want_out' ? says('wantOutMeans') : t(open === 'stop' ? 'studio.map.decide.stopMeans' : open === 'reject' && rejectMeans === 'back' ? 'studio.map.decide.backMeans' : 'studio.map.decide.outMeans')}</p>
              {inUse && open !== 'want_out' && <p className="mt-1 font-medium" data-in-use="">{t(open === 'reject' && rejectMeans === 'back' ? 'studio.map.decide.inUseBack' : 'studio.map.decide.inUse')}</p>}
            </>}
            onChange={(words) => { writeNote(open, words); setIsMissing(false) }}
          />
          <div className="flex flex-wrap gap-2">
            <DangerButton type="submit" disabled={busy} data-decide={open}>{open === 'want_out' ? says('wantOutDo') : t(open === 'stop' ? 'studio.map.decide.stopDo' : open === 'take_out' ? 'studio.map.decide.takeOutDo' : rejectMeans === 'back' ? 'studio.map.decide.rejectChangeDo' : waits(entry) ? 'studio.map.decide.rejectDo' : 'studio.map.decide.takeOutDo')}</DangerButton>
            <SecondaryButton onClick={cancel} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
    </div>
  )
})
