/** KNW-6: a meeting that waits for the reader's word: who from outside was in it, and yes or no. A yes says that everybody in it knows. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react'
import type { ArrivingMeeting, ArrivingMeetingAnswer } from '@nexgile/platform-client'
import { formatDateTimeRange, formatList } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { nameProps } from '../../../shell/display'
import { SpecsProblemNotice } from '../../components/parts'
import type { SpecsProblem } from '../../specs-errors'
import { KnowsBox } from './ChooseMeetingsDialog'
import { arrivalsProblem, isOutside, outsideWords } from './model'

export function WaitingMeeting({ meeting, place, mayAdd, isOn, onAnswer }: {
  meeting: ArrivingMeeting
  /** The name of the place it was at. */
  place: string
  mayAdd: boolean
  /** False while the switch is off: it can only be left out. */
  isOn: boolean
  onAnswer(answer: ArrivingMeetingAnswer): Promise<void>
}) {
  const { t } = useTranslation()
  const id = useId()
  const [knows, setKnows] = useState(false)
  const [isPrivate, setIsPrivate] = useState(meeting.isPrivate || !mayAdd)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState<'take' | 'leave' | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const outside = isOutside(meeting)
  const who = outsideWords(meeting, place, formatList)

  async function answer(which: 'take' | 'leave') {
    if (running.current) return
    if (which === 'take' && !knows) {
      setMissing(true)
      document.getElementById(`${id}-knows`)?.focus()
      return
    }
    running.current = true
    setBusy(which)
    setProblem(null)
    try {
      await onAnswer(which === 'leave' ? { answer: 'leave' } : { answer: 'take', everyoneKnows: true, isPrivate, ...(outside ? { outsideKnow: true } : {}) })
    } catch (error) {
      setProblem(arrivalsProblem(error))
    } finally {
      setBusy(null)
      running.current = false
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-3 p-4" aria-labelledby={`${id}-name`} data-arrivals-waiting={meeting.id} data-arrivals-state={meeting.state}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 id={`${id}-name`} className="min-w-0 text-label font-medium wrap-anywhere" {...nameProps(meeting.name)} />
        <p className="text-label-sm text-foreground/70 wrap-anywhere">{formatDateTimeRange(meeting.startedAt, meeting.endedAt)} · {place}</p>
      </div>
      {who && (
        <p className="flex min-w-0 items-start gap-2 text-label-sm" data-arrivals-who="">
          <Users aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/70" />
          <span className="min-w-0 wrap-anywhere">{t(who.key, who.values)}</span>
        </p>
      )}
      {isOn && (
        <div role="group" aria-labelledby={`${id}-name`}>
          <KnowsBox
            id={`${id}-knows`}
            checked={knows}
            busy={busy !== null}
            label={t(outside ? 'specs.knowledge.arrivals.waiting.knowsOutside' : 'specs.knowledge.arrivals.waiting.knows')}
            error={missing && !knows ? t('specs.knowledge.arrivals.knowsFirst') : null}
            onChange={setKnows}
            data-arrivals-knows=""
          />
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        {isOn && (
          <PrimaryButton className="!px-3 !text-label-sm" disabled={busy !== null} aria-label={busy === 'take' ? undefined : t('specs.knowledge.arrivals.waiting.takeOf', { name: meeting.name })} onClick={() => void answer('take')} data-arrivals-take="">
            {t(busy === 'take' ? 'specs.knowledge.arrivals.waiting.busy' : 'specs.knowledge.arrivals.waiting.take')}
          </PrimaryButton>
        )}
        <SecondaryButton className="!px-3 !text-label-sm" disabled={busy !== null} aria-label={busy === 'leave' ? undefined : t('specs.knowledge.arrivals.waiting.leaveOf', { name: meeting.name })} onClick={() => void answer('leave')} data-arrivals-leave="">
          {t(busy === 'leave' ? 'specs.knowledge.arrivals.waiting.busy' : 'specs.knowledge.arrivals.waiting.leave')}
        </SecondaryButton>
        {isOn && (mayAdd ? (
          <label className="flex items-center gap-2 text-label-sm pointer-coarse:min-h-11">
            <input type="checkbox" className="size-4 shrink-0 accent-[var(--accent-solid)]" checked={isPrivate} disabled={busy !== null} aria-describedby={`${id}-name`} onChange={(event) => setIsPrivate(event.target.checked)} data-arrivals-private="" />
            {t('specs.knowledge.arrivals.waiting.onlyMe')}
          </label>
        ) : <span className="text-label-sm text-foreground/70">{t('specs.knowledge.arrivals.whom.onlyYou')}</span>)}
      </div>
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}
