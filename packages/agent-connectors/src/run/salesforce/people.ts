/** Contacts and leads: the people who can be in a campaign and get a mail. The first three signs of a number say which of the two it is. */
import { BadInput, NotAllowed } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import type { FunctionParts } from '../index.ts'
import { idsIn } from './many.ts'
import { among, rowsOf } from './records.ts'

export interface Somebody {
  id: string
  kind: 'Contact' | 'Lead'
  name: string
  mail: string | null
  /** "Email Opt Out" */
  wantsNoMail: boolean
  /** Mails to this address have come back. */
  isBounced: boolean
  /** A lead that has become a customer: nothing can be done with it any more. */
  isConverted: boolean
}
const KINDS = { '003': 'Contact', '00Q': 'Lead' } as const
export function kindOfPerson(id: string, what: string): Somebody['kind'] {
  const kind = KINDS[id.slice(0, 3) as keyof typeof KINDS]
  if (!kind) throw new BadInput(`"${id}" in "${what}" is neither a contact nor a lead. The number of a contact begins with 003, that of a lead with 00Q.`)
  return kind
}

/** They in the order of the input, and the numbers behind which nobody stands. `forMail`: also whether they want one, and it has to be known. */
export async function peopleIn(parts: Pick<FunctionParts, 'ask' | 'fields'>, value: Json | undefined, what: string, { forMail = false }: { forMail?: boolean } = {}): Promise<{ ids: string[]; there: Somebody[]; missing: string[] }> {
  const ids = idsIn(value, what)
  const known = new Map<string, Somebody>()
  for (const kind of ['Contact', 'Lead'] as const) {
    const some = ids.filter((id) => kindOfPerson(id, what) === kind)
    if (some.length === 0) continue
    const seen = new Set((await parts.fields(kind)).fields.map(({ name }) => name))
    // without this field nobody knows who wants no mail, and a mail to one of them cannot be taken back
    if (forMail) for (const name of ['Email', 'HasOptedOutOfEmail']) if (!seen.has(name)) throw new NotAllowed(`The account of the connection may not see the field "${name}" of "${kind}" in Salesforce, so nobody knows who wants no mail. An administrator there lets it read this field.`)
    const columns = ['Id', ...['Name', 'Email', 'HasOptedOutOfEmail', 'EmailBouncedReason', ...(kind === 'Lead' ? ['IsConverted'] : [])].filter((name) => seen.has(name))]
    for (const row of await rowsOf(parts, `SELECT ${columns.join(', ')} FROM ${kind} WHERE ${among('Id', some)}`)) known.set(String(inAnswer(row.Id, 'the number of a person')).slice(0, 15), somebody(kind, row))
  }
  return { ids: ids.map((id) => known.get(id.slice(0, 15))?.id ?? id), there: ids.flatMap((id) => known.get(id.slice(0, 15)) ?? []), missing: ids.filter((id) => !known.has(id.slice(0, 15))) }
}
const somebody = (kind: Somebody['kind'], { Id, Name, Email, HasOptedOutOfEmail, EmailBouncedReason, IsConverted }: JsonObject): Somebody => ({
  id: String(Id), kind, name: isText(Name) ? Name : String(Id), mail: isText(Email) ? Email : null, wantsNoMail: HasOptedOutOfEmail === true, isBounced: isText(EmailBouncedReason), isConverted: IsConverted === true,
})
