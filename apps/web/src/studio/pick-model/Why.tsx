/** Why this one is proposed: what a model said of the work, that the tests decide as soon as they ran, and how many models are left after each condition. */
import { useTranslation } from 'react-i18next'
import type { StudioModelChoice } from '@nexgile/platform-client'
import type { TaskLevel } from '@nexgile/agent-spec/pick-model'
import { formatNumber, startSentence } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SaidHere } from '../changes/parts'
import { Card } from '../judges/parts'
import { LEVEL_NAMES, mustWords } from './words'

const BY: Readonly<Record<NonNullable<StudioModelChoice['by']>, string>> = { tests: 'studio.pick.why.tests', level: 'studio.pick.why.level', order: 'studio.pick.why.order' }

/** Who said how hard the work is. Without a model the rules say it, and the page says so. */
function WhoSaidIt({ choice: { asked, level }, onAsk, busy }: { choice: StudioModelChoice; onAsk: (() => void) | null; busy: string | null }) {
  const { t } = useTranslation()
  const isOpen = asked?.state === 'waiting' || asked?.state === 'running'
  const byRules = t(LEVEL_NAMES[level.byRules as TaskLevel])
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-asked={asked?.state ?? 'no'}>
      {!asked && <p>{t('studio.pick.asked.no')}</p>}
      <SaidHere>{isOpen && <p>{t('studio.pick.asked.open')}</p>}</SaidHere>
      {asked?.state === 'failed' && <p dir="auto" className="wrap-anywhere">{t('studio.pick.asked.failed')} {asked.message}</p>}
      {asked?.state === 'done' && (
        <>
          <p dir="auto" className="wrap-anywhere">{t('studio.pick.asked.done', { model: asked.model ?? '' })} {asked.reason && startSentence(asked.reason)}</p>
          {level.level !== level.byRules && <p data-other-level="">{t('studio.pick.asked.other', { level: byRules })}</p>}
          {asked.level !== level.level && asked.level !== level.byRules && <p data-one-step="">{t('studio.pick.asked.oneStep')}</p>}
        </>
      )}
      {onAsk && !isOpen && (
        <SecondaryButton onClick={onAsk} disabled={busy !== null} data-ask-model="">{t(asked ? 'studio.pick.asked.again' : 'studio.pick.asked.ask')}</SecondaryButton>
      )}
    </div>
  )
}

export function Why({ choice, onAsk, busy }: { choice: StudioModelChoice; onAsk: (() => void) | null; busy: string | null }) {
  const { t } = useTranslation()
  const { by, picked, steps, needs, models, lastTry } = choice
  const [first] = picked
  return (
    <Card name="why" title={t('studio.pick.why.title')}>
      <WhoSaidIt choice={choice} onAsk={onAsk} busy={busy} />
      {by && <p data-by={by}>{t(BY[by], { right: formatNumber(first?.result?.right ?? 0), all: formatNumber(first?.result?.tests ?? 0) })}</p>}
      {lastTry?.isOld && <p data-try-old="">{t('studio.pick.why.old', { version: lastTry.version })}</p>}
      {steps.length > 0 && (
        <table className="w-full border-collapse text-start" data-left-over={steps.at(-1)!.left}>
          <thead>
            <tr className="border-b border-border text-label-sm text-secondary">
              <th scope="col" className="py-2 pe-3 text-start font-medium">{t('studio.pick.why.must')}</th>
              <th scope="col" className="w-2/5 py-2 text-start font-medium">{t('studio.pick.why.left')}</th>
            </tr>
          </thead>
          <tbody>
            {steps.map(({ condition, left }, index) => (
              <tr key={condition} className="border-b border-border align-top last:border-0" data-condition={condition}>
                <th scope="row" className="min-w-0 py-2 pe-3 text-start font-normal"><span dir="auto" className="wrap-anywhere">{mustWords(t, condition, needs)}</span></th>
                <td className="py-2 tabular-nums">{index === 0 ? t('studio.pick.why.of', { count: models, left: formatNumber(left), all: formatNumber(models) }) : formatNumber(left)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}
