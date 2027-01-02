/**
 * On Monday somebody writes that the lamp came broken, and on Tuesday another agent reminds them to pay for it. Whoever decides reads that their letter
 * still waits for an answer, where it lies, and what this wants from them (docs/agents/letters-that-wait.md).
 */
import { useId } from 'react'
import type { Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

export function LetterWaits({ area, waits: { wants, letters, more }, isOpen, times }: { area: string; waits: NonNullable<Approval['letterWaits']>; isOpen: boolean; times: Times }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <Notice title={t('inbox.far.waits')}>
      {letters.map(({ writtenAt, stands, by, run }, at) => (
        <p key={at} className="break-words">
          <span id={`${id}-${at}`}>{t(`inbox.far.waits.${by}`, { at: times.moment(writtenAt) })}</span> {run === null ? t('inbox.far.waits.hidden') : t(`inbox.far.waits.${stands}`, { workflow: visible(run.workflowTitle) })}
          {run !== null && <> <Link to={areaPath(area, 'runs', run.id)} aria-describedby={`${id}-${at}`} className="font-medium underline underline-offset-2">{t('inbox.far.alike.run')}</Link></>}
        </p>
      ))}
      {more > 0 && <p>{t('inbox.far.waits.more', { count: more })}</p>}
      {wants.length === 0 && <p>{t('inbox.far.waits.always')}</p>}
      {wants.map(({ what, sentence }) => (
        <div key={what}>
          <p>{t(`inbox.far.waits.${what}`)}</p>
          {sentence !== null && <blockquote className="my-1 border-s-2 border-strong ps-3 break-words"><bdi>{visible(sentence)}</bdi></blockquote>}
        </div>
      ))}
      {isOpen && <p>{t('inbox.far.waits.yes')}</p>}
    </Notice>
  )
}
