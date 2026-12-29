/** What a page asks for each document system, made from the schema that checks the settings (docs/agents/document-systems.md). */
import { describe, type FormField, formFields } from '../form-fields.ts'
import { aboutSystem, SYSTEM_NAMES, type SystemName } from '../../knowledge-sources/document-system.ts'
import { DocumentSystemSchema, FIELDS_OF_SYSTEM, WAYS_OF_SYSTEM } from './settings.ts'

export interface DocumentSystemForm {
  system: SystemName
  title: string
  /** Where it is, and what holds for every way to sign in. */
  fields: FormField[]
  /** The usual one first. What a way asks beside the others stands beside `sign_in` in the settings. */
  signIn: Array<{ way: string; fields: FormField[] }>
}

/** Who an app of Microsoft is. A machine that has an identity of its own says that itself. */
const OF_APP = ['tenant', 'client_id']
/** `{ machine: { identity: … } }` in the settings: which one, when the machine has several. */
const IDENTITY = 'identity'

/** The schema is the same as long as the program runs. */
export const documentSystemForms = (): DocumentSystemForm[] => {
  const all = formFields(describe(DocumentSystemSchema))
  return SYSTEM_NAMES.map((system) => {
    const { title } = aboutSystem(system)
    const { needs, may } = FIELDS_OF_SYSTEM[system]
    const named = (names: readonly string[], isRequired: boolean): FormField[] => names.flatMap((name) => all.filter((one) => one.name === name).map((one) => ({ ...one, isRequired })))
    return {
      system,
      title,
      fields: [...named(needs, true), ...named(may.filter((name) => !OF_APP.includes(name)), false)],
      signIn: WAYS_OF_SYSTEM[system].map((way) => ({ way, fields: way === 'machine' ? named(['client_id'], false).map((field) => ({ ...field, name: IDENTITY })) : named(OF_APP.filter((name) => may.includes(name)), true) })),
    }
  })
}
