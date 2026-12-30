/** The way from the reason of a judge to what it is about: the call, the message, or the answer with the sentence (EVA-1). */
import { runLinePath } from '../../runs/ways.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import type { Judgement } from '../words.ts'

export function ToPlace({ area, run, at }: { area: string; run: string; at: Judgement['pointsAt'] }) {
  const { t } = useTexts()
  if (at?.event === undefined) return null
  const { call, message } = at
  return (
    <Link to={runLinePath(area, at.run ?? run, at.event)} className="text-label whitespace-nowrap underline underline-offset-2" data-to-place={at.event}>
      {call !== undefined ? t('quality.at.call', { number: call }) : message !== undefined ? t('quality.at.message', { number: message }) : t('quality.at.answer')}
    </Link>
  )
}
