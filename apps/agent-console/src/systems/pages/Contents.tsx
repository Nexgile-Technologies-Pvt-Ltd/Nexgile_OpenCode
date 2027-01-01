/** n8n, Contentful, arXiv with Hacker News, and Algolia beside each other: what each looks like at work, what it can do, and whether the area has it already. */
import { type ComponentType, useRef } from 'react'
import { addPath } from '../../connections/address.ts'
import { mayConnect } from '../../http-services/address.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { checkPath, systemPath } from '../address.ts'
import { Mark, StatePill } from '../parts.tsx'
import { type Connected, systemState } from '../state.ts'
import { listOf } from '../together.ts'
import { ActionChips } from './ActionChips.tsx'
import { ConnectNow } from './ConnectNow.tsx'
import { BeforeItIsPublic, FoundThere, InTheSearch, RunsThere } from './examples/Contents.tsx'
import type { Used } from './Together.tsx'

/** Two that need no account share a card. `first`: the action that somebody comes for, once the system is connected. */
const CARDS: ReadonlyArray<{ apps: readonly string[]; example: ComponentType; first?: string }> = [
  { apps: ['n8n'], example: RunsThere, first: 'start-workflow' }, { apps: ['contentful'], example: BeforeItIsPublic }, { apps: ['arxiv', 'hacker-news'], example: FoundThere }, { apps: ['algolia'], example: InTheSearch },
]

export const Contents = ({ area, systems, connected }: { area: AreaOfMe; systems: readonly Used[]; connected: ReadonlyMap<string, Connected[]> }) => (
  <ul className="grid items-start gap-4 xl:grid-cols-2">
    {CARDS.map(({ apps, ...card }) => (
      <li key={apps.join()} className="min-w-0">
        <Card area={area} systems={apps.flatMap((id) => systems.filter(({ app }) => app.id === id))} connected={connected} {...card} />
      </li>
    ))}
  </ul>
)

function Card({ area, systems, connected, example: Example, first }: { area: AreaOfMe; systems: readonly Used[]; connected: ReadonlyMap<string, Connected[]>; example: ComponentType; first?: string }) {
  const { t, language } = useTexts()
  // the button that connects one is gone once it is connected
  const title = useRef<HTMLHeadingElement>(null)
  const id = `with-${systems[0]!.app.id}`
  const states = systems.map(({ app }) => ({ app, state: systemState(connected.get(app.id) ?? []) }))
  const isSame = new Set(states.map(({ state }) => state)).size === 1
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-xl border bg-paper p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Mark name={systems[0]!.app.name} />
        <h2 ref={title} id={id} tabIndex={-1} className="min-w-0 grow text-title break-words">
          {listOf(language, systems.map(({ app }) => app.name))}
        </h2>
        {isSame && <StatePill state={states[0]!.state} isFree={systems[0]!.app.sign_in.none !== undefined} />}
      </div>
      <Example />
      {systems.map(({ app, actions }) => {
        const connections = connected.get(app.id) ?? []
        return (
          <div key={app.id} className="space-y-3">
            {systems.length > 1 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h3 id={`${id}-${app.id}`} className="text-label font-semibold">
                  {app.name}
                </h3>
                {!isSame && <StatePill state={systemState(connections)} isFree={app.sign_in.none !== undefined} />}
              </div>
            )}
            <ActionChips area={area.id} app={app} actions={actions} without={connections.length > 0 ? first : undefined} of={systems.length > 1 ? `${id}-${app.id}` : id} />
            <div className="flex flex-wrap gap-2 empty:hidden">
              {connections.length === 0
                ? mayConnect(area) && (app.sign_in.none ? <ConnectNow area={area.id} app={app} onDone={() => title.current?.focus()} /> : <LinkButton to={addPath(area.id, { kind: 'app', app: app.id })} aria-label={t('connect.app.here.of', { system: app.name })}>{t('connect.app.here')}</LinkButton>)
                : (
                  <>
                    {first && <LinkButton look="main" to={systemPath(area.id, app.id, { connection: connections[0]!.name, action: first })}>{app.actions[first]!.title[language]}</LinkButton>}
                    {area.roles.includes('administrator') && <LinkButton to={checkPath(area.id, app.id, connections[0]!.name)} aria-label={t('connections.together.check', { system: app.name })}>{t('connections.check')}</LinkButton>}
                  </>
                )}
            </div>
          </div>
        )
      })}
    </section>
  )
}
