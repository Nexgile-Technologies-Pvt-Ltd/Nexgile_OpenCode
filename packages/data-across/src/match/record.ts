/** A record with its fields cleaned, as the comparison needs it. What counts as empty is null. Pure. */
import { cleanName, isShortFor, type CleanName } from './clean/names.ts'
import { type CleanStreet, cleanCountry, cleanPostalCode, cleanStreet, cleanTown } from './clean/places.ts'
import { type CleanMail, cleanMail, phonesIn } from './clean/reach.ts'
import { cleanDay, cleanNumber, isNothing } from './clean/nothing.ts'
import { type Field, FIELDS, type MatchRow } from './fields.ts'

export interface CleanRecord {
  name: CleanName | null
  street: CleanStreet | null
  code: string | null
  town: string | null
  country: string | null
  phones: readonly string[]
  mails: readonly CleanMail[]
  born: string | null
  number: string | null
}

const at = Object.fromEntries(FIELDS.map((field, place) => [field, place + 1])) as Record<Field, number>

export function cleanRecord(row: MatchRow): CleanRecord {
  const said = (field: Field): string | null => {
    const value = row[at[field]]
    return value === null || value === undefined || value.length > 1_000 || isNothing(value) ? null : value
  }
  const with_ = <T>(field: Field, clean: (text: string) => T | null): T | null => { const text = said(field); return text === null ? null : clean(text) }
  return {
    name: with_('name', cleanName), street: with_('street', cleanStreet), code: with_('postalCode', cleanPostalCode), town: with_('town', cleanTown), country: with_('country', cleanCountry),
    phones: with_('phone', phonesIn) ?? [], mails: with_('mail', (text) => text.split(/[,;|\s]+/u).flatMap((part) => cleanMail(part) ?? [])) ?? [], born: with_('born', cleanDay), number: with_('number', cleanNumber),
  }
}
export { isShortFor }
