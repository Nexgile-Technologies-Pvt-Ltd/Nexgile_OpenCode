/** RVW-5: a question that nobody here can answer goes to a person who reads the document: they are mentioned under the comment, with the question and its answers. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useUnsentText } from '../../../studio/unsent'
import { PersonInput } from '../../components/PersonPicker'
import type { Pickable } from '../../org-people'
import { COMMENT_BUTTON } from '../buttons'
import type { MentionCandidate, UnreadPeople } from '../model'

export interface AskSomebodyProps {
  /** Under which name the note is kept while another question is looked at (`studio/unsent.ts`). */
  place: string
  people: readonly MentionCandidate[]
  /** They could not be read: without it none means that they are on their way. */
  unread?: UnreadPeople | undefined
  /** The person who asks. */
  userId: string
  isBusy: boolean
  /** Answers why it was not sent: an i18n key. */
  onAsk(person: MentionCandidate, note: string): Promise<string | null>
  onCancel(): void
  /** What the button says, where asking does not lead on to a next question. */
  sendLabel?: string
}

export function AskSomebody({ place, people, unread, userId, isBusy, onAsk, onCancel, sendLabel }: AskSomebodyProps) {
  const { t } = useTranslation()
  const id = useId()
  const [person, setPerson] = useState<Pickable | null>(null)
  const [note, setNote] = useUnsentText(place)
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [isMissing, setIsMissing] = useState(false)
  useEffect(() => focusSoon(() => input.current), [])
  const send = async () => {
    if (isBusy) return
    if (!person) {
      setIsMissing(true)
      focusSoon(() => input.current)
      return
    }
    const failed = await onAsk({ userId: person.userId, name: person.displayName ?? '' }, note)
    setProblem(failed)
    if (!failed) setNote('')
  }
  const cancel = () => {
    setNote('')
    onCancel()
  }
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-border p-3"
      aria-label={t('specs.comments.walk.ask.action')}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.stopPropagation()
        cancel()
      }}
      data-walk-ask-form=""
    >
      <PersonInput<Pickable>
        people={people.length === 0 ? (unread ? { status: 'error', error: unread.error, again: unread.again } : { status: 'loading' }) : { status: 'ready', value: { people: people.map(({ userId: one, name }) => ({ userId: one, displayName: name, email: null })), truncated: false } }}
        exclude={new Set([userId])}
        busy={isBusy}
        label={t('specs.comments.walk.ask.who')}
        value={person}
        onChange={(next) => {
          setPerson(next)
          setIsMissing(false)
        }}
        onEnter={() => void send()}
        inputRef={input}
        {...(isMissing ? { problem: t('specs.comments.walk.ask.choose') } : {})}
      />
      <label htmlFor={`${id}-note`} className="text-label-sm font-medium">
        {t('specs.comments.walk.ask.note')}
      </label>
      <textarea
        id={`${id}-note`}
        rows={2}
        maxLength={1000}
        value={note}
        readOnly={isBusy}
        onChange={(event) => setNote(event.target.value)}
        className="min-h-14 w-full rounded-md border border-[color:var(--border-control)] bg-background px-3 py-1.5 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-walk-ask-note=""
      />
      {problem && (
        <p role="alert" className="text-label-sm text-destructive" data-walk-ask-problem={problem}>
          {t(problem)}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <PrimaryButton type="submit" className={COMMENT_BUTTON} disabled={isBusy} aria-busy={isBusy || undefined} data-walk-ask-send="">
          {sendLabel ?? t('specs.comments.walk.ask.send')}
        </PrimaryButton>
        <SecondaryButton className={COMMENT_BUTTON} disabled={isBusy} onClick={cancel} data-walk-ask-cancel="">
          {t('specs.comments.kinds.cancel')}
        </SecondaryButton>
      </div>
    </form>
  )
}
