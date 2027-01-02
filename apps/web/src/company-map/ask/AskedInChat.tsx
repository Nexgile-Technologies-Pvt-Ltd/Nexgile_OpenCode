/**
 * A question of the quick chat that the company map answers (USE-10): the same card as on the page Ask, below the words of the person. The chat keeps the id of the question
 * alone. What was asked before this page was loaded is counted again with the numbers of now: the last one at once, the others when somebody wants them.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { CoworkRulesKnown } from '@nexgile/platform-client'
import { AnswerMarkdown } from '../../specs/agent/chat/AnswerMarkdown'
import { SecondaryButton } from '../../pages/page-parts'
import { activeLanguage } from '../../format'
import { AskedAnswer } from './AskedAnswer'
import { askBookFor } from './ask-books'
import { saidOf } from './ask-words'

export default function AskedInChat({ orgId, slug, userId, question, asked: { id, follows }, kept, rules, isNew, isLast, onAsk }: {
  orgId: string
  slug: string
  userId: string
  question: string
  asked: { id: string; follows: string | null }
  /** The answer in words, where the chat went on from it (`go-on.ts`): it stands here until it is counted again. */
  kept: string
  /** What the rules for messages did in this chat: the words may hold signs in the place of what they hid. */
  rules?: Pick<CoworkRulesKnown, 'key' | 'through'>
  /** It was not asked before. */
  isNew: boolean
  isLast: boolean
  /** Asks something else that fits, as the next question of the chat. */
  onAsk(question: string, follows: string | null): void
}) {
  const { t } = useTranslation()
  const book = askBookFor(userId, orgId)
  const all = useSyncExternalStore(book.subscribe, book.snapshot)
  const one = all.get(id)
  const isThere = one !== undefined
  useEffect(() => {
    if (isThere || !(isNew || isLast)) return
    if (isNew) book.ask(question, { id, follows, rules })
    else book.open(id, question)
  }, [book, id, follows, question, rules, isNew, isLast, isThere])
  const box = useRef<HTMLDivElement>(null)
  const state = one?.state
  /** It was here already when somebody came to the chat: no news. */
  const [isOld] = useState(() => all.get(id)?.state === 'done')
  const [before] = useState(() => [...all.values()].flatMap((other) => (other.id !== id && other.state === 'asking' ? [other.id] : [])))
  const stillAsked = before.filter((other) => all.get(other)?.state === 'asking').length
  // the answer comes later than the turn of the chat, and is higher than what stood there. So does one above it that was still being counted when this was asked
  useEffect(() => { if (isLast && state !== undefined) box.current?.scrollIntoView({ block: 'nearest' }) }, [isLast, state, stillAsked])
  if (!one) return isNew || isLast ? null : (
    <>
      {kept && <div className="min-w-0 overflow-x-auto [overflow-wrap:anywhere]" data-answer-kept=""><AnswerMarkdown text={kept} citations={[]} place={null} /></div>}
      <SecondaryButton className="self-start" onClick={() => book.open(id, question)} data-count-again="">{t('companyMap.ask.countAgain')}</SecondaryButton>
    </>
  )
  return <div ref={box} className="min-w-0 scroll-my-4" data-asked-in-chat="">
    {/* the chat itself says nothing of it: the answer comes after its turn */}
    <p role="status" className="sr-only" data-answer-read="">{isLast && !isOld && one.answer && one.state === 'done' ? saidOf(one.answer, t, activeLanguage()) : ''}</p>
    <AskedAnswer book={book} asked={one} place={{ orgId, slug, goOn: null, inCowork: null }} onAsk={onAsk} hasQuestion={false} />
  </div>
}
