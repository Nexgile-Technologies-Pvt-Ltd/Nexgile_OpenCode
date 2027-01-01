/**
 * What can be done with an answer in a chat (WIS-5, docs/cloud/data-questions.md): keep it as a page, have it asked by the clock, and ask it again. Ask (USE-10) has the
 * first of them. An answer over several sources (ACR-3) says how it was worked out. With the company map each of them can be called wrong (DRF-5).
 */
import { useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, ExternalLink, FileChartColumn, ListOrdered, RotateCw } from 'lucide-react'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { ANSWER_BUTTON, ANSWER_BUTTON_STRONG } from '@nexgile/ui/data-answer'
import type { DataPage, MapWrongAbout } from '@nexgile/platform-client'
import type { HostDatabases } from '@/host/types'
import { formatDateTime } from '../../format'
import { sessionStore } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { useStep } from '../use-step'
import type { DataPlace } from './DataPanel'
import { askedOf, keptPagesPath, pageIdOf, placeWords, whenWords } from './kept'
import { NoNumber, Refusal } from './kept-parts'
import { ScheduleDialog } from './ScheduleDialog'
import { ThisIsWrong } from './this-is-wrong'

const TITLE_CHARS = 120

type Props = ComponentProps<HostDatabases['AnswerActions']> & {
  /** `workspaceId` null: it was asked without a workspace. */
  place: Omit<DataPlace, 'workspaceId'> & { workspaceId: string | null }
  /** Only to keep it, with these words on the button: its page has the clock, and is asked again when it is opened. */
  onlyKeep?: string
  /** Where how it was worked out opens below the answer, and not beside it. */
  isWorkedOutOpen?: boolean
  /** Which answer it is for whoever calls it wrong, when it is not a question of a chat, and how a note about its source is written instead. */
  wrong?: { about: MapWrongAbout; note: ComponentProps<typeof ThisIsWrong>['note'] }
}
/** An answer over several sources stands on its own question, and one of a source on the one that was asked there. */
const aboutOf = ({ across, asked }: AnswerCard): MapWrongAbout | null => (across ? { kind: 'across', id: across.id } : asked != null ? { kind: 'question', id: asked } : null)

export default function AnswerActions({ place, card, first, onCard, chat, onKept, onWorkedOut, onlyKeep, isWorkedOutOpen, wrong }: Props) {
  const { t } = useTranslation()
  const { client, orgId, slug, workspaceId } = place
  // beside Ask, the line to ask is the strong one
  const strong = onlyKeep ? ANSWER_BUTTON : ANSWER_BUTTON_STRONG
  const userId = sessionStore.snapshot().session?.user.id ?? ''
  const { busy, error, run, clear } = useStep()
  const [doing, setDoing] = useState<'keep' | 'again'>('keep')
  const [kept, setKept] = useState<DataPage | null>(null)
  const [isMade, setMade] = useState(false)
  const [isOrdering, setOrdering] = useState(false)
  const [ordered, setOrdered] = useState<string | null>(null)
  const [wasAsked, setWasAsked] = useState<string | null>(null)
  const asked = askedOf(card)
  const about = wrong?.about ?? aboutOf(card)
  const isWrong = about && <ThisIsWrong place={{ client, orgId, slug }} about={about} card={card} note={wrong?.note ?? null} />
  if (asked === null) {
    const across = card.across?.id
    if (across === undefined || !onWorkedOut) return isWrong
    return (
      <>
        <button type="button" className={ANSWER_BUTTON} aria-expanded={isWorkedOutOpen} onClick={() => onWorkedOut(across)} data-worked-out-of={across}><ListOrdered aria-hidden="true" />{t('web.data.plan.title')}</button>
        {isWrong}
      </>
    )
  }
  // one answer in a chat is one page of a person, also when it was asked again before it was kept
  const id = pageIdOf(first.asked ?? asked.asked, userId)
  const page = kept?.id === id ? kept : null
  const schedule = page?.mySchedules.find((one) => one.id === ordered) ?? null

  const keep = async (): Promise<DataPage> => {
    let made = page
    if (!made) {
      const answer = await client.call('data.keepPage', { params: { orgId }, body: { ...asked, id, title: titleOf(card), workspaceId, sessionId: chat } })
      if (!answer.page) throw new NoNumber(answer.no!)
      made = answer.page
      setKept(made)
    }
    if (onKept && !(page && isMade)) {
      try {
        await onKept({ id: made.id, title: made.title })
        setMade(true)
      } catch {
        // a workspace that is asleep or full makes no creation: the page is there all the same, and its link stands here
      }
    }
    return made
  }
  const step = (what: 'keep' | 'again', act: () => Promise<unknown>) => {
    setDoing(what)
    setWasAsked(null)
    run(act)
  }
  const again = () => step('again', async () => {
    const answer = await client.call('data.askAgain', { params: { orgId }, body: asked })
    if (!answer.card) throw new NoNumber(answer.no!)
    setWasAsked(answer.card.askedAt)
    onCard(answer.card)
  })
  const isNumber = card.kind !== 'nothing'
  return (
    <>
      {isNumber && (page
        ? <ShellLink href={keptPagesPath(slug, page.id)} className={`${strong} no-underline`} data-open-page=""><ExternalLink aria-hidden="true" />{t('web.data.answer.open')}</ShellLink>
        : <button type="button" className={strong} disabled={busy} onClick={() => step('keep', keep)} data-keep-page=""><FileChartColumn aria-hidden="true" />{busy && doing === 'keep' ? t('web.data.answer.keeping') : onlyKeep ?? t('web.data.answer.keep')}</button>)}
      {isNumber && !onlyKeep && <button type="button" className={ANSWER_BUTTON} disabled={busy} aria-haspopup="dialog" onClick={() => { clear(); setOrdering(true) }} data-each-monday=""><CalendarClock aria-hidden="true" />{t('web.data.answer.eachMonday')}</button>}
      {!onlyKeep && <button type="button" className={ANSWER_BUTTON} disabled={busy} onClick={again} data-ask-again=""><RotateCw aria-hidden="true" className={busy && doing === 'again' ? 'motion-safe:animate-spin' : ''} />{t(busy && doing === 'again' ? 'web.data.answer.asking' : 'web.data.answer.again')}</button>}
      {isWrong}
      <div role="status" className="order-last basis-full text-label-sm text-secondary empty:hidden" data-answer-said="">
        {busy ? t(doing === 'keep' ? 'web.data.answer.keepingAbout' : 'web.data.answer.askingAbout')
          : schedule ? t('web.data.answer.ordered', { when: whenWords(schedule, t), where: placeWords(schedule, t) })
            : page && error === null ? t(isMade ? 'web.data.answer.keptMade' : 'web.data.answer.kept')
              : wasAsked !== null && wasAsked === card.askedAt ? t('web.data.answer.askedAgain', { time: formatDateTime(wasAsked) }) : null}
      </div>
      {error !== null && <div className="order-last basis-full"><Refusal error={error} /></div>}
      {isOrdering && (
        <ScheduleDialog
          place={place} before={null} isKept={page !== null} keep={keep} onClose={() => setOrdering(false)}
          onSaved={(saved, scheduleId) => { setKept(saved); setOrdered(scheduleId); setOrdering(false) }}
        />
      )}
    </>
  )
}

/** The question, on one line and as short as a title is. */
export function titleOf({ question }: Pick<AnswerCard, 'question'>): string {
  const line = question.replace(/\s+/g, ' ').trim()
  return line.length <= TITLE_CHARS ? line : `${line.slice(0, TITLE_CHARS - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}
