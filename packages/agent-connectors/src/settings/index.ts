/** What an administrator fills in for a system, such as the name of the site: whether it is right, and the addresses that it makes. */
import { withSettings } from '../calls/fill.ts'
import { referencesIn, USUAL_SETTING } from '../references.ts'
import type { AppDescription } from '../schema/index.ts'
import { partsFor, type SecretPart } from '../secrets/index.ts'

export interface FieldProblem {
  field: string
  message: string
}

/** What is wrong with these fields for this system, each with its name. */
export function fieldProblems({ name, settings = {}, addresses, sign_in }: Pick<AppDescription, 'name' | 'settings' | 'addresses' | 'sign_in'>, fields: Readonly<Record<string, string>>): FieldProblem[] {
  const inAddress = new Set(referencesIn([addresses, sign_in.consent, sign_in.program]).map(([, field]) => field))
  const problems: FieldProblem[] = Object.keys(fields).filter((field) => !Object.hasOwn(settings, field)).map((field) => ({ field, message: `${name} has no such field.${Object.keys(settings).length === 0 ? ' It needs none.' : ` There ${Object.keys(settings).length === 1 ? 'is' : 'are'} ${Object.keys(settings).map((one) => `"${one}"`).join(', ')}.`}` }))
  for (const [field, { title, example, pattern = USUAL_SETTING }] of Object.entries(settings)) {
    const value = Object.hasOwn(fields, field) ? fields[field]! : undefined
    if (value === undefined || value === '') problems.push({ field, message: `is missing: ${title.en}, such as "${example}".` })
    // nothing that stands in an address may lead to another host, whatever the pattern of the description says
    else if (!new RegExp(pattern).test(value) || (inAddress.has(field) && /[\s/?#@:\\]/.test(value))) problems.push({ field, message: `is not in the form that ${name} needs: ${title.en}, such as "${example}".` })
  }
  return problems
}

/** How a connection signs in: with a key, as a program, with the account to which an administrator of the area agreed, or with that of each person. */
export type SignInWay = 'key' | 'program' | 'area' | 'person'

/** The ways that a system has, the one for most areas first. */
export const waysOf = ({ sign_in: { key, program, consent } }: Pick<AppDescription, 'sign_in'>): SignInWay[] => [
  ...(consent ? (['area', 'person'] as const) : []), ...(program ? (['program'] as const) : []), ...(key ? (['key'] as const) : []),
]

/** What somebody has to give as its secret: a key, a password, or the secret of the program that is registered over there. */
export function secretsOfWay({ sign_in: { key, program, consent } }: Pick<AppDescription, 'sign_in'>, way: SignInWay): SecretPart[] {
  if (way === 'key') return partsFor({ sign_in: key?.as === 'user' ? 'key_as_user' : key?.as })
  const { client_in } = (way === 'program' ? program : consent) ?? {}
  return partsFor({ sign_in: way === 'program' ? { oauth: { client_in } } : { [way]: { client_in } } })
}

export interface ExampleSettings {
  app: string
  sign_in: 'key' | Partial<Record<Exclude<SignInWay, 'key'>, { client_id: string }>>
  fields?: Record<string, string>
}

/** Settings in the right form, to be filled in: each field with its example. Without a way, the one that needs the least before a first try. */
export function exampleSettings({ id, sign_in, settings = {} }: Pick<AppDescription, 'id' | 'sign_in' | 'settings'>, way: SignInWay = sign_in.key ? 'key' : sign_in.program ? 'program' : 'person'): ExampleSettings {
  const fields = Object.entries(settings).map(([field, { example }]) => [field, example] as const)
  return { app: id, sign_in: way === 'key' ? 'key' : { [way]: { client_id: 'the-id-of-your-program' } }, ...(fields.length > 0 && { fields: Object.fromEntries(fields) }) }
}

/**
 * The page of the system on which somebody makes a key, or registers a program and gives it its rights. At some systems it is one of the
 * company's own (`isExample`): before anybody has said the name of the site, its address can only be shown with an example.
 */
export function setUpPage(app: Pick<AppDescription, 'id' | 'sign_in' | 'settings' | 'rights_page'>, way: SignInWay): { address: string; isExample: boolean } {
  const page = way === 'key' && app.sign_in.key ? app.sign_in.key.from : app.rights_page
  const address = withSettings(page, exampleSettings(app, way).fields ?? {}).replaceAll('{client}', '')
  return { address, isExample: referencesIn(page).length > 0 }
}

/** The same as somebody writes it into the settings file of the Runtime, below `connections` of the area. The secret lies outside, and the file names the place. */
export function settingsText(app: Pick<AppDescription, 'id' | 'sign_in' | 'settings'>, { name, way }: { name: string; way: SignInWay }): string {
  const { sign_in, fields = {} } = exampleSettings(app, way)
  const lines = Object.entries(fields).map(([field, value]) => `      ${field}: ${JSON.stringify(value)}`)
  return [
    `${name}:`,
    '  kind: app',
    '  settings:',
    `    app: ${app.id}`,
    `    sign_in: ${sign_in === 'key' ? 'key' : `{ ${way}: { client_id: ${sign_in[way as Exclude<SignInWay, 'key'>]!.client_id} } }`}`,
    ...(lines.length > 0 ? ['    fields:', ...lines] : []),
    `  secret: { env: ${name.toUpperCase().replaceAll('-', '_')}_${way === 'key' ? 'KEY' : 'SECRET'} }`,
  ].join('\n')
}
