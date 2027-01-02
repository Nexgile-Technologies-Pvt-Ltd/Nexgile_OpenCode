/**
 * A question that a chat asked the company map on a computer (USE-2), in the chat after it came to the cloud. The chat keeps which question it was and nothing of the answer, so it is counted again
 * with the numbers of now, when the person who asked wants it.
 */
import { useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'
import { AskedAnswer } from './AskedAnswer'
import { askBookFor } from './ask-books'

export default function AskedOnComputer({ orgId, slug, userId, id }: { orgId: string; slug: string; userId: string; id: string }) {
  const { t } = useTranslation()
  const book = askBookFor(userId, orgId)
  /** What somebody went on to, such as one of several meanings, stands in the place of the first. */
  const [shown, setShown] = useState(id)
  const one = useSyncExternalStore(book.subscribe, book.snapshot).get(shown)
  if (one) return <AskedAnswer book={book} asked={one} place={{ orgId, slug, goOn: null, inCowork: null }} onAsk={(question, follows) => setShown(book.ask(question, { follows }))} />
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 text-foreground" data-asked={id} data-asked-not-kept="">
      <p className="text-label text-secondary wrap-anywhere">{t('companyMap.ask.notKept')}</p>
      <SecondaryButton className="self-start" onClick={() => book.open(id)} data-count-again="">{t('companyMap.ask.countAgain')}</SecondaryButton>
    </div>
  )
}
