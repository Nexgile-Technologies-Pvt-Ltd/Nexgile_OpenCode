/**
 * "Was that right?" below an answer out of the tables (DAT-6, docs/agents/questions.md). Right: the question and its query wait in the business map for an
 * approval, and later questions like it follow them. Not right: what was wrong goes to whoever answers for the number or the table.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, X } from 'lucide-react'
import { STUDIO_ANSWER_LIMITS, STUDIO_NOT_RIGHT, type StudioAnswerMark, type StudioNotRight } from '@nexgile/platform-client'
import { formatList } from '../../../format'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { FOCUS, LINK, SaidHere } from '../../changes/parts'
import { FIELD, LABEL } from '../../judges/parts'
import { isGroup, isText, keepUnsent, unsentOf } from '../../unsent'
import { Refused } from '../parts'
import { useMarkDesk, type AnswerPlace, type MarkDesk } from './mark-desk'

export interface WasItRightProps {
  of: AnswerPlace
  /** The message that was answered. */
  question: string
  /** The message says all that somebody has to know to answer it: it is the first one, and one table was asked for it. */
  saysAll: boolean
  /** The numbers that the query uses, or its tables when it uses none, and the tables themselves, by their names. */
  numbers: string
  tables: string
  /** `card`: at the side of the page, with its title and what comes of an answer. `line`: below the answer itself. */
  look: 'card' | 'line'
}

type Open = 'right' | 'wrong' | null
interface Typed { question?: string; what?: string; words?: string }
const isTyped = (kept: unknown): kept is Typed => isGroup(kept) && Object.values(kept).every(isText)
const isWhat = (what: string | undefined): what is StudioNotRight => STUDIO_NOT_RIGHT.includes(what as StudioNotRight)
const CHOSEN = '!border-accent !bg-accent-tint !text-accent'

export function WasItRight({ of, question, saysAll, numbers, tables, look }: WasItRightProps) {
  const { t } = useTranslation()
  const id = useId()
  const desk = useMarkDesk()
  const [open, setOpen] = useState<Open>(null)
  const right = useRef<HTMLButtonElement>(null)
  const wrong = useRef<HTMLButtonElement>(null)
  const at = `${look} ${of.tryId} ${of.read}`
  if (!desk) return null
  const marks = (desk.marks ?? []).filter(({ tryId, read }) => tryId === of.tryId && read === of.read)
  const mine = marks.find((mark) => mark.mine) ?? null
  const others = marks.filter((mark) => !mark.mine)
  if (!desk.mayEdit && others.length === 0) return null
  const isBusy = desk.busy === at
  const close = (from: Exclude<Open, null>) => {
    setOpen(null)
    requestAnimationFrame(() => (from === 'right' ? right : wrong).current?.focus())
  }
  const press = async (which: Exclude<Open, null>) => {
    if (desk.busy !== null) return
    if (which === 'wrong' || !saysAll) return setOpen(open === which ? null : which)
    setOpen(null)
    if (!mine?.right) await desk.say(at, of, { right: true })
  }
  const send = async (what: Parameters<MarkDesk['say']>[2]) => {
    if (await desk.say(at, of, what)) {
      keepUnsent(placeOf(desk, of), null)
      close(what.right ? 'right' : 'wrong')
    }
  }
  const back = async () => {
    if (desk.busy === null && (await desk.takeBack(at, of))) right.current?.focus()
  }
  const button = (isPressed: boolean, isFirst: boolean) => `${isFirst ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} min-h-8 gap-1.5 !px-3 !py-1 ${isPressed ? CHOSEN : ''}`
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 text-label-sm" data-was-it-right={look} data-mark={mine ? (mine.right ? 'right' : 'wrong') : 'none'}>
      <div className={look === 'card' ? 'flex min-w-0 flex-col gap-2' : 'flex min-w-0 flex-wrap items-center gap-2'}>
        {look === 'card'
          ? <h2 id={`${id}-title`} className="text-label font-semibold">{t('studio.try.right.title')}</h2>
          : <span id={`${id}-title`} className="text-secondary">{t('studio.try.right.title')}</span>}
        {desk.mayEdit && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              ref={right} type="button" aria-pressed={mine?.right === true} aria-expanded={saysAll ? undefined : open === 'right'} aria-busy={isBusy || undefined} onClick={() => void press('right')}
              className={button(mine?.right === true, look === 'card' && !mine)} data-say-right=""
            >
              <Check aria-hidden="true" className="size-4 shrink-0" />{t('studio.try.right.yes')}
            </button>
            <button
              ref={wrong} type="button" aria-pressed={mine?.right === false} aria-expanded={open === 'wrong'} aria-busy={isBusy || undefined} onClick={() => void press('wrong')}
              className={button(mine?.right === false, false)} data-say-wrong=""
            >
              {mine?.right === false && <X aria-hidden="true" className="size-4 shrink-0" />}{t('studio.try.right.no')}
            </button>
            {mine && <button type="button" onClick={() => void back()} className={`${LINK} min-h-6`} data-take-back="">{t('studio.try.right.takeBack')}</button>}
          </div>
        )}
      </div>
      {open !== null && desk.mayEdit && (
        <Form key={open} which={open} place={placeOf(desk, of)} question={question} numbers={numbers} tables={tables} isBusy={isBusy} onSend={(what) => void send(what)} onClose={() => close(open)} />
      )}
      {desk.refused?.at === at && <Refused error={desk.refused.error} />}
      <SaidHere isResult>{mine && <Said mark={mine} desk={desk} />}</SaidHere>
      {others.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-1">{others.map((mark) => <li key={mark.id}><Said mark={mark} desk={desk} /></li>)}</ul>}
      {look === 'card' && !mine && desk.mayEdit && open === null && <p className="text-secondary">{t('studio.try.right.about')}</p>}
    </div>
  )
}

const placeOf = ({ projectId }: Pick<MarkDesk, 'projectId'>, { tryId, read }: AnswerPlace): string => `try.mark.${projectId}.${tryId}.${read.slice(0, 200)}`

interface FormProps {
  which: 'right' | 'wrong'
  place: string
  question: string
  numbers: string
  tables: string
  isBusy: boolean
  onSend(what: Parameters<MarkDesk['say']>[2]): void
  onClose(): void
}

function Form({ which, place, question, numbers, tables, isBusy, onSend, onClose }: FormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<Typed>(() => unsentOf(place, isTyped) ?? {})
  const [isMissing, setMissing] = useState(false)
  const first = useRef<HTMLElement | null>(null)
  useEffect(() => first.current?.focus(), [])
  const type = (next: Typed) => {
    const whole = { ...typed, ...next }
    keepUnsent(place, whole)
    setTyped(whole)
    setMissing(false)
  }
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.stopPropagation()
    onClose()
  }
  const { what, words = '' } = typed
  const says = typed.question ?? startOf(question.replace(/\s+/g, ' ').trim(), STUDIO_ANSWER_LIMITS.question)
  const send = () => {
    if (isBusy) return
    if (which === 'right' ? says.trim() !== '' : isWhat(what)) return onSend(which === 'right' ? { right: true, question: says.trim() } : { right: false, what: what as StudioNotRight, words: words.trim() })
    setMissing(true)
    first.current?.focus()
  }
  const problem = isMissing ? `${id}-problem` : undefined
  return (
    <form onSubmit={(event) => { event.preventDefault(); send() }} onKeyDown={escape} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken p-3" data-mark-form={which}>
      {which === 'right' ? (
        <>
          <label htmlFor={`${id}-question`} className={LABEL}>{t('studio.try.right.question')}</label>
          <textarea
            id={`${id}-question`} ref={(node) => { first.current = node }} dir="auto" rows={3} maxLength={STUDIO_ANSWER_LIMITS.question} value={says} onChange={(event) => type({ question: event.target.value })}
            aria-invalid={isMissing || undefined} aria-describedby={[`${id}-hint`, problem].filter(Boolean).join(' ')} className={`${FIELD} w-full resize-y py-1.5`} data-mark-question=""
          />
          <p id={`${id}-hint`} className="text-secondary">{t('studio.try.right.questionHint')}</p>
        </>
      ) : (
        <>
          <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={problem}>
            <legend className={`${LABEL} mb-1`}>{t('studio.try.right.what.title')}</legend>
            {STUDIO_NOT_RIGHT.map((one, index) => (
              <label key={one} className="flex min-h-8 min-w-0 items-center gap-2">
                <input
                  ref={(node) => { if (one === what || (index === 0 && !isWhat(what))) first.current = node }} type="radio" name={`${id}-what`} value={one} checked={what === one} onChange={() => type({ what: one })}
                  className={`size-4 shrink-0 accent-[var(--accent-solid)] ${FOCUS}`} data-mark-what={one}
                />
                {t(`studio.try.right.what.${one}`)}
              </label>
            ))}
          </fieldset>
          <label htmlFor={`${id}-words`} className={LABEL}>{t('studio.try.right.words')}</label>
          <textarea id={`${id}-words`} dir="auto" rows={3} maxLength={STUDIO_ANSWER_LIMITS.words} value={words} onChange={(event) => type({ words: event.target.value })} className={`${FIELD} w-full resize-y py-1.5`} data-mark-words="" />
          <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.try.right.goes', { entries: what === 'rows' ? tables : numbers })}</p>
        </>
      )}
      <SaidHere>{isMissing && <p id={`${id}-problem`} className="text-destructive" data-mark-missing="">{t(which === 'right' ? 'studio.try.right.questionMissing' : 'studio.try.right.what.missing')}</p>}</SaidHere>
      <div className="flex min-w-0 flex-wrap gap-2">
        <PrimaryButton type="submit" aria-busy={isBusy || undefined} data-mark-send="">{t(which === 'right' ? 'studio.try.right.keep' : 'studio.try.right.send')}</PrimaryButton>
        <SecondaryButton onClick={onClose} data-mark-cancel="">{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** What somebody said about the answer, and what came of it. */
function Said({ mark, desk }: { mark: StudioAnswerMark; desk: Pick<MarkDesk, 'hrefOf'> }) {
  const { t } = useTranslation()
  const { mine, right, what, words, example, about, goesTo, done } = mark
  const nobody = t('studio.changes.maker.nobody')
  const name = mark.by?.name ?? nobody
  const kind = right ? 'right' : what!
  const link = (entry: { kind: string; id: string; title: string | null }) => <ShellLink key={`${entry.kind}/${entry.id}`} href={desk.hrefOf(entry)} dir="auto" className={LINK} data-open-entry={`${entry.kind}/${entry.id}`}>{entry.title ?? entry.id}</ShellLink>
  return (
    <div className="flex min-w-0 flex-col gap-1" data-said={kind}>
      <p dir="auto" className="wrap-anywhere">{mine ? t(`studio.try.right.mine.${kind}`) : t(`studio.try.right.other.${kind}`, { name })}</p>
      {words !== '' && <blockquote dir="auto" className="border-s-2 border-border ps-2 whitespace-pre-wrap text-secondary wrap-anywhere">{words}</blockquote>}
      {example && <p className="text-secondary wrap-anywhere" data-example-state={example.state ?? 'gone'}>{t(`studio.try.right.example.${example.state === 'draft' || example.state === 'tested' ? 'waits' : (example.state ?? 'gone')}`)} {example.state !== null && link(example)}</p>}
      {!right && done && <p dir="auto" className="text-secondary wrap-anywhere" data-mark-done="">{t('studio.try.right.done', { name: done.by?.name ?? nobody })}</p>}
      {!right && !done && goesTo.length > 0 && <p dir="auto" className="text-secondary wrap-anywhere" data-goes-to="">{t('studio.try.right.wentTo', { people: formatList(goesTo.map((one) => one.name ?? nobody)) })}</p>}
      {!right && about.length > 0 && <p className="flex min-w-0 flex-wrap gap-x-2 text-secondary">{t('studio.try.right.lookAt')} {about.map(link)}</p>}
    </div>
  )
}
