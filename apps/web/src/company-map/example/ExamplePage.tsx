/**
 * The made-up company (PRV-5, docs/cloud/company-map-begin.md): `/o/:orgSlug/map/example/:tab`. The pages of the map, over a map that lies in this tab, so that
 * somebody can find, read, write, decide and ask before anything is connected, whatever their role is.
 */
import { createContext, lazy, useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { GraphScreen } from '../graph/GraphScreen'
import { WholeEntry } from '../graph/WholeEntry'
import { MapFrame } from '../MapPage'
import { EXAMPLE, EXAMPLE_NAME, mapPath } from '../paths'
import { MapSources } from '../sources'
import type { MapTab } from '../tabs'
import { ExampleAsk } from './ExampleAsk'
import { ExampleCompany } from './lumina'

const LINK = 'inline-flex min-h-8 items-center rounded font-medium text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11'

const Here = createContext<ExampleCompany | null>(null)
export const useExample = (): ExampleCompany => {
  const company = useContext(Here)
  if (!company) throw new Error('useExample() is used outside of the made-up company')
  return company
}

const EntriesTab = lazy(() => import('../EntriesTab').then((one) => ({ default: one.EntriesTab })))

/** The address of a page of the made-up company. */
export const examplePath = (slug: string, tab: string, search?: string): string => mapPath(slug, `${EXAMPLE}/${tab}`, search)

function Graph() {
  const { slug } = useCurrentOrg()
  const company = useExample()
  const hrefOf = (to: string) => examplePath(slug, 'graph', to)
  return <GraphScreen source={company.graph} name={EXAMPLE_NAME} search={useShellSearch()} go={(to, isStep) => navigateShell(hrefOf(to), { replace: !isStep })} hrefOf={hrefOf} aboutOf={(entry) => <WholeEntry entry={entry} mayDecide hrefOf={(to) => examplePath(slug, 'entries', to)} />} />
}
function Entries() {
  const org = useCurrentOrg()
  const company = useExample()
  const pathOf = (query: Record<string, string | null>) => examplePath(org.slug, 'entries', new URLSearchParams(Object.entries(query).filter((one): one is [string, string] => one[1] !== null)).toString())
  return <EntriesTab org={{ ...org, orgId: company.orgId }} client={company.client} pathOf={pathOf} isExample />
}
const Ask = () => { const { slug } = useCurrentOrg(); return <ExampleAsk company={useExample()} hrefOf={(tab, search) => examplePath(slug, tab, search)} search={useShellSearch()} /> }

const TABS: readonly MapTab[] = [
  { id: 'graph', label: 'companyMap.tabs.graph', page: Graph },
  { id: 'entries', label: 'companyMap.tabs.entries', page: Entries },
  { id: 'ask', label: 'companyMap.tabs.ask', page: Ask },
]

/** What somebody did stays while they look at other pages in between. Somebody else who signs in here begins with a fresh one. */
let kept: { who: string; run: number; company: ExampleCompany } | null = null
function companyOf(who: { id: string; name: string }, run: number): ExampleCompany {
  if (kept?.who !== who.id || kept.run !== run) kept = { who: who.id, run, company: new ExampleCompany(who, run) }
  return kept.company
}

export default function ExamplePage({ rest }: { rest: string }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const user = useSession().session?.user
  const who = { id: user?.id ?? '', name: user?.displayName ?? user?.email ?? '' }
  const [run, setRun] = useState(() => (kept?.who === who.id ? kept.run : 0))
  const [name = '', ...more] = rest.split('/')
  const tab = TABS.find(({ id }) => id === name)
  const first = TABS[0]!
  useEffect(() => {
    if (name === '') navigateShell(examplePath(slug, first.id), { replace: true })
  }, [name, slug, first.id])
  if (!tab && name !== '') return <NotFoundPage />
  const company = companyOf(who, run)
  const again = () => { setRun(run + 1); navigateShell(examplePath(slug, (tab ?? first).id), { replace: true }) }
  return (
    <Here.Provider key={run} value={company}>
      <MapSources client={company.client} orgId={company.orgId}>
        <MapFrame tab={tab ?? first} tabs={TABS} rest={more.join('/')} hrefOf={(to, search) => examplePath(slug, to, search)} name={EXAMPLE_NAME}>
          <aside aria-label={t('companyMap.example.label')} className="mt-2 flex min-w-0 flex-wrap items-center gap-x-4 rounded-xl border border-border bg-raised px-3.5 py-2 text-label-sm" data-map-example={run}>
            <p className="min-w-0 flex-[1_1_18rem]">{t('companyMap.example.about', { company: EXAMPLE_NAME })}</p>
            <p className="flex min-w-0 flex-wrap gap-x-4">
              <button type="button" onClick={again} className={LINK} data-example-again="">{t('companyMap.example.again')}</button>
              <ShellLink href={mapPath(slug)} className={LINK} data-example-leave="">{t('companyMap.example.leave')}</ShellLink>
            </p>
          </aside>
        </MapFrame>
      </MapSources>
    </Here.Provider>
  )
}
