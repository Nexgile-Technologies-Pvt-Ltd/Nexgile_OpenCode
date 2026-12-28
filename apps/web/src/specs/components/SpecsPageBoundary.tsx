import { Suspense, useMemo, useState, type ReactNode } from 'react'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import type { SpecsRoute } from '../paths'
import type { ProjectTab } from './project-places'
import { ProjectPlaceholder, PublishFrame, type LoadingFrame } from './project-frame-context'
import { SkeletonRows } from './parts'
import { SPECS_PAGE } from './specs-styles'

// Highlight the destination while its module and project access check are pending.
// Standalone file viewers have no project tabs.
type ProjectPage = Extract<SpecsRoute, { key: string }>['page']
const pageTabs: Record<ProjectPage, ProjectTab | null> = {
  project: 'specs', requirements: 'specs', tools: 'specs', contents: 'specs', spec: 'specs', contract: 'specs', specImpact: 'specs', specPlan: 'specs',
  programme: 'programme', programmeReleases: 'programme', programmeRelease: 'programme', programmeWeeks: 'programme', programmeWeek: 'programme',
  items: 'items', epics: 'items', item: 'items', projectRequests: 'items', projectRequest: 'items', urgentFixes: 'items', urgentFix: 'items',
  tests: 'tests', testCase: 'tests', testRuns: 'tests', testRun: 'tests', testBugs: 'tests', testBug: 'tests',
  testLinks: 'tests', aiTestSets: 'tests', aiTestSet: 'tests',
  feedback: 'feedback', feedbackItem: 'feedback', themes: 'feedback', theme: 'feedback', compareCases: 'feedback',
  product: 'product', projectDoc: 'product', goals: 'product',
  features: 'features', feature: 'features', secondLook: 'features', parity: 'features', merge: 'features', cutover: 'features',
  ruleChecks: 'features', ruleCheckProgress: 'features', expertInterview: 'features', measurements: 'features', places: 'features',
  sharedRequirements: 'features', sharedRequirement: 'features', platformUpgrades: 'features', platformUpgrade: 'features',
  lostPrograms: 'features', lostProgram: 'features', whatChanged: 'features', forks: 'features',
  design: 'design', designDoc: 'design', designComponent: 'design', databaseImport: 'design', uploadedCode: 'design',
  codeUses: 'design', unusedCode: 'design', configTables: 'design', configTable: 'design', recovery: 'design',
  skills: 'skills', skill: 'skills', knowledge: 'knowledge', oldSpecs: 'knowledge', knowledgeFile: null, documentFile: null,
  ask: 'ask', waitingTexts: 'ask', automations: 'automations', automation: 'automations', automationRun: 'automations',
  securityFindings: 'security', securityFinding: 'security', openPoints: 'openPoints', openPoint: 'openPoints', oddities: 'openPoints',
  questionSets: 'questionSets', questionSet: 'questionSets', questionAnswers: 'questionSets', topics: 'topics',
  sourcesToCheck: 'sourcesToCheck', sourceQuestions: 'sourcesToCheck', requirementsWithoutSource: null, stageList: 'specs',
  scope: 'scope', demands: 'demands', releases: 'releases', release: 'releases', releaseCompare: 'releases',
  changes: 'changes', change: 'changes', history: 'history', settings: 'settings',
}

export function SpecsPageBoundary({ route, children }: { route: SpecsRoute; children: ReactNode }) {
  const org = useOptionalCurrentOrg()
  const [frame, publish] = useState<LoadingFrame | null>(null)
  const key = 'key' in route ? route.key : null
  const tab = 'key' in route ? pageTabs[route.page] : null
  const placeholder = useMemo(() => {
    if (!frame || frame.org !== org || frame.key !== key || route.page === 'documentFile' || route.page === 'knowledgeFile') return null
    return frame.render(tab)
  }, [frame, key, org, route.page, tab])
  // Documents, contracts, Impact and Plan share a live editor. Keep it mounted within the same spec.
  const page = 'specSlug' in route ? 'spec' : route.page
  return (
    <PublishFrame.Provider value={publish}>
      <ProjectPlaceholder.Provider value={placeholder}>
        <Suspense key={page} fallback={placeholder ?? <div className={SPECS_PAGE}><SkeletonRows rows={4} /></div>}>
          {children}
        </Suspense>
      </ProjectPlaceholder.Provider>
    </PublishFrame.Provider>
  )
}
