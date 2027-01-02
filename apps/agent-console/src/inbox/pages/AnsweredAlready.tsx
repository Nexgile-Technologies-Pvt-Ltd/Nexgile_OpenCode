/**
 * Somebody of the company has answered the customer already, by hand or with another program. Whoever has to say yes reads that before they do, also when it
 * happened after they were asked: while the page is open, the system is asked once a minute.
 */
import { useAnswer, useTexts } from '../../state/console.tsx'
import type { Times } from '../../runs/times.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { NOW_EVERY_MS } from '../now.ts'
import type { Approval } from '../words.ts'

export interface AnsweredAlreadyProps {
  area: string
  view: Pick<Approval, 'id' | 'state' | 'answered' | 'isAnswer'>
  times: Times
}

export function AnsweredAlready({ area, view: { id, state, answered, isAnswer }, times }: AnsweredAlreadyProps) {
  const { t } = useTexts()
  const isAsked = isAnswer && state === 'open'
  const { data } = useAnswer('approvals.now', { params: { area, approval: id } }, { every: NOW_EVERY_MS, waits: !isAsked })
  const since = (isAsked && data?.answered) || []
  const all = [...since, ...answered]
  const names = new Set(all.map(({ by }) => by))
  const [name] = names
  const isUnknown = data?.answered === null
  return (
    <Said when={JSON.stringify([since, isUnknown])} className="space-y-2 empty:hidden">
      {all.length > 0 && (
        <Notice title={names.size === 1 && name ? t('inbox.far.answered', { who: visible(name) }) : t('inbox.far.answered.somebody')}>
          <ul className="mt-1 space-y-2">
            {all.map(({ by, at, text }, index) => (
              <li key={index}>
                <p className="text-secondary">{names.size > 1 && by !== null ? t('inbox.far.answered.by', { who: visible(by), at: times.moment(at) }) : times.moment(at)}</p>
                {text === '' ? <p>{t('inbox.far.answered.theirs')}</p> : <blockquote className="border-l-2 border-info/40 pl-3 break-words whitespace-pre-wrap">{visible(text)}</blockquote>}
              </li>
            ))}
          </ul>
          <p className="mt-2">{t(since.length > 0 ? 'inbox.far.answered.since' : 'inbox.far.answered.before')}</p>
        </Notice>
      )}
      {isAsked && data !== undefined && since.length === 0 && (
        <p className="text-label text-secondary">{isUnknown ? t('inbox.far.answered.unknown') : t(answered.length > 0 ? 'inbox.far.answered.still' : 'inbox.far.answered.nobody', { at: times.moment(data.at) })}</p>
      )}
    </Said>
  )
}
