/**
 * HLP-1: the six steps to the first change that is built, without React: their words, which one is next, and where each leads.
 *
 * - Which steps are done is what the server says of the project now (`specs.projects.firstSteps`), never that a button was pressed.
 * - The next step is the first open one: somebody who began with the third is still shown the first. Documents alone are passed over once
 *   the agent has code to read and a change is begun: no step after them needs them, and whoever just agreed on a requirement was led back.
 *   Code comes last but one while the agent plans a product that is new: whoever has none yet was sent to connect it (WLK-1).
 * - A step leads to the control that does it, or to the document with the first sentence in the agent's box. Nothing is sent.
 */
import { PROJECT_FIRST_STEPS, type ProjectFirstStep, type ProjectFirstSteps, type SpecProjectDetail } from '@nexgile/platform-client'
import { FIRST_DRAFT_REQUESTS } from '../agent/first-draft'
import { connectAgentPath, designPath, featurePath, knowledgePath, projectPath, projectSettingsPath, specPath, startChangePath, workItemPath, workItemsPath } from '../paths'
import { projectAllows, seesLess } from '../permissions'

/** The steps are for whoever may write in the whole project; the server answers others with none. */
export const hasFirstSteps = (project: SpecProjectDetail): boolean => projectAllows(project, 'spec.create') && !seesLess(project)

export interface StepWords {
  title: string
  /** While it is open: how long it takes, and who does it. */
  open: string
}

/** Literal, so that the check of the strings sees them. */
export const FIRST_STEP_WORDS: Readonly<Record<ProjectFirstStep, StepWords>> = {
  documents: { title: 'specs.firstSteps.documents', open: 'specs.firstSteps.documentsOpen' },
  code: { title: 'specs.firstSteps.code', open: 'specs.firstSteps.codeOpen' },
  requirement: { title: 'specs.firstSteps.requirement', open: 'specs.firstSteps.requirementOpen' },
  design: { title: 'specs.firstSteps.design', open: 'specs.firstSteps.designOpen' },
  work_items: { title: 'specs.firstSteps.workItems', open: 'specs.firstSteps.workItemsOpen' },
  build: { title: 'specs.firstSteps.build', open: 'specs.firstSteps.buildOpen' },
}

/** What a step is called: a recording is named only where the organisation takes them. */
export const firstStepTitle = (step: ProjectFirstStep, takesRecordings: boolean): string =>
  step === 'documents' && takesRecordings ? 'specs.firstSteps.documentsRecording' : FIRST_STEP_WORDS[step].title

export const FIRST_STEP_GROUPS: ReadonlyArray<{ id: 'read' | 'build'; title: string; steps: readonly ProjectFirstStep[] }> = [
  { id: 'read', title: 'specs.firstSteps.groupRead', steps: ['documents', 'code'] },
  { id: 'build', title: 'specs.firstSteps.groupBuild', steps: ['requirement', 'design', 'work_items', 'build'] },
]

type Steps = ProjectFirstSteps['steps']
export const doneOf = (steps: Steps): number => steps.filter((one) => one.done).length
export const isAllDone = (steps: Steps): boolean => steps.length === PROJECT_FIRST_STEPS.length && steps.every((one) => one.done)
/** `isNew`: it is a product that nobody built yet. There is no code to connect before something is specified, and only the building needs it. */
export function nextOf(steps: Steps, isNew = false): ProjectFirstStep | null {
  const all = steps.filter((one) => !one.done).map((one) => one.step)
  const open = isNew ? [...all.filter((step) => step !== 'code' && step !== 'build'), ...all.filter((step) => step === 'code' || step === 'build')] : all
  const isBegun = !open.includes('code') && FIRST_STEP_GROUPS[1]!.steps.some((step) => !open.includes(step))
  return open.find((step) => !(isBegun && step === 'documents')) ?? open[0] ?? null
}
/**
 * WLK-1: the agent plans a product here that nobody built yet: it offers to, or it began. The steps are read again while the page is open and
 * the offer (`plan`) is not, so that they say when it is over: somebody has begun the first page without a plan.
 */
export const isNewProduct = ({ steps, next }: Pick<ProjectFirstSteps, 'steps' | 'next'>, plan: { offer: boolean; run: object | null } | null): boolean => {
  const isDone = (step: ProjectFirstStep) => steps.some((one) => one.step === step && one.done)
  return plan !== null && steps.length > 0 && !isDone('code') && (plan.run !== null || (plan.offer && !isDone('requirement') && next.requirement === null))
}
/** What was open in `before` and is done now, in the order of the steps. */
export const newlyDone = (before: Steps, now: Steps): ProjectFirstStep[] =>
  now.filter((one) => one.done && before.some((was) => was.step === one.step && !was.done)).map((one) => one.step)

/** Where a step is done. */
export interface StepPlace {
  href: string
  /** The control that does it: the first of these that the page shows gets the focus. */
  controls?: readonly string[]
  /** The first sentence for the agent's box: a strings key, and the title in it. */
  ask?: { key: string; title: string }
}

export interface StepsPlace {
  orgSlug: string
  projectKey: string
  /** `repositories.manage` */
  mayConnect: boolean
  /** Whether there is an agent to ask (`useMayAsk`); without one a step leads to the text itself. */
  mayAsk?: boolean
  /** WLK-1: the agent can plan the whole product with this person: the first requirement comes from there, by the button on the home. */
  plansProduct?: boolean
}

const TEXT = ['[data-spec-editor-content][contenteditable="true"]']

/** What begins the first item, in the place of the list. */
const WORK_EMPTY = '[data-place-empty] [data-piece-action="main"]'

/**
 * Null: the person cannot do it, and reads who can. Each place names a control to lead to: the person may stand on that page already, and the
 * address alone would then change nothing.
 */
export function stepPlace(step: ProjectFirstStep, next: ProjectFirstSteps['next'], place: StepsPlace): StepPlace | null {
  const to = placeWithAgent(step, next, place)
  return to?.ask && place.mayAsk === false ? { href: to.href, controls: TEXT } : to
}

function placeWithAgent(step: ProjectFirstStep, next: ProjectFirstSteps['next'], { orgSlug, projectKey, mayConnect, plansProduct }: StepsPlace): StepPlace | null {
  switch (step) {
    case 'documents':
      return { href: knowledgePath(orgSlug, projectKey), controls: ['[data-knowledge-home] [data-piece-action="main"]', '[data-bar-action="add-files"]'] }
    case 'code':
      return mayConnect ? { href: projectSettingsPath(orgSlug, projectKey, 'repositories'), controls: ['[data-repository-select]', '[data-repositories-settings] [data-git-settings-link]'] } : null
    case 'requirement': {
      const begun = next.requirement
      if (!begun && plansProduct) return { href: projectPath(orgSlug, projectKey), controls: ['[data-get-started]'] }
      if (!begun) return { href: startChangePath(orgSlug, projectKey), controls: ['[data-change-form] textarea'] }
      return { href: begun.isFeature ? featurePath(orgSlug, projectKey, begun.slug) : specPath(orgSlug, projectKey, begun.slug, begun.begins), ask: { key: FIRST_DRAFT_REQUESTS[begun.begins], title: begun.title } }
    }
    case 'design':
      // DPH-7: the page of a feature has the button for it
      if (next.design?.isFeature) return { href: featurePath(orgSlug, projectKey, next.design.slug), controls: ['[data-next-design]', '[data-feature-design-write]', '[data-feature-design-write-myself]'] }
      return next.design ? { href: specPath(orgSlug, projectKey, next.design.slug, 'design'), ask: { key: FIRST_DRAFT_REQUESTS.design, title: next.design.title } } : { href: designPath(orgSlug, projectKey), controls: ['[data-map-empty] [data-piece-action="main"]', '[data-map-add-button]'] }
    case 'work_items': {
      const planned = next.workItems
      if (!planned) return { href: workItemsPath(orgSlug, projectKey), controls: [WORK_EMPTY] }
      if (planned.isFeature) return { href: featurePath(orgSlug, projectKey, planned.slug), controls: ['[data-next-work-items]', ...TEXT] }
      const href = specPath(orgSlug, projectKey, planned.slug, 'tasks')
      return planned.hasTasks ? { href, controls: ['[data-create-work-items-button]'] } : { href, ask: { key: FIRST_DRAFT_REQUESTS.tasks, title: planned.title } }
    }
    case 'build':
      // an item that says nothing yet has no run: what has to be done comes first
      return next.build
        ? { href: workItemPath(orgSlug, projectKey, next.build), controls: ['[data-run-in-cloud]', '[data-item-say="purpose"]'] }
        // what stands there says why nothing can begin
        : { href: workItemsPath(orgSlug, projectKey), controls: ['[data-next-item]', '[data-next-way]', WORK_EMPTY] }
  }
}

/** After the sixth step: three ways on. */
export interface WayOn {
  id: 'next' | 'codingAgent' | 'people' | 'work'
  title: string
  says: string
  href: string
}

export function waysOn({ orgSlug, projectKey, mayAddPeople, usesAi = true }: { orgSlug: string; projectKey: string; mayAddPeople: boolean; usesAi?: boolean }): WayOn[] {
  const work: WayOn = { id: 'work', title: 'specs.firstSteps.on.work', says: 'specs.firstSteps.on.workSays', href: workItemsPath(orgSlug, projectKey, 'board') }
  return [
    { id: 'next', title: 'specs.firstSteps.on.next', says: 'specs.firstSteps.on.nextSays', href: startChangePath(orgSlug, projectKey) },
    ...(usesAi ? [{ id: 'codingAgent' as const, title: 'specs.firstSteps.on.codingAgent', says: 'specs.firstSteps.on.codingAgentSays', href: connectAgentPath(orgSlug) }] : mayAddPeople ? [work] : []),
    mayAddPeople
      ? { id: 'people', title: 'specs.firstSteps.on.people', says: 'specs.firstSteps.on.peopleSays', href: projectSettingsPath(orgSlug, projectKey, 'members') }
      : work,
  ]
}
