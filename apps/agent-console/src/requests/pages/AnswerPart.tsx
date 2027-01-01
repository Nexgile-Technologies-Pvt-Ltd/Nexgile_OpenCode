/** What the person was told. "Done" can only be said when it is true; the page says what is missing before anybody presses. */
import { type FormEvent, useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { dayIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { ANSWERS, type OneRequest, WHYS } from '../words.ts'
import { type PartProps, Step } from './RequestPage.tsx'

type GivenAnswer = (typeof ANSWERS)[number]

/** Why this answer would not be true yet, in the order in which somebody does it. The Runtime looks once more. Null: nothing is missing. */
export function missingFor({ needsProof, proof, places, what, work }: Pick<OneRequest, 'needsProof' | 'proof' | 'places' | 'what' | 'work'>, answer: GivenAnswer): TextKey | null {
  const count = (state: 'found' | 'delete' | 'gone' | 'stays'): number => places?.looked.reduce((all, { found }) => all + found[state], 0) ?? 0
  if (answer === 'refused') return count('delete') + count('gone') > 0 ? 'requests.no.was_deleted' : null
  if (needsProof && !proof) return 'requests.no.not_proven'
  if (!places) return null
  const decides = what === 'delete' || what === 'correct'
  if (work === 'look' || places.looked.some(({ state }) => state !== 'looked')) return 'requests.no.not_looked'
  if (decides && count('found') > 0) return 'requests.no.undecided'
  if (answer === 'partly') return null
  if (count('delete') > 0 || work !== null) return 'requests.no.not_gone'
  if (count('stays') > 0) return 'requests.no.stays'
  if (places.byHand.some(({ state }) => state === 'open')) return 'requests.no.by_hand'
  return decides && places.byHand.some(({ state }) => state === 'kept') ? 'requests.no.stays' : null
}

export function AnswerPart({ area, request, act }: PartProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { state, answer, why, words, answered, mayChange, version, number, work } = request
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [chosen, setChosen] = useState<GivenAnswer | null>(null)
  const [because, setBecause] = useState<(typeof WHYS)[number] | ''>('')
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState<{ answer?: string; why?: string }>({})
  if (state === 'answered') {
    return (
      <Step id="answer" name={t(`requests.answer.${answer!}`)}>
        <div className="space-y-1 text-label">
          <p>{t('requests.answeredOn', { day: dayIn(language, answered!) })}{why !== null && ` ${t('requests.why.is', { why: t(`requests.why.${why}`) })}`}</p>
          {words !== null && <p dir="auto" className="break-words whitespace-pre-line">{visible(words)}</p>}
          <p>{t(work === 'delete' ? 'requests.answered.works' : 'requests.answered.waits')}</p>
        </div>
      </Step>
    )
  }
  if (!mayChange) return null
  const missing = chosen && missingFor(request, chosen)
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const problems = { ...(chosen === null && { answer: t('requests.wrong.answer') }), ...(chosen !== null && chosen !== 'done' && because === '' && { why: t('requests.wrong.why') }) }
    setWrong(problems)
    const first = Object.keys(problems)[0]
    if (first) return focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${first}"] :is(input, select)`))
    if (missing) return
    void act.run(() => client('person_requests.answer', { params: { area: area.id, request: number }, body: { version, answer: chosen!, why: chosen === 'done' || because === '' ? null : because, words: text.trim() || null } }), {
      isDone: (now) => now.state !== 'open', said: t('requests.answered'), onDone: () => document.querySelector<HTMLElement>('main h1')?.focus(),
    })
  }
  return (
    <Step id="answer" name={t('requests.step.answer')}>
      <p className="text-label text-secondary">{t('requests.answer.more')}</p>
      <form ref={form} onSubmit={submit} noValidate aria-label={t('requests.step.answer')} className="space-y-4">
        <Choices field="answer" label={t('requests.answer.question')} error={wrong.answer ?? null}>
          {ANSWERS.map((one) => (
            <label key={one} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
              <input type="radio" name="answer" className="size-4 shrink-0" checked={chosen === one} onChange={() => { setChosen(one); setWrong({}) }} />
              <span className="min-w-0 break-words">{t(`requests.answer.${one}`)}</span>
            </label>
          ))}
        </Choices>
        {missing && <Notice title={t('requests.missing')} data-missing={missing}><p id="request-missing">{t(missing)}</p></Notice>}
        {chosen !== null && chosen !== 'done' && (
          <Field field="why" label={t('requests.why')} error={wrong.why ?? null}>
            {(shared) => (
              <select {...shared} aria-required value={because} onChange={(event) => { setBecause(event.target.value as typeof because); setWrong({}) }}>
                <option value="">{t('requests.why.choose')}</option>
                {WHYS.map((one) => <option key={one} value={one}>{t(`requests.why.${one}`)}</option>)}
              </select>
            )}
          </Field>
        )}
        <Field field="words" label={`${t('requests.words')} ${t('inbox.field.optional')}`} hint={t('requests.words.more')} error={null}>
          {(shared) => <textarea {...shared} dir="auto" rows={3} maxLength={1_000} value={text} onChange={(event) => setText(event.target.value)} className={`${FIELD} py-1`} />}
        </Field>
        <Button type="submit" look="main" disabled={act.isBusy} {...(missing && { 'aria-disabled': true, 'aria-describedby': 'request-missing', className: 'cursor-default opacity-60' })}>{t('requests.answer.now')}</Button>
      </form>
    </Step>
  )
}
