/** A question whose answer is known, written by hand (KBS-5): its words, and the documents in which the answer stands. For a new one and for one that is there. */
import { useId, useRef, useState } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { type KnownQuestion, LONGEST_QUESTION } from '../testing.ts'
import { listOf, type OneBase } from '../words.ts'
import { Refused } from './Refused.tsx'

interface Place {
  document: string
  text: string
}
const NO_PLACE: Place = { document: '', text: '' }
const MOST_PLACES = 50
/** Names that the field offers while somebody writes one. */
const OFFERED = 50

const placesOf = (question: KnownQuestion | null): Place[] => question?.marks.filter(({ isRight }) => isRight).map(({ name, text }) => ({ document: name, text: text ?? '' })) ?? []

/** Whether the question is by now what this person has written. Of the text of a place, the whole part is kept in which it stands. `right`: null when they left the places as they were. */
const isWritten = ({ question, marks }: KnownQuestion, words: string, right: ReadonlyArray<{ document: string; text: string | null }> | null): boolean => {
  const those = marks.filter(({ isRight }) => isRight)
  return question === words && (right === null || (right.length === those.length && right.every(({ document, text }) => those.some((mark) => [mark.name, mark.title].includes(document) && (mark.text === null) === (text === null)))))
}

/** `question`: null for a new one. `refresh` ends once the page shows what is there now. */
export function QuestionDialog({ area, base, question, of, at, refresh }: { area: string; base: OneBase; question: KnownQuestion | null; of?: string; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [words, setWords] = useState('')
  const [places, setPlaces] = useState<Place[]>([NO_PLACE])
  const [wrong, setWrong] = useState<'question' | 'document' | null>(null)
  /** As this person has read it. Once it was not kept, the dialog shows what the others have made of it, and the next press puts this one in its place. */
  const [opened, setOpened] = useState(question)
  const [wasRefused, setRefused] = useState(false)
  const read = wasRefused ? question : opened
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const params = { area, base: base.id }
  // a text that this person may not read cannot be sent back, and without it the whole document would count
  const isLocked = read !== null && read.marks.some(({ isRight, isHidden }) => isRight && isHidden)
  const right = places.map(({ document, text }) => ({ document: document.trim(), text: text.trim() || null })).filter(({ document, text }) => document !== '' || text !== null)
  const before = placesOf(read)
  const hasOtherPlaces = !isLocked && JSON.stringify(right) !== JSON.stringify(before.map(({ document, text }) => ({ document, text: text.trim() || null })))
  const isOther = question !== null && question.changedAt !== opened?.changedAt
  const change = (which: number, more: Partial<Place>): void => setPlaces(places.map((one, index) => (index === which ? { ...one, ...more } : one)))
  return (
    <ReasonDialog
      label={t(question ? 'bases.known.change' : 'bases.known.add')}
      of={of}
      look={question ? 'usual' : 'main'}
      confirmLook="main"
      title={t(question ? 'bases.known.change.title' : 'bases.known.add')}
      confirm={t('bases.known.keep')}
      reasonLabel={null}
      isForm
      onOpen={() => {
        const places = placesOf(question)
        setOpened(question)
        setRefused(false)
        setWords(question?.question ?? '')
        setPlaces(places.length > 0 ? places : [NO_PLACE])
        setWrong(null)
      }}
      isReady={() => {
        const missing = words.trim() === '' ? 'question' : right.some(({ document }) => document === '') ? 'document' : null
        setWrong(missing)
        if (missing) focusOn(() => (missing === 'question' ? box.current?.querySelector('textarea') : box.current?.querySelectorAll<HTMLElement>('[data-place] input')[right.findIndex(({ document }) => document === '')]))
        return missing === null
      }}
      send={() =>
        (read
          ? client('knowledge_bases.set_question', { params: { ...params, question: read.id }, body: { question: words.trim(), ...(hasOtherPlaces && { right }), seen: read.changedAt } })
          : client('knowledge_bases.add_question', { params, body: { question: words.trim(), right } })
        ).then(
          // it closes over the words that were kept. Whoever approves a draft over the ones of before is refused, as if somebody else had been there
          refresh,
          (error: unknown) => {
            setRefused(true)
            throw error
          },
        )
      }
      failed={(failure) => (
        <>
          {failure.error === null && question === null ? <Notice kind="bad">{t('bases.known.unsure')}</Notice> : failure.error?.reason === 'exists' ? <Notice kind="bad">{t('bases.known.exists')}</Notice> : failure.error?.reason !== 'changed' && <Refused failure={failure} />}
          {isOther ? <Changed question={question} /> : failure.error?.reason === 'changed' && <Refused failure={failure} />}
        </>
      )}
      refresh={() => void refresh()}
      at={at}
      hasArrived={() => isOther && isWritten(question, words.trim(), hasOtherPlaces ? right : null)}
      said={() => t('bases.known.kept')}
      onDone={() => {}}
    >
      <div ref={box} className="space-y-4 text-label">
        <label className="block">
          <span className="mb-1 block font-medium">{t('bases.test.question')}</span>
          <textarea rows={2} maxLength={LONGEST_QUESTION} value={words} aria-invalid={wrong === 'question'} aria-describedby={wrong === 'question' ? id : undefined} onChange={(event) => setWords(event.target.value)} className={FIELD} />
        </label>
        {wrong === 'question' && (
          <p id={id} role="alert" className="font-medium text-destructive">
            {t('bases.test.question.missing')}
          </p>
        )}
        {isLocked ? (
          <p className="text-secondary">{t('bases.known.locked')}</p>
        ) : (
          <fieldset className="space-y-3">
            <legend className="mb-1 font-medium">{t('bases.known.places')}</legend>
            <p className="text-secondary">{t('bases.known.places.more')}</p>
            {places.map((place, index) => (
              <PlaceFields key={index} area={area} base={base.id} place={place} number={index + 1} wrongId={wrong === 'document' && place.document.trim() === '' && place.text.trim() !== '' ? `${id}-place` : null} onChange={(more) => change(index, more)} onRemove={places.length === 1 ? null : () => setPlaces(places.filter((_, other) => other !== index))} />
            ))}
            {wrong === 'document' && (
              <p id={`${id}-place`} role="alert" className="font-medium text-destructive">
                {t('bases.known.places.missing')}
              </p>
            )}
            {places.length < MOST_PLACES && (
              <Button
                onClick={() => {
                  setPlaces([...places, NO_PLACE])
                  focusOn(() => box.current?.querySelectorAll<HTMLElement>('[data-place] input')[places.length])
                }}
              >
                {t('bases.known.places.add')}
              </Button>
            )}
          </fieldset>
        )}
      </div>
    </ReasonDialog>
  )
}

/** What the question is by now, before somebody puts their own in its place. */
function Changed({ question: { question, marks } }: { question: KnownQuestion }) {
  const { t, language } = useTexts()
  const names = [...new Set(marks.filter(({ isRight, title }) => isRight && title !== '').map(({ title }) => visible(title)))]
  return (
    <Notice kind="bad" title={t('bases.known.changed')}>
      <p dir="auto" className="wrap-anywhere">
        {visible(question)}
      </p>
      {names.length > 0 && <p className="wrap-anywhere">{t('bases.known.changed.places', { names: listOf(language, names) })}</p>}
    </Notice>
  )
}

function PlaceFields({ area, base, place: { document, text }, number, wrongId, onChange, onRemove }: { area: string; base: string; place: Place; number: number; wrongId: string | null; onChange(more: Partial<Place>): void; onRemove: (() => void) | null }) {
  const { t } = useTexts()
  const id = useId()
  const search = document.trim()
  const { data } = useAnswer('knowledge_bases.documents', { params: { area, base }, query: { limit: OFFERED, ...(search !== '' && { search }) } })
  return (
    <div data-place={number} className="space-y-2 rounded-lg border border-subtle p-3">
      <label className="block">
        <span className="mb-1 block text-secondary">{t('bases.document.column')}</span>
        <input value={document} maxLength={500} list={`${id}-names`} autoComplete="off" aria-invalid={wrongId !== null} aria-describedby={wrongId ?? undefined} onChange={(event) => onChange({ document: event.target.value })} className={FIELD} />
      </label>
      <datalist id={`${id}-names`}>
        {data?.documents.map(({ name, title }) => (
          <option key={name} value={name}>
            {visible(title)}
          </option>
        ))}
      </datalist>
      <label className="block">
        <span className="mb-1 block text-secondary">{t('bases.known.text')}</span>
        <textarea rows={2} maxLength={20_000} value={text} onChange={(event) => onChange({ text: event.target.value })} className={FIELD} />
      </label>
      {onRemove && (
        <Button aria-label={t('bases.known.places.remove', { number })} onClick={onRemove}>
          {t('sending.takeOut')}
        </Button>
      )}
    </div>
  )
}
