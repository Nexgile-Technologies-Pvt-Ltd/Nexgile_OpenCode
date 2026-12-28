/** What an administrator fills in for a system, such as the name of the site: whether it is right, and the addresses that it makes. */
import { type AppDescription, referencesIn, USUAL_SETTING } from '../schema/index.ts'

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

export interface ExampleSettings {
  app: string
  sign_in: 'key' | { program: { client_id: string } } | { person: { client_id: string } }
  fields?: Record<string, string>
}

/** Settings in the right form, to be filled in: the first way to sign in that the system has, and each field with its example. */
export function exampleSettings({ id, sign_in, settings = {} }: Pick<AppDescription, 'id' | 'sign_in' | 'settings'>): ExampleSettings {
  const client = { client_id: 'the-id-of-your-program' }
  const fields = Object.entries(settings).map(([field, { example }]) => [field, example] as const)
  return { app: id, sign_in: sign_in.key ? 'key' : sign_in.program ? { program: client } : { person: client }, ...(fields.length > 0 && { fields: Object.fromEntries(fields) }) }
}
