/** One word of a scan or a photo, large, and the field in which a person says what stands there (`files.correct_word`). */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ApiError } from '../api/client.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Field } from '../ui/PageField.tsx'
import { momentIn } from '../ui/time.ts'
import { PartOfPaper } from './Paper.tsx'
import type { PageView, WordView } from './recognised.ts'

const LONGEST = 200
/** The second press on Enter was meant for the word before: nobody has looked at this one yet. */
const TOO_SOON_MS = 700

export interface WordFormProps {
  area: string
  file: string
  page: PageView
  /** When the page was heard last. */
  at: number | null
  sheet: string
  word: WordView
  /** Asks for the page and for what else shows how many words are left. */
  refresh(): Promise<void>
  /** It is said what stands there: on to the next one. */
  onDone(text: string): void
  onClose(): void
}

export function WordForm({ area, file, page, at, sheet, word, refresh, onDone, onClose }: WordFormProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [text, setText] = useState(word.text)
  const [state, setState] = useState<{ sent: string; failure: Lost | ApiError | null } | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const cameAt = useRef(Infinity)
  const { corrected } = word
  /** What the person has looked at when they wrote. */
  const seen = useRef({ was: word.text, since: corrected?.at ?? null })
  useEffect(() => {
    cameAt.current = performance.now()
    field.current?.focus({ preventScroll: true })
    field.current?.select()
    field.current?.closest('section')?.scrollIntoView({ block: 'nearest' })
  }, [])
  const failure = state?.failure ?? null
  const isNew = (corrected?.at ?? null) !== seen.current.since
  // the answer got lost, and the page says that it was done after all
  const wasDone = state !== null && failure instanceof Lost && isHeard(at, failure.since) && isNew && word.text === state.sent
  useEffect(() => {
    if (wasDone) onDone(state.sent)
  }, [wasDone])
  const isSending = state !== null && failure === null
  // somebody else was here meanwhile: the next press is about what they have said
  const isOther = isNew && !isSending && !(failure instanceof Lost && word.text === state?.sent)
  const send = async (now: string): Promise<void> => {
    if (isSending || performance.now() - cameAt.current < TOO_SOON_MS) return
    if (isOther) seen.current = { was: word.text, since: corrected?.at ?? null }
    setState({ sent: now, failure: null })
    try {
      await client('files.correct_word', { params: { area, file, page: page.page, word: word.number }, body: { ...seen.current, now } })
      await refresh()
      onDone(now)
    } catch (error) {
      setState({ sent: now, failure: failureOf(error) })
      void refresh()
    }
  }
  const written = text.replace(/\s+/g, ' ').trim()
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (written !== '') void send(written)
    else field.current?.focus()
  }
  const keyed = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onClose()
  }
  const isWrongSign = failure instanceof ApiError && failure.fields.some((one) => one.field.endsWith('now'))
  return (
    <section aria-label={t('paper.word.title')} onKeyDown={keyed} className="space-y-3 rounded-lg border bg-paper p-3">
      <PartOfPaper page={page} sheet={sheet} words={[word]} label={t('paper.word.large')} />
      {corrected && !isOther && <p className="text-label break-words text-secondary">{t('paper.word.checked', { who: visible(corrected.by ?? '') || t('inbox.somebody'), at: momentIn(language, Date.parse(corrected.at)), was: visible(corrected.was) })}</p>}
      {page.mayCorrect ? (
        <form onSubmit={submit} className="space-y-3">
          <Field field="word" label={t('paper.word.what')} hint={t('paper.word.hint')} error={isWrongSign ? t('paper.word.wrong') : null}>
            {(shared) => <input {...shared} ref={field} value={text} maxLength={LONGEST} autoComplete="off" spellCheck={false} dir="auto" onChange={(event) => setText(event.target.value)} />}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" look="main" disabled={isSending || written === ''}>
              {t(written === word.text ? 'paper.word.right' : 'paper.word.save')}
            </Button>
            <Button disabled={isSending} onClick={() => void send('')}>
              {t('paper.word.none')}
            </Button>
            <Button onClick={onClose}>{t('paper.word.close')}</Button>
          </div>
        </form>
      ) : (
        <>
          <p className="break-words">
            <bdi className="font-semibold">{visible(word.text)}</bdi>
          </p>
          <p className="text-label text-secondary">{t('paper.word.others')}</p>
          <Button onClick={onClose}>{t('paper.word.close')}</Button>
        </>
      )}
      <div role="alert" className="empty:hidden">
        {isOther && <Notice kind="bad">{t(word.text === '' ? 'paper.word.other.none' : 'paper.word.other', { who: visible(corrected?.by ?? '') || t('inbox.somebody'), text: visible(word.text) })}</Notice>}
        {failure instanceof Lost && !isOther && <NoAnswer text="paper.word.unsure" at={at} lost={failure} />}
      </div>
      {failure instanceof ApiError && !isWrongSign && failure.reason !== 'word_changed' && <ErrorNotice error={failure} />}
    </section>
  )
}
