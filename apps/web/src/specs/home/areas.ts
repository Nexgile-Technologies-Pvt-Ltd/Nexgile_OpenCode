/**
 * RPL-4: the next step of each area of a product that is partly built and partly new, without React: each answer's
 * words and the skill its button chooses, the request the button puts in the agent drawer's question box, and the rows
 * of the block while a dismissed step can still be taken back.
 *
 * | The person said | The button | What the drawer opens with |
 * |---|---|---|
 * | It stays | Write its documents | the project's copy of **Reverse engineering**, and a request that names the area, its folders in the code and its folder in the feature tree |
 * | It is being replaced | List what it does | a request to list what the old one does, feature by feature; once its folder holds features, the button is **Compare old and new**, a link to the parity plans (RPL-1) |
 * | It is new | Write its first spec | a request to write the first spec with the person |
 *
 * Nothing is sent: the person reads the request, may add to it, and sends it.
 */
import type { ProjectAreas, ProjectAreaStep } from '@nexgile/platform-client'
import { featurePath, parityPath } from '../paths'
import type { HomePlace } from './home-model'

/** The built-in skill that writes documents from code (its copy in the project is found by this source). */
export const REVERSE_ENGINEERING_SOURCE = 'builtin/reverse-engineering'

export type AreaAnswer = ProjectAreaStep['answer']

export interface AreaWords {
  /** What happens with the area, beside its name. */
  label: string
  detail: string
  action: string
  prompt: string
  /** The built-in skill the button chooses, or null. */
  skill: string | null
}

/** Each answer's i18n keys (literal, so the coverage lint sees them). */
export const AREA_WORDS: Readonly<Record<AreaAnswer, AreaWords>> = {
  stays: { label: 'specs.project.areas.stays', detail: 'specs.project.areas.staysDetail', action: 'specs.project.areas.staysAction', prompt: 'specs.project.areas.staysPrompt', skill: REVERSE_ENGINEERING_SOURCE },
  replaced: { label: 'specs.project.areas.replaced', detail: 'specs.project.areas.replacedDetail', action: 'specs.project.areas.replacedAction', prompt: 'specs.project.areas.replacedPrompt', skill: null },
  new: { label: 'specs.project.areas.new', detail: 'specs.project.areas.newDetail', action: 'specs.project.areas.newAction', prompt: 'specs.project.areas.newPrompt', skill: null },
}

/** The words of an area whose old features are listed: its next step is a parity plan, a page of its own. */
const LISTED = { detail: 'specs.project.areas.listedDetail', action: 'specs.project.areas.listedAction' }

/** A row's words, and where its button leads: a page, or null for the agent drawer. */
export function areaStart(step: Pick<ProjectAreaStep, 'answer' | 'listed'>, place: HomePlace): { label: string; detail: string; action: string; href: string | null } {
  const { label, detail, action } = AREA_WORDS[step.answer]
  return step.listed ? { label, ...LISTED, href: parityPath(place.orgSlug, place.projectKey) } : { label, detail, action, href: null }
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** The request of an area's button: what to do, where its code is, and the folder its documents go under. */
export function areaRequest(step: ProjectAreaStep, t: Translate): string {
  return [
    t(AREA_WORDS[step.answer].prompt, { area: step.name }),
    ...(step.paths.length > 0 ? [t('specs.project.areas.promptPaths', { paths: step.paths.join(', ') })] : []),
    ...(step.folder ? [t('specs.project.areas.promptFolder', { folder: step.folder.name })] : []),
  ].join('\n')
}

/** The area's folder in the feature tree, or null while it has none. */
export function areaHref(step: Pick<ProjectAreaStep, 'folder'>, place: HomePlace): string | null {
  return step.folder ? featurePath(place.orgSlug, place.projectKey, step.folder.name) : null
}

/** The block shows while an area has a step, or nobody decided about one. */
export function areasShown(areas: ProjectAreas | null): areas is ProjectAreas {
  return areas !== null && (areas.steps.length > 0 || areas.undecided.length > 0)
}

/** A step the person dismissed on this page, and where it stood: its row says so, with **Undo**. */
export interface DismissedRow {
  step: ProjectAreaStep
  index: number
}

export type AreaRow = { step: ProjectAreaStep; dismissed: boolean }

/** One area with one answer (an area answered again has another step). */
export const areaRowKey = (step: Pick<ProjectAreaStep, 'name' | 'answer'>): string => `${step.answer}:${step.name}`

/** The rows: the server's steps, with the ones dismissed here in their places. A step the server shows again is no longer dismissed. */
export function areaRows(steps: readonly ProjectAreaStep[], dismissed: readonly DismissedRow[]): AreaRow[] {
  const rows: AreaRow[] = steps.map(step => ({ step, dismissed: false }))
  const shown = new Set(steps.map(areaRowKey))
  for (const { step, index } of [...dismissed].sort((a, b) => a.index - b.index)) {
    if (!shown.has(areaRowKey(step))) rows.splice(Math.min(index, rows.length), 0, { step, dismissed: true })
  }
  return rows
}
