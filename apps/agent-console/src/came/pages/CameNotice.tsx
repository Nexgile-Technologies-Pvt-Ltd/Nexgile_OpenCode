/** Above the buttons of a yes, and above the form of a question: something else came for this case since the run began, and the run goes on with what it has. */
import type { Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { type CameAgain, whence } from '../words.ts'
import { Different } from './Different.tsx'

export interface CameNoticeProps {
  area: string
  came: CameAgain
  /** Whoever reads this is asked for a yes, and not for an answer. */
  isForYes: boolean
  /** They may open the run, where all of it stands. */
  mayOpen: boolean
  times: Times
}

export function CameNotice({ area, came: { came, run, last, fields }, isForYes, mayOpen, times }: CameNoticeProps) {
  const texts = useTexts()
  const { t } = texts
  return (
    <div data-came-again={came} className="space-y-2">
      <Notice title={t('came.another', { count: came })}>
        <p className="break-words">{came === 1 ? whence(texts, last, times) : t('came.last', { whence: whence(texts, last, times) })}</p>
        <p className="mt-1">{t(isForYes ? 'came.goesOn.yes' : 'came.goesOn')}</p>
        {last.waits && <p className="mt-1">{t(isForYes ? 'came.waits.yes' : 'came.waits')}</p>}
        {came > 1 && mayOpen && (
          <p className="mt-1">
            <Link to={areaPath(area, 'runs', run)} className="font-medium underline underline-offset-2">
              {t('came.all')}
            </Link>
          </p>
        )}
      </Notice>
      <Different came={last} fields={fields} times={times} />
    </div>
  )
}
