/** `connections/together/<project>`: what several systems of the catalogue do together in a ready project of the app store, with an example of what comes out. */
import { loadApp } from '@nexgile/agent-connectors/late'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { type ComponentType, type ReactNode, useMemo } from 'react'
import { addPath } from '../../connections/address.ts'
import { mayConnect } from '../../http-services/address.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Page } from '../../ui/Page.tsx'
import { dayIn, weekdayIn } from '../../ui/time.ts'
import { cataloguePath, systemPath } from '../address.ts'
import { Mark, StatePill } from '../parts.tsx'
import { type Connected, connectedIn, systemState } from '../state.ts'
import { projectAt, TOGETHER, type Together as Project } from '../together.ts'
import { Costs, Leaves, LetIn } from './Facts.tsx'

interface Used {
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
      title={t('connections.together.title', { systems: new Intl.ListFormat(language).format(systems.map(({ app }) => app.name)) })}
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
        {t('connections.together.visit.about', { project: one.title })} {!studio && t('connections.together.noStudio')}
      </p>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Visit names={Object.fromEntries(systems.map(({ app }) => [app.id, app.name]))} />
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-1">
          {systems.map(({ app, actions }) => (
            <li key={app.id} className="min-w-0">
              <System area={area} app={app} actions={actions} connections={bySystem.get(app.id) ?? []} />
            </li>
          ))}
        </ul>
      </div>
    </Page>
  )
}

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
        <StatePill state={systemState(connections)} />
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

const DAY = '2027-01-21'
/** The page that somebody gets, with a company that does not exist. It is a drawing of the result and no document, so nothing in it can be pressed. */
function Visit({ names }: { names: Record<string, string> }) {
  const { t, language } = useTexts()
  const price = new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(9150)
  return (
    <section aria-labelledby="example" className="min-w-0 rounded-xl border bg-paper p-4">
      <p className="text-label text-secondary">{t('connections.together.example')}</p>
      <h2 id="example" className="mb-3 text-title break-words">
        {t('connections.together.visit.heading', { day: dayIn(language, DAY) })}
      </h2>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-3">
          <Part title={t('connections.together.visit.say')} from={t('connections.together.visit.agent')}>
            {t('connections.together.visit.say.words')}
          </Part>
          <Part title={t('connections.together.visit.company')} from={names['apollo']}>
            {t('connections.together.visit.company.words', { count: 420, price })}
          </Part>
          <Part title={t('connections.together.visit.page')} from={names['linkedin']}>
            {t('connections.together.visit.page.words', { count: 12_345 })}
          </Part>
          <Part title={t('connections.together.visit.people')} from={names['apollo']}>
            {t('connections.together.visit.people.words')}
          </Part>
        </div>
        <Part title={t('connections.together.visit.way')} from={names['google-maps']}>
          <WayOnMap />
          {t('connections.together.visit.way.words', { count: 38, time: '08:10', weekday: weekdayIn(language, DAY) })}
        </Part>
      </div>
    </section>
  )
}

const Part = ({ title, from, children }: { title: string; from: string | undefined; children: ReactNode }) => (
  <section className="rounded-lg border border-subtle p-3">
    <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
      <h3 className="min-w-0 text-label font-semibold break-words">{title}</h3>
      <span className="text-label text-secondary">{from}</span>
    </div>
    <div className="text-label break-words">{children}</div>
  </section>
)

/** Streets, a river and the way from one end to the other. The words beside it say everything. */
const WayOnMap = () => (
  <svg viewBox="0 0 320 220" aria-hidden className="mb-3 block w-full rounded-md bg-fill-selected">
    <g fill="none" strokeLinecap="round" className="stroke-paper">
      <path strokeWidth="9" d="M-10 60 L330 96 M70 -10 L104 230 M-10 176 L330 150 M232 -10 L214 230" />
      <path strokeWidth="5" d="M-10 118 L330 122 M150 -10 L160 230 M286 -10 L280 230 M24 -10 L36 230" />
    </g>
    <path fill="none" strokeWidth="13" className="stroke-info-tint" d="M-10 28 C80 44 120 6 200 34 S300 40 330 16" />
    <path fill="none" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" className="stroke-accent" d="M34 173 L98 168 L92 120 L158 120 L154 78 L226 85 L222 44" />
    <circle cx="34" cy="173" r="8" strokeWidth="4" className="fill-paper stroke-accent" />
    <circle cx="222" cy="44" r="9" className="fill-accent" />
  </svg>
)
