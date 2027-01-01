/** One note or term beside the company map (CMP-6): what it says, where it stands, what became of it, and what the person can do about it. */
import { useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type CompanyNote, type CompanyNoteChoice } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { Refused } from '../../cloud/data/parts'
import { useStep } from '../../cloud/use-step'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { apart } from '../../shell/display'
import { DecideDialog, type DecideDialogProps } from './DecideDialog'
import { aboutWords, noteProblem, stateWords, type NotesClient } from './words'

const TONES = { good: 'bg-success-tint text-success', bad: 'bg-destructive-tint text-destructive', warn: 'bg-info-tint text-info', busy: 'bg-accent-tint text-accent', quiet: 'bg-fill-selected text-secondary' } as const
const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'

export function NoteState({ note }: { note: CompanyNote }) {
  const { t } = useTranslation()
  const { text, tone } = stateWords(t, note)
  // what somebody wrote can be long, and a phone is narrow
  return <span dir="auto" className={`inline-block max-w-full rounded-full px-2.5 py-0.5 text-label-sm font-medium wrap-anywhere ${TONES[tone]}`} data-note-state={note.state}>{text}</span>
}

/** Whoever decided can think about it again, or somebody else can: nothing of what it says is lost by it. */
const isToDecide = (note: CompanyNote): note is DecideDialogProps['note'] => (note.state === 'differs' || note.decided !== null) && note.may.decide && note.id !== null && note.version !== null && note.entry !== null
/** Somebody is asked about the same once a day. */
const ASK_AGAIN_MS = 24 * 3_600_000
const wasJustAsked = ({ asked }: CompanyNote): boolean => asked !== null && serverNow() - Date.parse(asked.at) < ASK_AGAIN_MS

export interface NoteActionsProps {
  note: CompanyNote
  client: NotesClient
  orgId: string
  /** It is another one now: after a decision, after a question, and when somebody else was faster. */
  onChanged(next: CompanyNote | null, said: string | null, right?: CompanyNoteChoice): void
  /** What says that it is done. It has the focus when the row leaves the list, because the list shows only what waits. */
  said: RefObject<HTMLElement | null>
  className?: string
}

/** What was decided and asked already, and the buttons for the rest. */
export function NoteActions({ note, client, orgId, onChanged, said, className = '' }: NoteActionsProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const { busy, error, run } = useStep()
  const { writer, decided, asked, may } = note
  const word = aboutWords(note)
  const name = writer?.name || t('companyMap.notes.somebody')
  // the same press once more, after an answer that got lost, asks nobody twice
  const key = useRef<string | null>(null)
  const ask = () => run(async () => {
    key.current ??= createIdempotencyKey()
    try {
      const { note: next } = await client.call('companyMapNotes.ask', { params: { orgId, noteId: note.id! }, body: {} }, { idempotencyKey: key.current })
      key.current = null
      onChanged(next, t('companyMap.notes.done.asked', { name }))
      // its button is gone
      focusSoon(() => root.current ?? said.current)
    } catch (refused) {
      if (noteProblem(refused).isOld) onChanged(null, null)
      throw refused
    }
  })
  const isAsking = note.state === 'differs' && may.ask && note.id !== null && !wasJustAsked(note)
  const facts = [
    decided && (decided.by ? t('companyMap.notes.decidedBy', { name: decided.by.name, day: formatDate(decided.at) }) : t('companyMap.notes.decided', { day: formatDate(decided.at) })),
    asked && note.state === 'differs' && t('companyMap.notes.asked', { name, day: formatDate(asked.at) }),
  ].filter(Boolean)
  const hasButtons = isToDecide(note) || isAsking
  if (!hasButtons && facts.length === 0 && error === null && !isOpen) return null
  return (
    <div ref={root} tabIndex={-1} className={`flex min-w-0 flex-col gap-2 outline-none ${className}`} data-note-actions="">
      {facts.length > 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-note-facts="">{facts.join(' ')}</p>}
      {hasButtons && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {isToDecide(note) && <SecondaryButton className={SMALL} disabled={busy} aria-haspopup="dialog" aria-label={t(decided ? 'companyMap.notes.decideAgainOf' : 'companyMap.notes.decideOf', { name: apart(word) })} onClick={() => setOpen(true)} data-decide-note="">{t(decided ? 'companyMap.notes.decideAgain' : 'companyMap.notes.decideOne')}</SecondaryButton>}
          {isAsking && <SecondaryButton className={SMALL} disabled={busy} onClick={ask} data-ask-writer="">{t('companyMap.notes.ask', { name })}</SecondaryButton>}
        </div>
      )}
      <Refused error={error} describe={noteProblem} />
      {isOpen && isToDecide(note) && (
        <DecideDialog
          note={note} client={client} orgId={orgId} onClose={() => setOpen(false)} onOld={() => onChanged(null, null)}
          onDecided={(next, right) => { setOpen(false); onChanged(next, t(`companyMap.notes.done.${right}`), right); focusSoon(() => root.current ?? said.current) }}
        />
      )}
    </div>
  )
}
