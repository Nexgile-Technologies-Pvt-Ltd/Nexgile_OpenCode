/**
 * The New spec dialog's form (SPC-16 step 2): name, type (feature or bug, `SpecTypeToggle`), flow and design level
 * (`SpecFlowPicker`, features only: a bugfix spec always gets the Bugfix flow), description and repository. The checks
 * are SPC-01's (`CreateSpecBody`): a name of 1 to 400 characters on one line, a description of at most 10,000
 * characters whose only control characters are line breaks and tabs. A name with no letter or digit passes here and
 * the server answers 422 `invalid_name` (it cannot make a folder name of it), shown under the name. DOC-1: the
 * features the spec changes (at most 20, ids of the project's feature documents; none is sent as no `features`). RPL-2: a
 * feature spec that moves data can start from the Data migration template.
 */
import type { CreateSpecRequest, SpecProjectRepository, SpecStarterTemplate } from '@nexgile/platform-client'
import type { DesignLevel } from '@nexgile/spec-model/flows'
import type { SpecType } from '@nexgile/spec-model/types'

/** The flows a new feature spec can use (the picker's choices). */
export type FeatureFlow = 'requirements-first' | 'design-first' | 'quick'

export interface NewSpecValues {
  name: string
  type: SpecType
  flow: FeatureFlow
  designLevel: DesignLevel
  description: string
  /** A connected repository's id (`SpecProjectRepository.id`), or null for none. */
  repositoryId: string | null
  /** DOC-1: the feature documents the spec changes. */
  features: string[]
  /** RPL-2: what a feature spec's documents start from; null is the usual templates. */
  template: SpecStarterTemplate | null
  /** DOC-7: the folder it goes into; null for none. */
  folderId: string | null
}

/**
 * The folder that is asked for: none when somebody deleted it meanwhile. While the folders are being read (null), or could not be, it is the one
 * that the person came from: the server knows whether it is there.
 */
export const folderAskedFor = (folderId: string | null, folders: ReadonlyArray<{ id: string }> | null): string | null =>
  folders === null || folders.some((folder) => folder.id === folderId) ? folderId : null

export const NEW_SPEC_DEFAULTS: NewSpecValues = {
  name: '',
  type: 'feature',
  flow: 'requirements-first',
  designLevel: 'high-level',
  description: '',
  repositoryId: null,
  features: [],
  template: null,
  folderId: null,
}

/** The project's repository when it has just one: the form starts with it, since a spec without one is not in the code. */
export function onlyRepository(repositories: readonly Pick<SpecProjectRepository, 'id' | 'removed'>[]): string | null {
  const connected = repositories.filter(r => !r.removed)
  return connected.length === 1 ? connected[0]!.id : null
}

export const SPEC_NAME_MAX = 200
export const SPEC_DESCRIPTION_MAX = 10_000

const CONTROL = /\p{Cc}/u
const CONTROL_EXCEPT_BREAKS = /(?![\t\n\r])\p{Cc}/u

export interface FormFault {
  field: 'name' | 'description'
  key: string
  values?: Record<string, number>
}

/** What stops the form from being sent, field by field (empty when it can be sent). */
export function checkNewSpec(values: Pick<NewSpecValues, 'name' | 'description'>): FormFault[] {
  const faults: FormFault[] = []
  const name = values.name.trim()
  if (name === '') faults.push({ field: 'name', key: 'specs.project.newSpec.nameRequired' })
  else if (name.length > SPEC_NAME_MAX) faults.push({ field: 'name', key: 'specs.project.newSpec.nameTooLong', values: { max: SPEC_NAME_MAX } })
  else if (CONTROL.test(name)) faults.push({ field: 'name', key: 'specs.project.newSpec.nameControl' })
  if (values.description.length > SPEC_DESCRIPTION_MAX) faults.push({ field: 'description', key: 'specs.project.newSpec.descriptionTooLong', values: { max: SPEC_DESCRIPTION_MAX } })
  else if (CONTROL_EXCEPT_BREAKS.test(values.description)) faults.push({ field: 'description', key: 'specs.project.newSpec.descriptionControl' })
  return faults
}

/** The `POST …/specs` body of the form's values. */
export function newSpecBody(values: NewSpecValues): CreateSpecRequest {
  const description = values.description.trim()
  return {
    name: values.name.trim(),
    type: values.type,
    ...(values.type === 'feature' ? { flow: values.flow } : {}),
    ...(values.type === 'feature' && values.flow === 'design-first' ? { designLevel: values.designLevel } : {}),
    ...(description ? { description } : {}),
    repositoryId: values.repositoryId,
    ...(values.type === 'feature' && values.template ? { template: values.template } : {}),
    ...(values.folderId ? { folderId: values.folderId } : {}),
    ...(values.features.length > 0 ? { features: [...new Set(values.features)] } : {}),
  }
}
