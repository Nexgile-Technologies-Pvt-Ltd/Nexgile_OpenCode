/** Systems beside each other: what an agent has made in each of them, and every action that it needs for that. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import type { ComponentType } from 'react'
import { addPath } from '../../connections/address.ts'
import { mayConnect } from '../../http-services/address.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { checkPath, systemPath } from '../address.ts'
import { EffectPill } from '../EffectPill.tsx'
import { Mark, StatePill } from '../parts.tsx'
import { type Connected, systemState } from '../state.ts'
import { Costs, Leaves, LetIn } from './Facts.tsx'
import type { Used } from './Together.tsx'

interface SideBySideProps {
  area: AreaOfMe
  systems: readonly Used[]
  connected: ReadonlyMap<string, Connected[]>
  /** What was made there, by the id of the system. */
  drawings: Readonly<Record<string, ComponentType>>
}
export const SideBySide = ({ area, systems, connected, drawings }: SideBySideProps) => (
  <ul className="grid items-start gap-4 xl:grid-cols-2">
    {systems.map(({ app, actions }) => (
      <li key={app.id} className="min-w-0">
        <OfSystem area={area} app={app} actions={actions} connections={connected.get(app.id) ?? []} drawing={drawings[app.id]!} />
      </li>
    ))}
  </ul>
)

/** "New, or from a template. Asana then moves …": the first sentence says what it is, and the page of the action has the rest. */
export const firstSentence = (text: string | undefined): string => text?.match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? text ?? ''

function OfSystem({ area, app, actions, connections, drawing: Drawing }: { area: AreaOfMe; app: AppDescription; actions: readonly string[]; connections: readonly Connected[]; drawing: ComponentType }) {
  const { t, language } = useTexts()
  const starts = Object.entries(app.starts ?? {})
  const count = Object.keys(app.actions).length
  const columns = [t('connections.actions.name'), t('connections.actions.does'), t('connections.together.effect')]
  return (
    <section aria-labelledby={`with-${app.id}`} className="@container space-y-4 rounded-xl border bg-paper p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Mark name={app.name} />
        <h2 id={`with-${app.id}`} className="min-w-0 grow text-title break-words">
          {app.name}
        </h2>
        <StatePill state={systemState(connections)} isFree={app.sign_in.none !== undefined} />
        <Link to={systemPath(area.id, app.id)} aria-label={t('connections.together.actions', { system: app.name, count })} className={CHIP}>
          {t('connections.facts.actions', { count })}
        </Link>
      </div>
      <Drawing />
      <table role="table" aria-label={t('connections.together.behind', { system: app.name })} className="w-full border-collapse text-start text-label @max-lg:block">
        <thead role="rowgroup" className="@max-lg:sr-only">
          <tr role="row" className="text-secondary">
            {columns.map((column) => (
              <th key={column} role="columnheader" scope="col" className="border-0 py-2 pe-3 text-start font-normal">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="@max-lg:block">
          {actions.map((id) => {
            const one = app.actions[id]!
            return (
              <tr key={id} role="row" className="border-t border-subtle @max-lg:flex @max-lg:flex-wrap @max-lg:items-center @max-lg:gap-x-3 @max-lg:py-2">
                <th role="rowheader" scope="row" className="min-w-0 border-0 py-1 pe-3 text-start align-top font-semibold break-words @max-lg:grow @max-lg:p-0">
                  <Link to={systemPath(area.id, app.id, { action: id })} className="inline-flex min-h-8 items-center underline-offset-2 hover:underline pointer-coarse:min-h-11">
                    {one.title[language]}
                  </Link>
                </th>
                <td role="cell" className="border-0 py-2.5 pe-3 align-top break-words @max-lg:order-1 @max-lg:w-full @max-lg:p-0">
                  {firstSentence(one.about?.[language])}
                </td>
                <td role="cell" className="border-0 py-2 align-top @max-lg:p-0">
                  <EffectPill one={one} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {starts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 id={`starts-${app.id}`} className="pe-1 text-label text-secondary">
            {t('connections.together.starts')}
          </h3>
          <ul aria-labelledby={`starts-${app.id}`} className="contents">
            {starts.map(([id, { title }]) => (
              <li key={id} className="max-w-full">
                <Link to={systemPath(area.id, app.id, { start: id })} className={CHIP}>
                  {title[language]}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Leaves app={app} />
      <Costs app={app} />
      <LetIn app={app} />
      {connections.length === 0
        ? mayConnect(area) && (
            <LinkButton to={addPath(area.id, { kind: 'app', app: app.id })} aria-label={t('connect.app.here.of', { system: app.name })}>
              {t('connect.app.here')}
            </LinkButton>
          )
        : area.roles.includes('administrator') && (
            <LinkButton to={checkPath(area.id, app.id, connections[0]!.name)} aria-label={t('connections.together.check', { system: app.name })}>
              {t('connections.check')}
            </LinkButton>
          )}
    </section>
  )
}
const CHIP = 'inline-flex min-h-8 max-w-full items-center rounded-2xl bg-info-tint px-2.5 text-label break-words hover:underline underline-offset-2 pointer-coarse:min-h-11'
