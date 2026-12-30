/** The agent of a workbench waits for a yes, such as for a pull request (TOL-5): what would happen, and the decision, for whoever may take it, right beside its work. */
import { useId } from 'react'
import { deedOf } from '../../inbox/own-question.ts'
import { Decide } from '../../inbox/pages/Decide.tsx'
import { ChangeOf } from '../../inbox/pages/OnChange.tsx'
import type { InboxPlace } from '../../inbox/pages/parts.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Times } from '../times.ts'

export interface AsksOnBenchProps extends Pick<InboxPlace, 'area' | 'me'> {
  approval: string
  times: Times
  /** Looks at the workbench again. */
  refresh(): Promise<void>
}

const EVERY_MS = 5_000

export function AsksOnBench({ area, me, approval, times, refresh }: AsksOnBenchProps) {
  const texts = useTexts()
  const { t } = texts
  const { voice } = useConsole()
  const id = useId()
  const known = useAnswer('approvals.get', { params: { area: area.id, approval } }, { every: EVERY_MS })
  const view = known.data
  const way = <Link to={areaPath(area.id, 'inbox', approval)} className="font-medium underline underline-offset-2">{t('workbenches.asks.look')}</Link>
  // whoever watches the work may have nothing to do with the question
  if (!view || view.values !== 'shown') return <Notice title={t('workbenches.asks.action')}><p>{t('workbenches.asks.action.more')}</p>{view && <p className="mt-2">{way}</p>}</Notice>
  const goOn = async (said: string): Promise<void> => {
    voice.say(said)
    await refresh()
  }
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-xl border bg-paper p-4 text-label" data-asks={approval}>
      <h3 id={id} className="text-label-lg font-semibold break-words">{t('workbenches.asks.deed', { deed: deedOf(texts, view) })}</h3>
      {view.push && <ChangeOf area={area.id} view={{ id: view.id, push: view.push }} times={times} />}
      {view.you.may && <Decide place={{ area, me, search: '', goOn }} view={view} at={known.at} refresh={known.refresh} times={times} isShort />}
      <p>{way}</p>
    </section>
  )
}
