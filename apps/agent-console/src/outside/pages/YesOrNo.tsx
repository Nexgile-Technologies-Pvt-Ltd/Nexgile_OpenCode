/** The answer to an approval: yes, or no with a reason. It is chosen first and then sent, and counts some seconds later where the area says so. */
import { useId, useRef, useState, type FormEvent } from 'react'
import { Section } from '../../inbox/pages/parts.tsx'
import { SendingNotice } from '../../inbox/pages/SendingNotice.tsx'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { refusedText } from '../../inbox/words.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { lengthIn } from '../../ui/time.ts'

export interface YesOrNoProps {
  /** Chosen when it opens. */
  begins: 'yes' | 'no' | null
  /** What stood in the email, in place of "Yes" and "No". */
  words: { yes: string | null; no: string | null }
  takeBackSeconds: number
  at: number | null
  refresh(): Promise<void>
  onTaken(): void
  send(answer: 'yes' | 'no', reason: string | null): Promise<{ outcome: 'taken' | 'late' | 'refused'; problem: { code: string; say?: string | undefined } | null }>
}

export function YesOrNo({ begins, words, takeBackSeconds, at, refresh, onTaken, send: ask }: YesOrNoProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { state, send } = useSend(refresh)
  const id = useId()
  const reason = useRef<HTMLTextAreaElement>(null)
  const yes = useRef<HTMLInputElement>(null)
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(begins)
  const [missing, setMissing] = useState<'answer' | 'reason' | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const isOff = isBlocked(state, at)
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const why = reason.current!.value.trim()
    const what = answer === null ? 'answer' : answer === 'no' && why === '' ? 'reason' : null
    setMissing(what)
    setSaid(null)
    if (what !== null) return (what === 'answer' ? yes : reason).current?.focus()
    await send(
      () => ask(answer!, why || null),
      async ({ outcome, problem }) => {
        if (outcome === 'taken') onTaken()
        else setSaid(outcome === 'late' ? t('inbox.late') : problem?.code === 'came_again' ? t('answer.came.again') : refusedText(texts, problem))
        await refresh()
      },
    )
  }
  return (
    <Section title={t('inbox.question.form')}>
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-5 rounded-lg border bg-paper px-4 py-4">
        <fieldset aria-describedby={missing === 'answer' ? `${id}-answer` : undefined} disabled={isOff}>
          <legend className="sr-only">{t('inbox.question.form')}</legend>
          {(['yes', 'no'] as const).map((one) => (
            <label key={one} className="flex min-h-9 items-center gap-3 pointer-coarse:min-h-11">
              <input ref={one === 'yes' ? yes : undefined} type="radio" name="answer" value={one} checked={answer === one} aria-invalid={missing === 'answer'} onChange={() => setAnswer(one)} className="size-5 shrink-0" />
              <span className="min-w-0 break-words">{words[one] === null ? t(`answer.${one}`) : visible(words[one])}</span>
            </label>
          ))}
          {missing === 'answer' && (
            <p id={`${id}-answer`} className="mt-1 text-label font-medium text-destructive">
              {t('answer.choose')}
            </p>
          )}
        </fieldset>
        <div>
          <label htmlFor={`${id}-reason`} className="mb-1 block text-label font-medium">
            {t(answer === 'no' ? 'inbox.no.reason' : 'answer.words')}
          </label>
          <textarea ref={reason} id={`${id}-reason`} name="reason" rows={3} maxLength={2000} readOnly={isOff} aria-invalid={missing === 'reason'} aria-describedby={missing === 'reason' ? `${id}-missing` : undefined} className={`${FIELD} py-1`} />
          {missing === 'reason' && (
            <p id={`${id}-missing`} className="mt-1 text-label font-medium text-destructive">
              {t('inbox.problem.reason_missing')}
            </p>
          )}
        </div>
        <p className="text-label">{takeBackSeconds > 0 ? t('answer.forGood.later', { time: lengthIn(language, takeBackSeconds * 1000) }) : t('answer.forGood')}</p>
        <Button type="submit" look="main" disabled={isOff}>
          {t('inbox.question.send')}
        </Button>
        <div role="alert" className="empty:hidden">
          {said && <Notice kind="bad">{said}</Notice>}
        </div>
        <SendingNotice state={state} at={at} became="nothing" />
      </form>
    </Section>
  )
}
