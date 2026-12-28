/** What a page needs to ask a person for a connection over HTTP, and for each way in which it can sign in (docs/agents/sign-ins.md). */
import { type Described, describe, formField, type FormField, formFields } from '../form-fields.ts'
import { HttpSettingsSchema } from './settings.ts'

export interface HttpWay {
  /** Its name in `sign_in`. */
  way: string
  /** Such as `{ header: X-Api-Key }`: what stands behind the name is the value of the one field, and no object. */
  isOne: boolean
  fields: FormField[]
}
export interface HttpForm {
  /** Without the way to sign in. */
  fields: FormField[]
  signIn: HttpWay[]
  /** Microsoft Entra is OAuth, and of its fields a person knows only the tenant. `{tenant}` in the address stands for it, and `signed` is how it takes a certificate in place of a secret. */
  entra: { token_url: string; signed: { as: 'client'; algorithm: 'PS256'; certificate_as: 'x5t#S256' } }
}
/** https://learn.microsoft.com/entra/identity-platform/certificate-credentials */
const ENTRA: HttpForm['entra'] = { token_url: 'https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token', signed: { as: 'client', algorithm: 'PS256', certificate_as: 'x5t#S256' } }

/** Only whoever runs the machine says who it is in the cloud. */
const ONLY_IN_FILE = ['access']

export function httpForm(): HttpForm {
  const all = describe(HttpSettingsSchema)
  return { fields: formFields(all, ['sign_in']), signIn: all.properties!.sign_in!.anyOf!.flatMap(waysIn), entra: ENTRA }
}

function waysIn({ enum: words, properties = {} }: Described): HttpWay[] {
  if (words) return words.map((way) => ({ way, isOne: false, fields: [] }))
  return Object.entries(properties).map(([way, given]) => (given.properties ? { way, isOne: false, fields: formFields(given, ONLY_IN_FILE) } : { way, isOne: true, fields: [formField(way, given, true)] }))
}
