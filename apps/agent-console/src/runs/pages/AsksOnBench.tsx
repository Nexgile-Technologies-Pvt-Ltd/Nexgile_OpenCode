/** The agent of a workbench waits for a yes, such as for a pull request (TOL-5): what would happen, and the decision, for whoever may take it, right beside its work. */
import { useId, useState } from 'react'
import { COMES_OF_IT } from '../../inbox/comes-of-it.ts'
import { deedOf } from '../../inbox/own-title.ts'
import type { ComesOfItProps } from '../../inbox/pages/ComesOfIt.tsx'
import { Decide } from '../../inbox/pages/Decide.tsx'
import { ChangeOf } from '../../inbox/pages/OnChange.tsx'
import type { InboxPlace } from '../../inbox/pages/parts.tsx'
import { FAR_ABOVE } from '../../inbox/far-above.ts'
import type { FarAboveProps } from '../../inbox/pages/FarAbove.tsx'
import { standsOut, useReadFirst } from '../../inbox/read-first.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { Times } from '../times.ts'
import type { Workbench } from '../workbench.ts'

export interface AsksOnBenchProps extends Pick<InboxPlace, 'area' | 'me'> {
  approval: string
  /** Those of the same workbench. */
  repositories: Workbench['repositories']
  times: Times
  /** Looks at the workbench again. */
  refresh(): Promise<void>
  /** The person has answered, and nobody has told them yet what became of it. Until then it stays, also when the workbench does not wait any more. */
  hold(isHeld: boolean): void
}

const EVERY_MS = 5_000

export function AsksOnBench({ area, me, approval, repositories, times, refresh, hold }: AsksOnBenchProps) {
  const texts = useTexts()
  const { t } = texts
  const { voice } = useConsole()
  const id = useId()
  const known = useAnswer('approvals.get', { params: { area: area.id, approval } }, { every: EVERY_MS })
  const view = known.data
  const [isHeld, setHeld] = useState(false)
  const first = useReadFirst(view)
  const way = <Link to={areaPath(area.id, 'inbox', approval)} className="font-medium underline underline-offset-2">{t('workbenches.asks.look')}</Link>
  // whoever watches the work may have nothing to do with the question
  if (!view || view.values !== 'shown') return <Notice title={t('workbenches.asks.action')}><p>{t('workbenches.asks.action.more')}</p>{view && <p className="mt-2">{way}</p>}</Notice>
  // somebody has worked there with their own hands since this was asked
  const isMoreThere = repositories.some(({ repository, unsent }) => repository === view.push?.repository && unsent !== null && unsent !== view.push.commit)
  const goOn = async (said: string): Promise<void> => {
    voice.say(said)
    // with the next answer this part goes, and the focus with it: that would cut the sentence off
    const isGone = voice.hold()
    await refresh().finally(isGone)
  }
  const holds = (is: boolean): void => {
    setHeld(is)
    hold(is)
  }
  const over = (words: string): void => {
    holds(false)
    void goOn(words)
  }
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-xl border bg-paper p-4 text-label" data-asks={approval}>
      <h3 id={id} className="text-label-lg font-semibold break-words">{t('workbenches.asks.deed', { deed: deedOf(texts, view) })}</h3>
      {isMoreThere && <Notice title={t('workbenches.asks.newer')}><p>{t('workbenches.asks.newer.more')}</p></Notice>}
      {standsOut(view) && <OpenPage<FarAboveProps> page={FAR_ABOVE} area={area.id} view={view} times={times} onShown={first.onFar} />}
      {view.push && <ChangeOf area={area.id} view={{ id: view.id, push: view.push }} times={times} onRead={first.onChange} />}
      {/* what everybody will read, such as the text of a pull request, is decided where it can be read */}
      {view.shows && <OpenPage<ComesOfItProps> page={COMES_OF_IT} area={area.id} view={view} times={times} onShown={first.onText} />}
      {(isHeld || (view.you.may && first.isRead)) && <Decide place={{ area, me, search: '', goOn }} view={view} at={known.at} refresh={known.refresh} times={times} card={{ holds, over }} />}
      <p>{way}</p>
    </section>
  )
}
