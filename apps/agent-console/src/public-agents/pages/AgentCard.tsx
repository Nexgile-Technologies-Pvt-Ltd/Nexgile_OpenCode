/** One agent with which people without an account talk, as a card of the list. */
import { useId, useRef } from 'react'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { nameOf, type OfAgents, type OpenedAgent } from '../words.ts'
import { ChangeAgent, CloseNow } from './Dialogs.tsx'
import { Doors, MayUse, StatePill, Today, Troubles, Walls } from './Parts.tsx'
import { LastChange } from './Record.tsx'

export function AgentCard({ area, known, agent, mayChange }: OfAgents & { agent: OpenedAgent; mayChange: boolean }) {
  const { t } = useTexts()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const isOpen = agent.state === 'open'
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-4`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={id} ref={heading} tabIndex={-1} className="min-w-0 flex-1 basis-40 text-label-lg font-semibold wrap-anywhere">
          <Link to={areaPath(area, 'public-agents', agent.id)} className="underline underline-offset-2 hover:no-underline">
            {visible(nameOf(agent))}
          </Link>
        </h2>
        <StatePill agent={agent} />
        {mayChange && isOpen && <CloseNow area={area} known={known} agent={agent} toHeading={() => heading.current} />}
        {mayChange && !isOpen && agent.release !== null && <ChangeAgent area={area} known={known} agent={agent} />}
      </div>
      <Troubles agent={agent} />
      {isOpen ? (
        <>
          <Doors agent={agent} hasA2a={known.data!.hasA2a} />
          <Today agent={agent} level="h3" of={id} />
          <Walls agent={agent} level="h3" of={id} />
          <MayUse agent={agent} level="h3" of={id} />
        </>
      ) : (
        <>
          <LastChange agent={agent} />
          {agent.release === null && <p className="text-label text-secondary">{t('public.closed.gone')}</p>}
        </>
      )}
    </section>
  )
}
