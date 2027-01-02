/** Above what waits for somebody: the day by which a letter, or whoever talks with the agent, wants something in the same matter. Nobody who has forty others to decide learns of it in another way (docs/agents/promises.md). */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { dayOf, fullDayIn } from '../../ui/time.ts'
import type { Times } from '../../runs/times.ts'
import type { Approval } from '../words.ts'
import { InFile } from './InFile.tsx'

export interface WantedByProps {
  wanted: NonNullable<Approval['wanted']>
  /** What is asked here may wait until then, or goes out then. */
  until: string
  goesOut?: boolean
  times: Times
  /** The files that the notices above this one show already. */
  above?: readonly (string | null)[]
}

export function WantedBy({ wanted: { what, day, isOver, inTalk, isLast, file }, until, goesOut = false, times, above = [] }: WantedByProps) {
  const { t, language } = useTexts()
  return (
    <Notice kind={isOver ? 'bad' : 'info'} title={t(`inbox.far.wanted.${what}`, { day: fullDayIn(language, day) })} data-wanted={day}>
      <p>
        {t(`inbox.far.wanted.${inTalk ? 'talk' : 'letter'}${isLast ? '.last' : ''}`)} {t(isOver ? 'inbox.far.wanted.over' : 'inbox.far.wanted.open')}
        {!isOver && dayOf(Date.parse(until), times.timeZone) > day && ` ${t(goesOut ? 'inbox.far.wanted.goes' : 'inbox.far.wanted.later', { until: times.moment(until) })}`}
      </p>
      <InFile file={file} isAbove={above.includes(file)} />
    </Notice>
  )
}
