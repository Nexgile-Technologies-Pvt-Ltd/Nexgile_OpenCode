/** Beside a later time that somebody chooses for a yes: what in the text says something else by then, or is over. */
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { movedBy, movedText } from '../moved.ts'
import type { Approval } from '../words.ts'

export interface MovedThenProps {
  view: Pick<Approval, 'moving' | 'inputFields'>
  goesAt: string
  times: Times
}

export function MovedThen({ view: { moving, inputFields }, goesAt, times }: MovedThenProps) {
  const texts = useTexts()
  const moved = movedBy(moving, goesAt)
  if (moved.length === 0) return null
  return (
    <>
      <p className="font-semibold">{texts.t('inbox.when.moved')}</p>
      <ul className="list-disc ps-5">
        {moved.map(({ word, on, reads }) => <li key={`${word.path.join('/')} ${word.written ?? ''}`} className="break-words">{movedText(texts, word, { on, reads }, inputFields, times)}</li>)}
      </ul>
    </>
  )
}
