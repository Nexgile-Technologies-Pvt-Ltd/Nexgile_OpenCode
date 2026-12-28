/**
 * A workflow as a tree of steps, made for being looked at: by the picture, by the list and by the search.
 *
 * It reads the file as it is and not the checked model, because a file with a mistake, and one from a newer version of the format, have to
 * be shown too. So nothing here trusts a field: what has the wrong shape is left out, and what a step says stays in `value`.
 */
import type { ReactNode } from 'react'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS, STEP_KINDS, type StepKind } from '@nexgile/agent-spec/schema'

export type StepPath = (string | number)[]
export type Fields = Readonly<Record<string, unknown>>

/** What a check found. `path` is the place in the file. */
export interface Finding {
  file: string
  path: StepPath
  message: string
  line?: number
  /** How it is repaired. */
  fix?: string
  /** A warning marks no step: the package can become a release with it. */
  severity?: 'error' | 'warning'
}

export interface PictureStep {
  /** Names the step in the picture. It is its place in the file, because an id can be missing or be there twice. */
  key: string
  path: StepPath
  id: string
  title: string
  /** The word in the file. */
  kind: string
  /** Null for a kind that this version does not know. */
  known: StepKind | null
  value: Fields
  /** False: it is skipped. */
  when: string | null
  lanes: PictureLane[]
  /** The steps that are done when this one fails, if it has some. */
  failure: PictureLane | null
  /** The steps that wait for each other, this one among them. */
  circle: string[] | null
  findings: Finding[]
}

/** What another view says about the steps, such as "New" in a comparison of two versions (STU-7). */
export interface StepMarks {
  /** Stands on the card and in the list, and the search finds it. */
  wordOf(step: PictureStep): string | null
  /** More about it, with everything else about the step. */
  about(step: PictureStep): ReactNode
}

export interface PictureLane {
  key: string
  /** `body`: the steps of `each` and `repeat`, which have one lane. */
  kind: 'branch' | 'otherwise' | 'body' | 'failure'
  title: string
  when: string | null
  /** For the kind `failure`: what comes after its steps. */
  then: 'stop' | 'continue' | null
  steps: PictureStep[]
  links: Link[]
}

/** `to` begins when `from` is finished. Both are keys. */
export interface Link {
  from: string
  to: string
  inCircle: boolean
}

export interface Picture {
  id: string
  title: string
  value: Fields
  main: PictureLane
  /** What is done when the run fails or is overdue. */
  failure: PictureLane | null
  /** Those that stand at no step. */
  findings: Finding[]
  /** All steps in the order of the file. */
  steps: PictureStep[]
  /** Steps that are more than a workflow can have, and are not shown. */
  leftOut: number
}

export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const isKnown = (kind: string): kind is StepKind => (STEP_KINDS as readonly string[]).includes(kind)

/** The titles of the files that were read. A file that changes is another array (`PackageMemory`), so only that one is read again. */
const TITLES = new WeakMap<Uint8Array, string>()
const WORKFLOW_FILE = /^workflows\/([^/]+)\.yaml$/
export interface WorkflowOfPackage {
  id: string
  path: string
  title: string
}
/** The workflows of a package with their titles, those too whose file cannot be read. */
export function workflowsOf(files: PackageFiles): WorkflowOfPackage[] {
  return [...files.keys()].sort().flatMap((path) => {
    const id = WORKFLOW_FILE.exec(path)?.[1]
    if (!id) return []
    const bytes = files.get(path)!
    if (!TITLES.has(bytes)) {
      const value = lookAt(files, path)?.value
      TITLES.set(bytes, isFields(value) ? textOf(value.title) : '')
    }
    return [{ id, path, title: TITLES.get(bytes) || id }]
  })
}

export const isError = ({ severity }: Finding): boolean => severity !== 'warning'
/** True for a step that has to be repaired. */
export const isWrong = (step: PictureStep): boolean => step.circle !== null || step.findings.some(isError)

/** The name of a step in an address: its id, or its place in the file when it has none or shares it. */
export const nameOfStep = ({ steps }: Pick<Picture, 'steps'>, step: PictureStep): string => (step.id && steps.filter(({ id }) => id === step.id).length === 1 ? step.id : step.key)

/** The files whose findings belong to a step, because it uses them. */
export function filesOfStep({ known, value }: Pick<PictureStep, 'known' | 'value'>): string[] {
  const FOLDERS: Partial<Record<StepKind, string>> = { agent: 'agents', read: 'ontology/reads', rule: 'ontology/rules', action: 'ontology/actions' }
  const folder = known && FOLDERS[known]
  const id = known ? textOf(value[known]) : ''
  return folder && id ? [`${folder}/${id}.yaml`] : []
}

export function pictureOf(file: string, content: unknown, findings: readonly Finding[] = []): Picture {
  const workflow = isFields(content) ? content : {}
  const steps: PictureStep[] = []
  let leftOut = 0

  const laneOf = (kind: PictureLane['kind'], given: unknown, path: StepPath, more: Partial<Pick<PictureLane, 'title' | 'when' | 'then'>> = {}): PictureLane => {
    const own: PictureStep[] = []
    listOf(given).forEach((value, index) => {
      if (steps.length >= PACKAGE_LIMITS.steps) leftOut++
      else own.push(stepOf(isFields(value) ? value : {}, [...path, index]))
    })
    return { key: path.join('.'), kind, title: '', when: null, then: null, ...more, steps: own, links: linksOf(own) }
  }

  const stepOf = (value: Fields, path: StepPath): PictureStep => {
    const kind = textOf(value.kind)
    const known = isKnown(kind) ? kind : null
    const step: PictureStep = {
      key: path.join('.'), path, kind, known, value,
      id: textOf(value.id), title: textOf(value.title) || textOf(value.id), when: textOf(value.when) || null,
      lanes: [], failure: null, circle: null, findings: [],
    }
    // Before those inside it: this is the order of the file
    steps.push(step)
    for (const [index, branch] of listOf(value.branches).entries()) {
      if (isFields(branch)) step.lanes.push(laneOf('branch', branch.steps, [...path, 'branches', index, 'steps'], { title: textOf(branch.title) || textOf(branch.id), when: textOf(branch.when) || null }))
    }
    if (isFields(value.otherwise)) step.lanes.push(laneOf('otherwise', value.otherwise.steps, [...path, 'otherwise', 'steps'], { title: textOf(value.otherwise.title) }))
    // Also for an unknown kind: what stands inside is shown
    if (Array.isArray(value.steps)) step.lanes.push(laneOf('body', value.steps, [...path, 'steps']))
    if (isFields(value.on_failure)) step.failure = failureOf(value.on_failure, [...path, 'on_failure', 'steps'])
    return step
  }
  const failureOf = (value: Fields, path: StepPath) => laneOf('failure', value.steps, path, { then: value.then === 'continue' ? 'continue' : 'stop' })

  const main = laneOf('body', workflow.steps, ['steps'])
  const failure = isFields(workflow.on_failure) ? failureOf(workflow.on_failure, ['on_failure', 'steps']) : null
  return {
    id: textOf(workflow.id), title: textOf(workflow.title) || textOf(workflow.id), value: workflow,
    main, failure, steps, leftOut, findings: putFindings(file, steps, findings),
  }
}

/** Gives each finding to the innermost step that it stands in, or to those that use its file. Returns the others of the workflow's file. */
function putFindings(file: string, steps: readonly PictureStep[], findings: readonly Finding[]): Finding[] {
  const byKey = new Map(steps.map((step) => [step.key, step]))
  const users = new Map<string, PictureStep[]>()
  for (const step of steps) for (const used of filesOfStep(step)) users.set(used, [...(users.get(used) ?? []), step])
  const others: Finding[] = []
  for (const finding of findings) {
    if (finding.file !== file) {
      for (const step of users.get(finding.file) ?? []) step.findings.push(finding)
      continue
    }
    let owner: PictureStep | undefined
    for (let length = finding.path.length; length > 0 && !owner; length--) owner = byKey.get(finding.path.slice(0, length).join('.'))
    if (owner) owner.findings.push(finding)
    else others.push(finding)
  }
  return others
}

/** Which step of a list begins after which: `after`, or the step that stands before it. Marks those that wait for each other. */
function linksOf(steps: PictureStep[]): Link[] {
  const byId = new Map<string, PictureStep>()
  for (const step of steps) if (step.id && !byId.has(step.id)) byId.set(step.id, step)
  const links: Link[] = []
  steps.forEach((step, index) => {
    const { after } = step.value
    const before = Array.isArray(after) ? [...new Set(after.map((id) => byId.get(textOf(id))).filter((found) => found !== undefined))] : steps.slice(Math.max(0, index - 1), index)
    for (const from of before) links.push({ from: from.key, to: step.key, inCircle: false })
  })
  for (const circle of circlesOf(steps, links)) {
    const ids = circle.map((step) => step.id)
    const keys = new Set(circle.map((step) => step.key))
    for (const step of circle) step.circle = ids
    for (const link of links) if (keys.has(link.from) && keys.has(link.to)) link.inCircle = true
  }
  // Nothing comes after the end of a run. When the end is skipped, the next step does.
  const ends = new Set(steps.filter(({ known, when }) => known === 'end' && when === null).map(({ key }) => key))
  return links.filter(({ from, inCircle }) => inCircle || !ends.has(from))
}

/** The groups of steps in which each one waits for all others (Tarjan), and steps that wait for themselves. */
function circlesOf(steps: readonly PictureStep[], links: readonly Link[]): PictureStep[][] {
  const next = new Map<string, string[]>(steps.map(({ key }) => [key, []]))
  for (const { from, to } of links) next.get(from)!.push(to)
  const place = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const open = new Set<string>()
  const circles: Set<string>[] = []
  const visit = (key: string) => {
    place.set(key, place.size)
    low.set(key, place.get(key)!)
    stack.push(key)
    open.add(key)
    for (const other of next.get(key)!) {
      if (!place.has(other)) {
        visit(other)
        low.set(key, Math.min(low.get(key)!, low.get(other)!))
      } else if (open.has(other)) low.set(key, Math.min(low.get(key)!, place.get(other)!))
    }
    if (low.get(key) !== place.get(key)) return
    const group = new Set(stack.splice(stack.indexOf(key)))
    for (const member of group) open.delete(member)
    if (group.size > 1 || next.get(key)!.includes(key)) circles.push(group)
  }
  for (const { key } of steps) if (!place.has(key)) visit(key)
  return circles.map((group) => steps.filter(({ key }) => group.has(key)))
}
