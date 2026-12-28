/**
 * A project's bugs, `/o/:orgSlug/specs/:projectKey/tests/bugs` (TST-5.2): the **Bugs** sub-tab of the Tests tab.
 *
 * - Each bug with its key and title, status, assignee, reporter, where it was found (run, case and the execution's
 *   result) and when it was filed; newest first. Search (words of the title or description, or `BUG-3`) and filters by
 *   status, assignee (me, nobody or a member) and reporter (me or a member); they live in the address, so a copied link,
 *   a reload and Back show the same list.
 * - People who may write tests (`tests.write`) open **+ Bug** (a bug found outside a run); the new bug's page opens.
 *
 * The list is read again when the project's event stream says something changed.
 */
import { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, SpecProjectMember } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { testBugPath } from '../paths'
import { roleThatCounts } from '../permissions'
import { BugsSection, NewBugDialog, useBugList } from './bug-parts'
import { bugFiltersOf, bugFiltersSearch, type BugFilters } from './bugs-model'
import { testsRights } from './model'
import { TestsNav } from './parts'
import { WRITER_ROLES } from './TestCasesPage'

function readSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

function BugsController({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const [filters, setFilters] = useState<BugFilters>(() => bugFiltersOf(readSearch()))
  const [creating, setCreating] = useState(false)
  const [members] = usePagedList<SpecProjectMember>(`people:${org.orgId}:${project.id}`, (cursor) =>
    client.call('specs.members.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
  )
  const everyone = useMemo(() => members.items.map((m) => ({ userId: m.userId, displayName: m.displayName })), [members.items])
  const writers = useMemo(() => members.items.filter((m) => WRITER_ROLES.includes(roleThatCounts(m))).map((m) => ({ userId: m.userId, displayName: m.displayName })), [members.items])
  const { list, reload, more } = useBugList({ client, orgId: org.orgId, projectId: project.id, filters })
  const rights = testsRights(list.allowed)

  useEffect(() => {
    const url = `${window.location.pathname}${bugFiltersSearch(filters)}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
  }, [filters])

  useEffect(() => {
    const onPop = () => setFilters(bugFiltersOf(readSearch()))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useProjectEvents(org.orgId, project.id, () => {
    if (!creating) reload()
  })

  const nav = <TestsNav orgSlug={org.slug} projectKey={project.key} current="bugs" />
  const own: OwnInBar = {
    fact: t('specs.tests.bugs.fact'),
    action: rights.write && { id: 'new', label: t('specs.tests.bugs.new.inBar'), icon: Plus, data: { 'data-new-bug-open': '' }, onSelect: () => setCreating(true) },
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="tests" own={own}>
      <div className={newScreens ? undefined : 'spec-list-panel'} data-test-bugs="">
        {!newScreens && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {nav}
            {rights.write && <PrimaryButton onClick={() => setCreating(true)} data-new-bug-open="">{t('specs.tests.bugs.new.open')}</PrimaryButton>}
          </div>
        )}
        <BugsSection
          orgSlug={org.slug}
          projectKey={project.key}
          filters={filters}
          list={list}
          before={nav}
          writers={writers}
          members={everyone}
          now={serverNow()}
          empty={rights.write ? t('specs.tests.bugs.emptyWriter') : t('specs.tests.bugs.empty')}
          onFilters={setFilters}
          onMore={() => void more()}
          onRetry={reload}
        />
      </div>
      {creating && (
        <NewBugDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          people={writers}
          where={{}}
          onClose={() => setCreating(false)}
          onCreated={(answer) => {
            setCreating(false)
            navigateShell(testBugPath(org.slug, project.key, answer.bug.number))
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function TestBugsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <BugsController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
