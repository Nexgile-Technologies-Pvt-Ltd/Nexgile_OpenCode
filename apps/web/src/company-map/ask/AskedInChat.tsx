/**
 * A question of the quick chat that the company map answers (USE-10): the same card as on the page Ask, below the words of the person. The chat keeps the id of the question
 * alone. What was asked before this page was loaded is counted again with the numbers of now: the last one at once, the others when somebody wants them.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { CoworkRulesKnown } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { AskedAnswer } from './AskedAnswer'
import { askBookFor } from './ask-books'

export default function AskedInChat({ orgId, slug, userId, question, asked: { id, follows }, rules, isNew, isLast, onAsk }: {
  orgId: string
  slug: string
  userId: string
  question: string
  asked: { id: string; follows: string | null }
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
  const one = useSyncExternalStore(book.subscribe, book.snapshot).get(id)
  const isThere = one !== undefined
  useEffect(() => {
    if (isThere || !(isNew || isLast)) return
    if (isNew) book.ask(question, { id, follows, rules })
    else book.open(id, question)
  }, [book, id, follows, question, rules, isNew, isLast, isThere])
  const box = useRef<HTMLDivElement>(null)
  const state = one?.state
  // the answer comes later than the turn of the chat, and is higher than what stood there
  useEffect(() => { if (isLast && state !== undefined) box.current?.scrollIntoView({ block: 'nearest' }) }, [isLast, state])
  if (!one) return isNew || isLast ? null : <SecondaryButton className="self-start" onClick={() => book.open(id, question)} data-count-again="">{t('companyMap.ask.countAgain')}</SecondaryButton>
  return <div ref={box} className="min-w-0 scroll-my-4" data-asked-in-chat=""><AskedAnswer book={book} asked={one} place={{ orgId, slug, goOn: null, inCowork: null }} onAsk={onAsk} hasQuestion={false} /></div>
}
