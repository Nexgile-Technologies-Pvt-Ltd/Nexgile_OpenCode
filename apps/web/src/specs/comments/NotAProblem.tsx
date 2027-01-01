/**
 * RVW-2: **Not a problem** asks for one line of reason and resolves the finding with it. The reason becomes a comment of the thread, and
 * the next review reads it, so that the same finding does not come back while the text stays the same. While the answer is on its way
 * the form waits, and a second press does nothing; when it fails the reason stays in its box, with the sentence of what went wrong.
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { COMMENT_LIMITS } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useUnsentText } from '../../studio/unsent'
import { SPECS_FIELD } from '../components/specs-styles'
import { COMMENT_BUTTON } from './buttons'

export interface NotAProblemProps {
  /** What the finding is, for who hears the buttons of several one after the other: "Missing, 2 of 3". */
  name: string
  isOpen: boolean
  onOpen(isOpen: boolean): void
  /** Resolves it with the reason; answers the key of a sentence when that failed. */
  onReason(reason: string): Promise<string | null>
}

export function NotAProblemButton({ name, isOpen, onOpen }: Pick<NotAProblemProps, 'name' | 'isOpen' | 'onOpen'>) {
  const { t } = useTranslation()
  return (
    <SecondaryButton className={COMMENT_BUTTON} aria-expanded={isOpen} aria-label={t('specs.comments.kinds.of', { action: t('specs.comments.kinds.notAProblem'), name })} onClick={() => onOpen(!isOpen)} data-finding-dismiss="">
      {t('specs.comments.kinds.notAProblem')}
    </SecondaryButton>
  )
}

/** The question for the reason, below the button that opened it. */
export function NotAProblemForm({ id: findingId, name, onOpen, onReason }: Omit<NotAProblemProps, 'isOpen'> & { id: string }) {
  const { t } = useTranslation()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  // another thread of the panel takes the form away: what was begun is there again with it
  const [reason, setReason] = useUnsentText(`comment.not.${findingId}`)
  const [problem, setProblem] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)
  const isUnderWay = useRef(false)
  const close = () => {
    const opener = form.current?.closest('[data-finding-actions]')?.querySelector<HTMLElement>('[data-finding-dismiss]')
    setReason('')
    onOpen(false)
    focusSoon(() => opener)
  }
  const send = async (event: FormEvent) => {
    event.preventDefault()
    const words = reason.trim()
    if (isUnderWay.current) return
    if (words === '') return setProblem('specs.comments.kinds.reasonMissing')
    isUnderWay.current = true
    setIsSending(true)
    setProblem(null)
    const failed = await onReason(words)
    isUnderWay.current = false
    setIsSending(false)
    if (failed) return setProblem(failed)
    setReason('')
    onOpen(false)
  }
  return (
    <form
      ref={form}
      onSubmit={(event) => void send(event)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}
      aria-label={t('specs.comments.kinds.of', { action: t('specs.comments.kinds.notAProblem'), name })}
      aria-busy={isSending}
      className="flex flex-col gap-1.5"
      data-finding-reason=""
    >
      <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">
        {t('specs.comments.kinds.reason')}
      </label>
      <input
        id={`${id}-reason`}
        type="text"
        autoFocus
        maxLength={COMMENT_LIMITS.reasonChars}
        value={reason}
        readOnly={isSending}
        onChange={(event) => setReason(event.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : `${id}-hint`}
        className={`${SPECS_FIELD} pointer-coarse:h-11`}
        autoComplete="off"
      />
      {problem ? (
        <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive" data-finding-reason-problem={problem}>
          {t(problem)}
        </p>
      ) : (
        <p id={`${id}-hint`} className="text-label-sm text-muted-foreground">
          {t('specs.comments.kinds.reasonHint')}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <PrimaryButton type="submit" className={COMMENT_BUTTON} disabled={isSending} data-finding-reason-send="">
          {t(isSending ? 'specs.comments.kinds.sending' : 'specs.comments.kinds.resolve')}
        </PrimaryButton>
        <SecondaryButton className={COMMENT_BUTTON} disabled={isSending} onClick={close}>
          {t('specs.comments.kinds.cancel')}
        </SecondaryButton>
      </div>
    </form>
  )
}
