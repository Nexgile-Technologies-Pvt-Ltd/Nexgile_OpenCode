/** What in a request was right on the day on which it was written, and is not on the day on which it goes out. */
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { movedText } from '../moved.ts'
import { movedIn } from '../read-first.ts'
import type { Approval } from '../words.ts'

export function MovedDays({ view, times }: { view: Pick<Approval, 'moving' | 'inputFields' | 'agent' | 'goesAt' | 'notNow'>; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  const { moving, inputFields, agent, goesAt, notNow } = view
  const moved = movedIn(moving)
  if (moving === null || moved.length === 0) return null
  const isOver = moved.every(({ says }) => says === 'date' || says === 'moment')
  const isLater = goesAt !== null || notNow !== null
  return (
    <Notice title={t(isOver ? (isLater ? 'inbox.far.moved.past.later' : 'inbox.far.moved.past') : isLater ? 'inbox.far.moved.later' : 'inbox.far.moved')}>
      <ul className="list-disc ps-5">
        {moved.map((word) => <li key={`${word.path.join('/')} ${word.written ?? ''}`} className="break-words">{movedText(texts, word, { on: moving.on, reads: word.reads }, inputFields, times)}</li>)}
      </ul>
      <p>{t(agent === null ? 'inbox.far.worked.step' : 'inbox.far.worked.agent')}</p>
    </Notice>
  )
}
