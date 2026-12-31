/** `connections/together/<project>`: what several systems of the catalogue do together in a ready project of the app store, with an example of what comes out. */
import { loadApp } from '@nexgile/agent-connectors/late'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { type ComponentType, useMemo } from 'react'
import { addPath } from '../../connections/address.ts'
import { mayConnect } from '../../http-services/address.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Page } from '../../ui/Page.tsx'
import { cataloguePath, systemPath } from '../address.ts'
import { Mark, StatePill } from '../parts.tsx'
import { type Connected, connectedIn, systemState } from '../state.ts'
import { listOf, projectAt, TOGETHER, type Together as Project } from '../together.ts'
import { Comments } from './examples/Comments.tsx'
import { MadeInAsana, MadeInTrello } from './examples/Project.tsx'
import { Visit } from './examples/Visit.tsx'
import { Costs, Leaves, LetIn } from './Facts.tsx'
import { SideBySide } from './SideBySide.tsx'

export interface Used {
  app: AppDescription
  actions: readonly string[]
}

export function Together({ area, project }: { area: AreaOfMe; project: string }) {
  const { t } = useTexts()
  const one = TOGETHER.find((some) => some.project === project)
  const page = useMemo(() => ({ path: `connections/together/${project}`, load: async (): Promise<ComponentType<{ area: AreaOfMe; one: Project }>> => {
    const systems = (await Promise.all((one?.uses ?? []).map(async ({ app, actions }) => ({ app: await loadApp(app), actions })))).filter((some): some is Used => some.app !== null)
    return (props) => <Known {...props} systems={systems} />
  } }), [project, one])
  if (!one)
    return (
      <Page title={t('connections.none.here')} above={<Back area={area.id} />}>
        <p>{t('connections.together.none')}</p>
      </Page>
    )
  return <OpenPage page={page} area={area} one={one} />
}

const Back = ({ area }: { area: string }) => {
  const { t } = useTexts()
  return (
    <Link to={cataloguePath(area)} className="inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t('connections.back')}
    </Link>
  )
}

function Known({ area, one, systems }: { area: AreaOfMe; one: Project; systems: readonly Used[] }) {
  const { t, language } = useTexts()
  const known = useAnswer('connections.list', { params: { area: area.id } })
  const bySystem = Map.groupBy(connectedIn(known.data?.connections ?? []), ({ ready }) => ready.app)
  const studio = known.data?.studio
  return (
    <Page
      title={t('connections.together.title', { systems: listOf(language, systems.map(({ app }) => app.name)) })}
      of={t('connections.title')}
      above={<Back area={area.id} />}
      known={known}
      actions={
        studio && (
          <ButtonLink look="main" href={projectAt(studio, one.project)} target="_blank" rel="noreferrer">
            {t('connections.together.take')}
          </ButtonLink>
        )
      }
    >
      <p className="-mt-3 mb-5 max-w-prose text-secondary sm:-mt-5">
        {t(`connections.together.${one.example}.about`, { project: one.title })} {!studio && t('connections.together.noStudio')}
      </p>
      {one.example === 'project' ? <SideBySide area={area} systems={systems} connected={bySystem} drawings={{ asana: MadeInAsana, trello: MadeInTrello }} /> : <WithExample area={area} example={one.example} systems={systems} connected={bySystem} />}
    </Page>
  )
}

/** One result that they have together, and each of them in a few words. */
function WithExample({ area, example, systems, connected }: { area: AreaOfMe; example: keyof typeof EXAMPLES; systems: readonly Used[]; connected: ReadonlyMap<string, Connected[]> }) {
  const Example = EXAMPLES[example]
  return (
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Example names={Object.fromEntries(systems.map(({ app }) => [app.id, app.name]))} />
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-1">
          {systems.map(({ app, actions }) => (
            <li key={app.id} className="min-w-0">
              <System area={area} app={app} actions={actions} connections={connected.get(app.id) ?? []} />
            </li>
          ))}
        </ul>
      </div>
  )
}

const EXAMPLES = { visit: Visit, comments: Comments } satisfies Partial<Record<Project['example'], ComponentType<{ names: Record<string, string> }>>>

/** What one of them gives to the project, and whether the area has it already. */
function System({ area, app, actions, connections }: { area: AreaOfMe; app: AppDescription; actions: readonly string[]; connections: readonly Connected[] }) {
  const { t, language } = useTexts()
  const all = Object.keys(app.actions)
  const others = all.length - actions.length
  return (
    <section aria-labelledby={`with-${app.id}`} className="space-y-3 rounded-xl border bg-paper p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Mark name={app.name} />
        <h2 id={`with-${app.id}`} className="min-w-0 grow text-label-lg font-semibold break-words">
          {t('connections.together.actions', { system: app.name, count: all.length })}
        </h2>
        <StatePill state={systemState(connections)} isFree={app.sign_in.none !== undefined} />
      </div>
      <p className="text-label text-secondary">{t('connections.together.uses')}</p>
      <ul className="flex flex-wrap gap-1.5">
        {actions.map((id) => (
          <li key={id} className="max-w-full">
            <Link to={systemPath(area.id, app.id, { action: id })} className={CHIP}>
              {app.actions[id]!.title[language]}
            </Link>
          </li>
        ))}
        {others > 0 && (
          <li>
            <Link to={systemPath(area.id, app.id)} aria-label={t('connections.together.others.of', { system: app.name, count: others })} className="inline-flex min-h-8 items-center px-1 text-label underline underline-offset-2 pointer-coarse:min-h-11">
              {t('connections.actions.more', { count: others })}
            </Link>
          </li>
        )}
      </ul>
      <Leaves app={app} />
      <Costs app={app} />
      <LetIn app={app} />
      {connections.length === 0 && mayConnect(area) && (
        <LinkButton to={addPath(area.id, { kind: 'app', app: app.id })} aria-label={t('connect.app.here.of', { system: app.name })}>
          {t('connect.app.here')}
        </LinkButton>
      )}
    </section>
  )
}
const CHIP = 'inline-flex min-h-8 max-w-full items-center rounded-2xl border border-subtle px-2.5 text-label break-words hover:bg-fill-hover pointer-coarse:min-h-11'
