import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import type { SpecsRoute } from '../paths'
import { guidePath } from '../../guides/guides'
import { useAddHelpEntry } from '../../shell/help-entry'
import { FirstStepsDrawer } from '../first-steps/FirstStepsDrawer'
import type { PanelOfPage } from '../editor/document-frame'
import { useFirstSteps } from '../first-steps/use-first-steps'
import { useSession } from '../../shell/session'
import { useFlagOffByDefault, useSetFlag } from '../../shell/flags'
import { useFeatureTools } from '../menu/menu-choices'
import { ProjectMenu, ProjectMenuLoading } from '../menu/ProjectMenu'
import { PageCatch } from './PageCatch'
import { menuPlaceOf, type FeatureTool, type PlaceId } from './project-places'
import { ProjectPlaceholder, PublishFrame, type LoadingFrame } from './project-frame-context'
import { SkeletonRows } from './parts'
import { SPECS_PAGE } from './specs-styles'
import './made-larger.css'
import './thumb.css'

// Highlight the destination while its module and project access check are pending.
// Standalone file viewers have no project tabs.
type ProjectPage = Extract<SpecsRoute, { key: string }>['page']
const pagePlaces: Record<ProjectPage, PlaceId | null> = {
  project: 'specs', requirements: 'specs', newChange: 'specs', tools: 'specs', contents: 'specs', takeOver: 'specs', runReport: 'specs', spec: 'specs', contract: 'specs', specImpact: 'specs', specPlan: 'specs',
  programme: 'programme', programmeReleases: 'programme', programmeRelease: 'programme', programmeWeeks: 'programme', programmeWeek: 'programme',
  items: 'items', pastWork: 'items', outsideActions: 'items', outsideList: 'items', epics: 'items', item: 'items', itemRun: 'items', projectRequests: 'items', projectRequest: 'items', urgentFixes: 'items', urgentFix: 'items',
  tests: 'tests', testCase: 'tests', testRuns: 'tests', testRun: 'tests', testBugs: 'tests', testBug: 'tests',
  testLinks: 'tests', aiTestSets: 'tests', aiTestSet: 'tests', testData: 'tests', testDataSet: 'tests',
  feedback: 'feedback', feedbackItem: 'feedback', themes: 'feedback', theme: 'feedback', compareCases: 'feedback', feedbackConnect: 'feedback',
  product: 'product', projectDoc: 'product', goals: 'product',
  features: 'features', feature: 'features', secondLook: 'features', parity: 'features', merge: 'features', cutover: 'features',
  ruleChecks: 'features', ruleCheckProgress: 'features', expertInterview: 'features', measurements: 'features', places: 'features',
  sharedRequirements: 'features', sharedRequirement: 'features', platformUpgrades: 'features', platformUpgrade: 'features',
  lostPrograms: 'features', lostProgram: 'features', whatChanged: 'features', forks: 'features',
  design: 'design', designDoc: 'design', designComponent: 'design', databaseImport: 'design', uploadedCode: 'design',
  codeUses: 'design', unusedCode: 'design', configTables: 'design', configTable: 'design', recovery: 'design', oldSystem: 'design', wordChanges: 'design', verdictFile: 'design',
  skills: 'skills', skill: 'skills', knowledge: 'knowledge', oldSpecs: 'knowledge', drawings: 'knowledge', drawing: 'knowledge', knowledgeFile: null, documentFile: null,
  ask: 'ask', severalAnswers: 'ask', waitingTexts: 'ask', automations: 'automations', automation: 'automations', automationRun: 'automations', automationRuns: 'automations',
  securityFindings: 'security', securityFinding: 'security', openPoints: 'openPoints', openPoint: 'openPoints', oddities: 'openPoints',
  questionSets: 'questionSets', questionSet: 'questionSets', questionAnswers: 'questionSets', topics: 'topics',
  sourcesToCheck: 'sourcesToCheck', sourceQuestions: 'sourcesToCheck', requirementsWithoutSource: null, ruleReasons: 'ruleReasons', stageList: 'specs', waits: 'specs', differences: 'specs', difference: 'specs', results: null,
  scope: 'scope', demands: 'demands', releases: 'releases', release: 'releases', releaseCompare: 'releases',
  changes: 'changes', change: 'changes', history: 'history', settings: 'settings',
}

/** Pages that show a file and nothing else: no menu. A knowledge file is open beside the others (KNW-1). */
const isViewer = (page: SpecsRoute['page']) => page === 'documentFile'

/** PGE-1: the pages that are a `DocumentFrame`. */
const DOCUMENT_PAGES: ReadonlySet<SpecsRoute['page']> = new Set([
  'spec', 'contract', 'specImpact', 'specPlan', 'feature', 'projectDoc', 'designDoc', 'designComponent', 'skill', 'knowledge', 'knowledgeFile', 'drawings', 'drawing',
])

/** Which tabs the panel of `page` has: the start of Knowledge, the list of drawings and the map of the designs show no document yet. */
const panelOf = (page: SpecsRoute['page']): PanelOfPage => (page === 'knowledge' || page === 'drawings' || page === 'design' ? 'few' : DOCUMENT_PAGES.has(page) ? 'document' : null)

/** KNW-1, KNW-5: the files and drawings of a project open beside their tree, which stays. */
const KNOWLEDGE_PAGES: ReadonlySet<SpecsRoute['page']> = new Set(['knowledgeFile', 'drawings', 'drawing'])

const openWhatsNew = () => void window.open(guidePath('whats-new'), '_blank', 'noopener,noreferrer')

/** SHL-1: the place of the side menu that a page belongs to. */
export function placeOf(route: SpecsRoute, isInDepth = false): PlaceId | null {
  if (!('key' in route)) return null
  switch (route.page) {
    case 'project':
    case 'waits':
      return 'home'
    case 'tools':
    case 'results':
    case 'parity':
      return route.page
    // WHL-6: the start and the run write requirements, also of a product that nobody built; what an old system does has a page of its own
    case 'recovery':
      return isInDepth ? 'specs' : 'recovery'
    case 'differences':
    case 'difference':
      return 'differences'
    case 'oldSystem':
    case 'wordChanges':
    case 'verdictFile':
      return 'recovery'
    case 'requirementsWithoutSource':
      return 'specs'
    // the tree beside the design of a spec is that of the designs
    case 'spec':
      return route.documentKind === 'design' ? 'design' : 'specs'
    case 'knowledgeFile':
      return 'knowledge'
    case 'stageList':
      return ({ requirements: 'specs', designs: 'design', tests: 'tests' } as const)[route.stage]
    default:
      return pagePlaces[route.page]
  }
}

/** EAS-1: the tools that had no place of their own while they stood as tiles below the list of features. */
const FEATURE_TOOL_PAGES: Partial<Record<SpecsRoute['page'], FeatureTool>> = {
  merge: 'merge', cutover: 'cutover', ruleChecks: 'ruleChecks', ruleCheckProgress: 'ruleCheckProgress', expertInterview: 'ruleCheckProgress', measurements: 'measurements', places: 'places', sharedRequirements: 'sharedRequirements',
  sharedRequirement: 'sharedRequirements', platformUpgrades: 'upgrades', platformUpgrade: 'upgrades', lostPrograms: 'lostPrograms', lostProgram: 'lostPrograms', whatChanged: 'whatChanged', forks: 'forks',
}

export const featureToolOf = (route: SpecsRoute): FeatureTool | null => FEATURE_TOOL_PAGES[route.page] ?? null

/** The page of `route`, and beside it the project's side menu and the steps to get started. `above`: what stands over a page without a project. */
export function SpecsPageBoundary({ route, above, children }: { route: SpecsRoute; above?: ReactNode; children: ReactNode }) {
  const org = useOptionalCurrentOrg()
  const [frame, publish] = useState<LoadingFrame | null | undefined>(undefined)
  const key = 'key' in route ? route.key : null
  const isDocument = DOCUMENT_PAGES.has(route.page)
  const isInDepth = useSetFlag('specs.full_depth', org?.orgId ?? null)
  // the menu keeps the tool that was open: until the switch is known, nobody opened "What the old system does"
  const isAsked = useFlagOffByDefault('specs.full_depth', org?.orgId ?? null) === 'wait'
  const place = route.page === 'recovery' && isAsked ? null : placeOf(route, isInDepth)
  const tool = isInDepth ? featureToolOf(route) : null
  const placeholder = useMemo(() => {
    if (!frame || frame.org !== org || frame.key !== key || isViewer(route.page)) return null
    return frame.render(place, isDocument)
  }, [frame, isDocument, key, org, route.page, place])
  // Documents, contracts, Impact and Plan share a live editor. Keep it mounted within the same spec.
  // A theme and a message open beside the list of Feedback, which stays (FDB-2).
  // In the same way a knowledge file opens beside the tree of the others (KNW-1).
  const page = 'specSlug' in route ? 'spec' : route.page === 'theme' || route.page === 'feedbackItem' ? 'feedback' : KNOWLEDGE_PAGES.has(route.page) ? 'knowledge' : route.page
  const isInProject = org !== null && key !== null && frame !== null && (!frame || (frame.org.orgId === org.orgId && frame.key === key))
  const isWithMenu = isInProject && !isViewer(route.page)
  const address = Object.values(route).join('/')
  /** The page that did not come: its project will not either, so its menu is not waited for. */
  const [failedAt, setFailedAt] = useState<string | null>(null)
  // SHL-6: the windows and menus that open over the page are made for a thumb too (thumb.css)
  useEffect(() => {
    document.body.classList.add('specs-over')
    return () => document.body.classList.remove('specs-over')
  }, [])
  const project = isWithMenu && frame ? frame.project : null
  // EAS-1: what somebody uses stays near the list of features for a month
  const userId = useSession().session?.user.id ?? null
  const [, noteTool] = useFeatureTools({ userId, orgId: org?.orgId ?? '', projectId: project?.id ?? null })
  const opened = tool ?? (isInDepth && place === 'parity' ? place : null)
  useEffect(() => {
    if (opened) noteTool(opened)
  }, [opened, noteTool])
  // HLP-1: the steps to the first change that is built
  const firstSteps = useFirstSteps(project && org, project, address, panelOf(route.page))
  useAddHelpEntry('getStarted', firstSteps && 'specs.firstSteps.help', () => firstSteps?.open())
  // WLK-5: what the switch brought, with pictures; the page needs no account, so it opens beside the work
  useAddHelpEntry('whatsNew', isInDepth ? 'specs.whatsNew.help' : null, openWhatsNew, 'guide')
  return (
    <>
      {isWithMenu && (project ? <ProjectMenu org={org} project={project} current={tool ?? menuPlaceOf(place)} page={address} firstSteps={firstSteps} /> : failedAt !== address && <ProjectMenuLoading />)}
      <div className="min-w-0 flex-1 outline-none specs-thumb" data-specs-page="" {...(isWithMenu && { tabIndex: -1, 'data-skip-target': '' })}>
        {above}
        <PublishFrame.Provider value={publish}>
          <ProjectPlaceholder.Provider value={placeholder}>
            <PageCatch address={address} onFailed={setFailedAt}>
              <Suspense key={page} fallback={placeholder ?? <div className={SPECS_PAGE}><SkeletonRows rows={4} /></div>}>
                {children}
              </Suspense>
            </PageCatch>
          </ProjectPlaceholder.Provider>
        </PublishFrame.Provider>
      </div>
      {org && project && firstSteps?.isShown && <FirstStepsDrawer org={org} project={project} steps={firstSteps} />}
    </>
  )
}
