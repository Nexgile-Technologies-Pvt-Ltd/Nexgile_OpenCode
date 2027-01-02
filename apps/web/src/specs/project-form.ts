/**
 * The project fields of New project and of the General settings tab (SPC-16 steps 4 and 6): a name of 1 to 120
 * characters on one line, a key (`key-suggest.ts`), a description of at most 2,000 characters (line breaks and tabs
 * allowed), and the visibility: Private (only members) or Organisation (everyone in the organisation can view).
 */
import type { CreateSpecProjectRequest, SpecProject } from '@nexgile/platform-client'
import { keyFault, ownLettersWords } from './key-suggest'
import type { FormFault } from './new-spec-form'

export type Visibility = CreateSpecProjectRequest['visibility']

export interface ProjectValues {
  name: string
  key: string
  description: string
  visibility: Visibility
}

export const PROJECT_NAME_MAX = 120
export const PROJECT_DESCRIPTION_MAX = 2_000

export interface ProjectFault extends Omit<FormFault, 'field' | 'values'> {
  field: 'name' | 'key' | 'description'
  values?: Record<string, string | number>
}

const CONTROL = /\p{Cc}/u
const CONTROL_EXCEPT_BREAKS = /(?![\t\n\r])\p{Cc}/u

/** `kept`: the key that the project has already, which is right also when no new project would get it. */
export function checkProject(values: ProjectValues, options: { checkKey?: boolean; kept?: string } = {}): ProjectFault[] {
  const faults: ProjectFault[] = []
  const name = values.name.trim()
  if (name === '') faults.push({ field: 'name', key: 'specs.project.form.nameRequired' })
  else if (name.length > PROJECT_NAME_MAX) faults.push({ field: 'name', key: 'specs.project.form.nameTooLong', values: { max: PROJECT_NAME_MAX } })
  else if (CONTROL.test(name)) faults.push({ field: 'name', key: 'specs.project.form.nameControl' })
  if (options.checkKey !== false && values.key !== options.kept) {
    const fault = keyFault(values.key)
    const own = ownLettersWords(values.key)
    if (own) faults.push({ field: 'key', ...own })
    else if (fault) faults.push({ field: 'key', key: fault === 'required' ? 'specs.project.form.keyRequired' : 'specs.project.errors.invalidKey' })
  }
  if (values.description.length > PROJECT_DESCRIPTION_MAX) faults.push({ field: 'description', key: 'specs.project.form.descriptionTooLong', values: { max: PROJECT_DESCRIPTION_MAX } })
  else if (CONTROL_EXCEPT_BREAKS.test(values.description)) faults.push({ field: 'description', key: 'specs.project.form.descriptionControl' })
  return faults
}

/** The `POST …/spec-projects` body. */
export function newProjectBody(values: ProjectValues): CreateSpecProjectRequest {
  const description = values.description.trim()
  return { name: values.name.trim(), key: values.key, description: description || null, visibility: values.visibility }
}

/** The General tab of a project: what its first form had, and whether the project says who said something in a meeting (KNW-4). */
export interface GeneralValues extends ProjectValues {
  speakerNames: boolean
}

type GeneralProject = Pick<SpecProject, 'name' | 'key' | 'description' | 'visibility' | 'speakerNames'>

export type ProjectChanges = Partial<{ name: string; key: string; description: string | null; visibility: Visibility; speakerNames: boolean }>

/** The form values of an existing project, for the General tab. */
export function projectValues(project: GeneralProject): GeneralValues {
  return { name: project.name, key: project.key, description: project.description ?? '', visibility: project.visibility, speakerNames: project.speakerNames !== false }
}

/** The `PATCH …/spec-projects/:projectId` body: only the fields that differ from the project (`{}`: nothing to save). */
export function projectChanges(project: GeneralProject, values: GeneralValues): ProjectChanges {
  const changes: ProjectChanges = {}
  const name = values.name.trim()
  if (name !== project.name) changes.name = name
  if (values.key !== project.key) changes.key = values.key
  const description = values.description.trim() || null
  if (description !== ((project.description ?? '').trim() || null)) changes.description = description
  if (values.visibility !== project.visibility) changes.visibility = values.visibility
  if (values.speakerNames !== (project.speakerNames !== false)) changes.speakerNames = values.speakerNames
  return changes
}
