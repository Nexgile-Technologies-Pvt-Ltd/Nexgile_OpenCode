/** What a text says of somebody beside their name: the street, the town, the phone, the mail address. Pure. */
import { cleanStreet } from '../clean/places.ts'
import type { MatchRow } from '../fields.ts'

/** So many letters behind a name belong to it, when no other name and no empty line stands between. */
const BEHIND = 320
/** "20457 Hamburg", "D-20457 Hamburg", "00-950 Warszawa", "75008 Paris". */
const CODE_AND_TOWN = /(?<![\p{L}\d])(?:(?:D|DE|F|FR|PL|A|AT|CH|B|BE|NL|L|I|IT|E|ES)[-– ])?(\d{5}|\d{4}(?=[ ]\p{Lu}\p{Ll})|\d{2}-\d{3}|\d{4} ?[A-Z]{2})[ ,]+(\p{Lu}[\p{L}.'’-]+(?:[ ](?:am|an der|ob der|im|a\. ?d\.|a\.|sur|les|la|de|upon)[ ]\p{Lu}?[\p{L}.-]+|[ ]\p{Lu}\p{Ll}[\p{L}-]+)?)/u
/** "London SW1A 1AA", "New York, NY 10001". */
const TOWN_AND_CODE = /(\p{Lu}[\p{L}.'’-]+(?:[ ]\p{Lu}[\p{L}.'’-]+)?),?[ \n]+(?:[A-Z]{2}[ ])?([A-Z]{1,2}\d[\dA-Z]? ?\d[A-Z]{2}|\d{5}(?:-\d{4})?)(?![\p{L}\d])/u
const PHONE = /(?:(?:tel|telefon|phone|fon|t|mobil|mobile|handy|tél|téléphone|telephone|telefono|teléfono|kom)[.:]*[ \t]{0,3}|(?=\+\d))((?:\+|\(?0)[\d ()/.–-]{6,24}\d)/giu
const MAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu

/** A record as the match reads it, of the name and of what stands behind it. `until`: where the next name begins. */
export function besideName(id: string, name: string, text: string, end: number, until: number): MatchRow {
  const behind = text.slice(end, Math.min(until, end + BEHIND))
  const gap = /\n\s*\n/u.exec(behind)
  // under the heading with the name the address can stand after an empty line, when it does so at once
  const near = gap && gap.index > 3 ? behind.slice(0, gap.index) : behind
  const place = CODE_AND_TOWN.exec(near)
  const other = place ? null : TOWN_AND_CODE.exec(near)
  const at = place?.index ?? other?.index ?? -1
  const [code, town] = place ? [place[1]!, place[2]!] : other ? [other[2]!, other[1]!] : [null, null]
  // the street stands in front of the town, between two commas or on a line of its own
  const lines = (at < 0 ? near.slice(0, 120) : near.slice(0, at)).split(/[,;\n|•·]|\s[–-]\s/u).map((line) => line.replace(/^[\s:()"'“”]+|[\s:()"'“”]+$/gu, '')).filter(Boolean)
  const street = lines.findLast((line) => line.length <= 80 && /\d/.test(line) && /\p{L}{3}/u.test(line) && !/@/.test(line) && !/^(?:tel|fax|phone|fon|no|nr|ust|vat|hrb)/iu.test(line) && cleanStreet(line)?.house != null) ?? null
  const phones = [...near.matchAll(PHONE)].map(([, phone]) => phone!)
  const mails = [...near.matchAll(MAIL)].map(([mail]) => mail)
  return [id, name, at < 0 && street !== null && !/str|weg|platz|allee|street|road|rue|avenue|ul\./iu.test(street) ? null : street, code, town, null, phones.length === 0 ? null : phones.join(', '), mails.length === 0 ? null : mails.join(', '), null, null]
}
