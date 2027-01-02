/** Below a whole answer: take it along, and say whether it was good, with one line why. The thumb belongs to the run that has made the answer (docs/agents/quality.md). */
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { serverNow } from '@nexgile/ui/server-clock'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { isHere } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Waiting } from '../../ui/Page.tsx'
import { type Wrong, WrongChoice } from '../../ui/WrongChoice.tsx'
import { type AnswerMessage, type Talk, textOf } from '../talk.ts'
import { answerReader } from './LaterAnswerText.tsx'
import type { TalkPlace } from './Card.tsx'

const LONGEST_WHY = 2000
const AGAIN_MS = 3000
const SMALL = 'min-h-8 shrink-0 border-transparent bg-transparent px-2 text-secondary'

export interface AnswerButtonsProps {
  place: TalkPlace
  answer: AnswerMessage
  talk: Talk
}

export function AnswerButtons({ place, answer, talk }: AnswerButtonsProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, voice } = useConsole()
  /** The line below the thumbs is there. `person`: the person has asked for it, and goes on to write in it. */
  const [asksWhy, setAsksWhy] = useState<'no' | 'thumb' | 'person'>('no')
  const why = useRef<HTMLSpanElement>(null)
  const [state, setState] = useState<{ wanted: Mark; failure: ApiError | Lost | null } | null>(null)
  /** When this answer was read last because nobody knew what holds. */
  const [at, setAt] = useState<number | null>(null)
  const [isCopied, setCopied] = useState<boolean | null>(null)
  const isBusy = useRef(false)
  const text = textOf(answer)
  const mark: Mark = answer.mark ?? null
  const mayMark = isHere({ feature: 'quality' }, place.area) && answer.mark !== undefined
  const failure = state?.failure ?? null

  const done = (wanted: Mark): void => {
    setState(null)
    setAsksWhy(wanted === null ? 'no' : 'thumb')
    talk.marked(answer.run, wanted)
    voice.say(t(wanted === null ? 'chat.mark.gone' : wanted === 'good' ? 'chat.mark.good.said' : 'chat.mark.bad.said'))
  }
  // no answer came: the conversation says whether it was done after all, as soon as it can be read again
  const isUnsure = failure instanceof Lost && !isHeard(at, failure.since)
  useEffect(() => {
    if (!isUnsure) return
    const look = async (): Promise<void> => {
      if (await talk.look(answer.turn)) setAt(serverNow())
    }
    void look()
    const timer = setInterval(() => void look(), AGAIN_MS)
    return () => clearInterval(timer)
  }, [isUnsure])
  const wasDone = state !== null && failure instanceof Lost && isHeard(at, failure.since) && mark === state.wanted
  useEffect(() => {
    if (wasDone) done(state.wanted)
  }, [wasDone])
  const send = async (wanted: Mark): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setState({ wanted, failure: null })
    const params = { area: place.area.id, run: answer.run }
    try {
      await (wanted === null ? client('quality.unmark', { params }) : client('quality.mark', { params, body: { good: wanted === 'good' } }))
      done(wanted)
    } catch (error) {
      setState({ wanted, failure: failureOf(error) })
    } finally {
      isBusy.current = false
    }
  }
  const copy = async (): Promise<void> => {
    // a page that came without encryption has no clipboard at all
    const isDone = await answerReader().then(({ takenAlong }) => takenAlong(texts, answer), () => textOf(answer)).then((words) => navigator.clipboard?.writeText(outOfItsPlace(words))).then(() => navigator.clipboard !== undefined, () => false)
    setCopied(isDone)
    voice.say(t(isDone ? 'chat.copied' : 'chat.notCopied'))
  }
  if (text === '' && !mayMark) return null
  return (
    <div className="space-y-2 print:hidden">
      <div className="-ms-2 flex flex-wrap items-center gap-1">
        {text !== '' && (
          <Button title={t('chat.copy')} aria-label={t('chat.copy')} onClick={() => void copy()} className={SMALL}>
            <Icon name={isCopied === true ? 'check' : 'copy'} />
          </Button>
        )}
        {mayMark && (
          <div role="group" aria-label={t('chat.mark')} className="flex gap-1">
            {(['good', 'bad'] as const).map((one) => (
              <Button key={one} title={t(`chat.mark.${one}`)} aria-label={t(`chat.mark.${one}`)} aria-pressed={mark === one} onClick={() => void send(mark === one ? null : one)} className={`${SMALL} ${mark === one ? 'bg-accent-tint! text-accent!' : ''}`}>
                <Icon name="thumb" className={one === 'good' ? '' : 'rotate-180'} />
              </Button>
            ))}
          </div>
        )}
        {mark !== null && mayMark && (
          <span ref={why} className="contents">
            <Button aria-expanded={asksWhy !== 'no'} onClick={() => setAsksWhy(asksWhy === 'no' ? 'person' : 'no')} className={SMALL}>
              {t('chat.mark.why.open')}
            </Button>
          </span>
        )}
        {isCopied !== null && <span className="text-label text-secondary">{t(isCopied ? 'chat.copied' : 'chat.notCopied')}</span>}
      </div>
      {mark !== null && asksWhy !== 'no' && mayMark && (
        <WhyLine
          key={mark}
          area={place.area.id}
          run={answer.run}
          mark={mark}
          ofTables={answer.parts.some((part) => part.kind === 'tool' && part.ofTables)}
          isFirst={asksWhy === 'person'}
          onClose={() => {
            why.current?.querySelector('button')?.focus()
            setAsksWhy('no')
          }}
        />
      )}
      <div role="alert" className="empty:hidden">
        {failure instanceof Lost && <NoAnswer text="chat.mark.unsure" at={at} lost={failure} />}
        {failure instanceof ApiError && <ErrorWords error={failure} />}
      </div>
    </div>
  )
}

type Mark = 'good' | 'bad' | null

/** One line why, and what was wrong about an answer out of tables. The thumb counts already without it. */
function WhyLine({ area, run, mark, ofTables, isFirst, onClose }: { area: string; run: string; mark: 'good' | 'bad'; /** It has asked tables of the business map. */ ofTables: boolean; /** The keyboard goes there. */ isFirst: boolean; onClose(): void }) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const { data, at, refresh, error: cannotRead, isLost } = useAnswer('quality.run', { params: { area, run } })
  const mine = data?.marks.find(({ isMine }) => isMine)
  const [text, setText] = useState<string | null>(null)
  /** What was chosen here. Undefined: nothing yet, so what was said before holds. */
  const [chosen, setChosen] = useState<Wrong | null | undefined>(undefined)
  const [state, setState] = useState<'idle' | 'sends' | ApiError | Lost>('idle')
  const before = mine?.good === (mark === 'good') ? mine : undefined
  const known = before?.why ?? ''
  const written = (text ?? known).trim()
  const mayName = mark === 'bad' && ofTables
  const wrong = mayName ? (chosen === undefined ? (before?.wrong ?? null) : chosen) : null
  const done = (): void => {
    voice.say(t('chat.mark.why.said'))
    onClose()
  }
  /** What the last press has sent. Whoever writes on after a lost answer, or goes back to the words from before, has not said anything yet. */
  const sent = useRef<{ why: string; wrong: Wrong | null } | null>(null)
  const isAsSent = ({ why, wrong }: { why: string; wrong: Wrong | null }): boolean => why === sent.current?.why && wrong === sent.current.wrong
  const wasDone = state instanceof Lost && isHeard(at, state.since) && isAsSent({ why: written, wrong }) && isAsSent({ why: known, wrong: before?.wrong ?? null })
  useEffect(() => {
    if (wasDone) done()
  }, [wasDone])
  if (cannotRead) return <ErrorWords error={cannotRead} />
  if (!data) return <Waiting isLost={isLost} />
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (state === 'sends') return
    sent.current = { why: written, wrong }
    setState('sends')
    try {
      await client('quality.mark', { params: { area, run }, body: { good: mark === 'good', ...(wrong !== null && { wrong }), ...(written !== '' && { why: written }) } })
      void refresh()
      done()
    } catch (error) {
      setState(failureOf(error))
      void refresh()
    }
  }
  return (
    <form onSubmit={(event) => void save(event)} className="max-w-xl space-y-2 rounded-lg border border-subtle bg-sunken px-3 py-2">
      {mayName && <WrongChoice value={wrong} onChange={setChosen} isBusy={state === 'sends'} />}
      <label className="block text-label">
        <span className="mb-1 block font-medium">{t(mark === 'good' ? 'chat.mark.why.good' : mayName ? 'chat.mark.why.wrong' : 'chat.mark.why.bad')}</span>
        <input autoFocus={isFirst} value={text ?? known} maxLength={LONGEST_WHY} autoComplete="off" onChange={(event) => setText(event.target.value)} className={FIELD} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={state === 'sends'}>
          {t('chat.mark.why.save')}
        </Button>
        <Button onClick={onClose} className="border-transparent bg-transparent">
          {t('chat.mark.why.leave')}
        </Button>
      </div>
      <div role="alert" className="empty:hidden">
        {state instanceof Lost && <NoAnswer text="chat.mark.unsure" at={at} lost={state} />}
        {state instanceof ApiError && <ErrorWords error={state} />}
      </div>
    </form>
  )
}
