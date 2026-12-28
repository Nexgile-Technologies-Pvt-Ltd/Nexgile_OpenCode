/**
 * What a page needs to ask a person for a connection to each database. It is made from the schemas that check the settings, so a further system,
 * or a further field, needs no new page.
 */
import { z } from 'zod'
import { secretParts, type SecretPart } from './secret.ts'
import { SqlSettingsSchema, type SystemName } from './settings.ts'
import { SYSTEMS } from './systems.ts'

export interface FormField {
  /** Its name in the settings. */
  name: string
  type: 'text' | 'number' | 'choice' | 'long_text'
  isRequired: boolean
  choices?: string[]
  least?: number
  most?: number
  longest?: number
}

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

interface Described { type?: string; enum?: string[]; minimum?: number; maximum?: number; maxLength?: number }

export function databaseForms(): DatabaseForm[] {
  const { oneOf } = z.toJSONSchema(SqlSettingsSchema, { io: 'input', unrepresentable: 'any' }) as unknown as { oneOf: { properties: Record<string, Described & { const?: string }>; required: string[] }[] }
  return oneOf.map(({ properties: { system, sign_in: signIn, ...properties }, required }) => {
    const name = system!.const as SystemName
    const { title, portOf } = SYSTEMS[name]
    return {
      system: name,
      title,
      port: portOf({} as never),
      signIn: (signIn?.enum ?? ['password']).map((way) => ({ way, secret: secretParts(way) })),
      fields: Object.entries(properties).map(([field, { type, enum: choices, minimum, maximum, maxLength }]): FormField => ({
        name: field,
        type: choices ? 'choice' : type === 'integer' ? 'number' : field === 'ca' ? 'long_text' : 'text',
        isRequired: required.includes(field),
        ...(choices && { choices }),
        ...(minimum !== undefined && { least: minimum }),
        ...(maximum !== undefined && { most: maximum }),
        ...(maxLength !== undefined && { longest: maxLength }),
      })),
    }
  })
}
