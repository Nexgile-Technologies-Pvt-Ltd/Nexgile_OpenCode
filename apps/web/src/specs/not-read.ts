/**
 * What is said of a list, or of a warning, that a page reads beside what it is about, when it could not be read. The choices of
 * `components/choices.tsx` say it in their place; a hook that reads such a list for many pages answers it with the list.
 */
import { specsProblem, type SpecsProblem } from './specs-errors'

const NOT_READ = {
  alarmAddress: 'specs.project.notRead.alarmAddress',
  apis: 'specs.project.notRead.apis',
  approvalTemplates: 'specs.project.notRead.approvalTemplates',
  audience: 'specs.project.notRead.audience',
  automations: 'specs.project.notRead.automations',
  begunWork: 'specs.project.notRead.begunWork',
  changeRequests: 'specs.project.notRead.changeRequests',
  choices: 'specs.project.notRead.choices',
  codePlaces: 'specs.project.notRead.codePlaces',
  connections: 'specs.project.notRead.connections',
  designCategories: 'specs.project.notRead.designCategories',
  documents: 'specs.project.notRead.documents',
  features: 'specs.project.notRead.features',
  fileNames: 'specs.project.notRead.fileNames',
  files: 'specs.project.notRead.files',
  forks: 'specs.project.notRead.forks',
  impact: 'specs.project.notRead.impact',
  openCases: 'specs.project.notRead.openCases',
  overlaps: 'specs.project.notRead.overlaps',
  people: 'specs.project.notRead.people',
  quality: 'specs.project.notRead.quality',
  readers: 'specs.project.notRead.readers',
  releases: 'specs.project.notRead.releases',
  repositories: 'specs.project.notRead.repositories',
  ruleLinks: 'specs.project.notRead.ruleLinks',
  specs: 'specs.project.notRead.specs',
  standards: 'specs.project.notRead.standards',
  themes: 'specs.project.notRead.themes',
  topics: 'specs.project.notRead.topics',
} as const

/** What a list that could not be read is called. */
export type ChoiceOf = keyof typeof NOT_READ

/** A part of the product that is switched off. */
const OFF: ReadonlySet<string> = new Set(['web.flags.disabled', 'specs.project.errors.disabled'])

/** The sentence that says which list is missing; why the reading failed stays with it, so that it is made again once the server answers. */
export const notRead = (of: ChoiceOf, error: unknown): SpecsProblem => {
  const problem = specsProblem(error)
  return { ...problem, key: NOT_READ[of], values: undefined, ...(OFF.has(problem.key) ? { gone: true } : {}) }
}

/** Whoever may not see a list (a guest, somebody with a part of the project) has nothing to miss in it: for them it is empty, as it was made. So it is for everybody while the part it belongs to is switched off. */
export const isNotTheirs = (problem: SpecsProblem): boolean => problem.notAllowed === true || problem.gone === true
