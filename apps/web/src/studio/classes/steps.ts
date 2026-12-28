/** The steps of a project that decide between classes (FLW-6), and what the marked cases of one say about its scores. */
import type { PackageModel } from '@nexgile/agent-spec/files'
import { walkSteps, type ClassifyStep } from '@nexgile/agent-spec/schema'
import { ENOUGH_CASES, digestOfClasses, pointsFrom, type MarkedCase } from '@nexgile/agent-spec/scores'
import type { StudioClassCase, StudioClassCases, StudioClassList } from '@nexgile/platform-client'

/** Of a file with cases. It is read in the browser, which takes a moment for so many. */
export const MOST_TABLE_BYTES = 20 * 1024 * 1024
export const TABLE_KINDS = '.csv,.tsv,.txt,.xlsx,.xlsm'

export interface ClassStep {
  workflow: string
  /** What the workflow is called. */
  within: string
  step: ClassifyStep
}
/** The names of a step in the files of the package. */
export interface StepName {
  workflow: string
  step: string
}
export const isNamed = ({ workflow, step }: ClassStep, name: StepName): boolean => workflow === name.workflow && step.id === name.step

export function classStepsOf({ workflows }: Pick<PackageModel, 'workflows'>): ClassStep[] {
  const found: ClassStep[] = []
  for (const workflow of Object.values(workflows)) {
    walkSteps(workflow, (step) => {
      if (step.kind === 'classify') found.push({ workflow: workflow.id, within: workflow.title, step })
    })
  }
  return found
}

/** Cases of steps that the package does not have any more. */
export const goneOf = (steps: readonly ClassStep[], { steps: kept }: StudioClassList): StudioClassList['steps'] => kept.filter((one) => !steps.some((step) => isNamed(step, one)))

/** The class that a person chose is still one of the step. A mark for another one says nothing about it. */
export const isMarked = ({ classes }: Pick<ClassifyStep, 'classes'>, one: Pick<StudioClassCase, 'class'>): boolean => one.class !== null && classes.some(({ id }) => id === one.class)
export const differs = (one: Pick<StudioClassCase, 'class' | 'said'>): boolean => one.said !== null && one.said.class !== null && one.said.class !== one.class

export interface Worth {
  /** The cases with a mark and an answer of the model. */
  compared: MarkedCase[]
  right: number
  /** Marked cases that the last measurement did not ask about. */
  notAsked: number
  /** The model was asked with the classes, the question and the role that the step has now. */
  isOfStep: boolean
  /** What setting right would write into the step. Null: too few cases, or they were measured with other classes. */
  setRight: NonNullable<ClassifyStep['set_right']> | null
  /** The step has it already. */
  isSet: boolean
}

export function worthOf(step: ClassifyStep, { cases, results }: Pick<StudioClassCases, 'cases' | 'results'>): Worth {
  const marked = cases.filter((one) => isMarked(step, one))
  const compared = marked.flatMap(({ class: right, said }) => (said === null || said.class === null || said.score === null ? [] : [{ said: Number(said.score), right: said.class === right }]))
  const of = digestOfClasses(step)
  const isOfStep = results?.of === of
  const setRight = isOfStep && compared.length >= ENOUGH_CASES ? { cases: compared.length, of, points: pointsFrom(compared) } : null
  return {
    compared, right: compared.filter(({ right }) => right).length, notAsked: marked.filter(({ said }) => said === null).length, isOfStep, setRight,
    isSet: setRight !== null && JSON.stringify([step.set_right?.cases, step.set_right?.of, step.set_right?.points]) === JSON.stringify([setRight.cases, setRight.of, setRight.points]),
  }
}

/** The scores of the step were set right with cases of other classes, which the check says too. */
export const isSetForOthers = (step: ClassifyStep): boolean => step.set_right !== undefined && step.set_right.of !== digestOfClasses(step)
