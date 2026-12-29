/**
 * What a page needs to ask a person for a connection to each database. It is made from the schemas that check the settings, so a further system,
 * or a further field, needs no new page.
 */
import { partsOfKind, type SecretPart, usualWay } from '@nexgile/agent-connectors/secrets'
import { describe, type FormField, formFields } from '../form-fields.ts'
import { FIELDS_OF_WAYS, SqlSettingsSchema, type SystemName } from './settings.ts'
import { SYSTEMS } from './systems.ts'

export interface DatabaseForm {
  system: SystemName
  title: string
  /** The port when nobody writes one, on an encrypted connection. */
  port: number
  /** The usual way first, which nobody has to name. `fields`: those that belong to this way alone, and stand beside its name. */
  signIn: { way: string; secret: SecretPart[]; fields: FormField[] }[]
  /** Without the system, the way to sign in, and the fields that belong to one way. */
  fields: FormField[]
}

export function databaseForms(): DatabaseForm[] {
  return describe(SqlSettingsSchema).oneOf!.map((one) => {
    const { system, sign_in: signIn } = one.properties!
    const name = system!.const as SystemName
    const { title, portOf } = SYSTEMS[name]
    const ofWays = FIELDS_OF_WAYS[name] ?? {}
    const ofOneWay = Object.values(ofWays).flatMap((fields) => Object.keys(fields))
    const all = formFields(one, ['system', 'sign_in'])
    return {
      system: name,
      title,
      port: portOf({} as never),
      signIn: (signIn?.enum ?? [usualWay(name)]).map((way) => ({ way, secret: partsOfKind('sql', { system: name, sign_in: way }), fields: all.flatMap((field) => { const needs = ofWays[way]?.[field.name]; return needs === undefined ? [] : [{ ...field, isRequired: needs }] }) })),
      fields: all.filter((field) => !ofOneWay.includes(field.name)),
    }
  })
}
