/**
 * What a page needs to ask a person for a connection to each database. It is made from the schemas that check the settings, so a further system,
 * or a further field, needs no new page.
 */
import type { SecretPart } from '@nexgile/agent-connectors/secrets'
import { describe, type FormField, formFields } from '../form-fields.ts'
import { secretParts } from './secret.ts'
import { SqlSettingsSchema, type SystemName } from './settings.ts'
import { SYSTEMS } from './systems.ts'

export interface DatabaseForm {
  system: SystemName
  title: string
  /** The port when nobody writes one, on an encrypted connection. */
  port: number
  /** The usual way first. `sign_in` stands in the settings only for another one. */
  signIn: { way: string; secret: SecretPart[] }[]
  /** Without the system and the way to sign in. */
  fields: FormField[]
}

export function databaseForms(): DatabaseForm[] {
  return describe(SqlSettingsSchema).oneOf!.map((one) => {
    const { system, sign_in: signIn } = one.properties!
    const name = system!.const as SystemName
    const { title, portOf } = SYSTEMS[name]
    return {
      system: name,
      title,
      port: portOf({} as never),
      signIn: (signIn?.enum ?? ['password']).map((way) => ({ way, secret: secretParts(way) })),
      fields: formFields(one, ['system', 'sign_in']),
    }
  })
}
