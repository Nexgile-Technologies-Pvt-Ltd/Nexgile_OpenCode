/**
 * Whether a column looks as if it says something about a person. It looks at names, comments and types. When example values were read, one that
 * says who somebody is marks the column too (`aboutPerson`), and none of them is kept.
 *
 * It decides two things: the mark `personal` in the draft, which a person can change, and which columns may give example values. The second
 * is strict: a column gives examples only when it looks like a list of choices, not when it merely does not look personal.
 */
import type { ColumnDescription, TableDescription } from './describe.ts'
import { wordsOf } from './names.ts'

/** Personal wherever they stand. */
const ALWAYS = new Set([
  'email', 'mail', 'phone', 'telephone', 'telefon', 'mobile', 'handy', 'fax', 'firstname', 'lastname', 'surname', 'forename', 'vorname', 'nachname', 'familienname', 'geburtstag', 'geburtsdatum', 'birthday', 'birthdate', 'birth', 'dob', 'gender', 'sex', 'geschlecht',
  'salary', 'wage', 'gehalt', 'lohn', 'iban', 'bic', 'ssn', 'passport', 'reisepass', 'ausweis', 'religion', 'konfession', 'nationality', 'staatsangehoerigkeit', 'staatsangehorigkeit', 'marital', 'familienstand', 'disability', 'behinderung', 'diagnosis', 'diagnose', 'illness', 'krankheit',
  'password', 'passwort', 'passwd', 'pwd', 'secret', 'token', 'pin', 'signature', 'unterschrift', 'fingerprint', 'latitude', 'longitude', 'ip', 'username', 'login', 'logon', 'benutzername', 'anmeldename', 'nickname', 'photo', 'foto', 'street', 'strasse', 'str', 'hausnummer', 'zip', 'postcode', 'postal', 'plz', 'address', 'adresse', 'anschrift', 'creditcard', 'kreditkarte', 'kontonummer', 'steuernummer', 'taxid', 'sozialversicherungsnummer',
])
/** Two words together. */
const PAIRS: readonly (readonly [string, string])[] = [['first', 'name'], ['last', 'name'], ['full', 'name'], ['family', 'name'], ['middle', 'name'], ['maiden', 'name'], ['given', 'name'], ['user', 'name'], ['contact', 'name'], ['contact', 'person'], ['date', 'birth'], ['birth', 'date'], ['card', 'number'], ['tax', 'id'], ['tax', 'number'], ['bank', 'account'], ['account', 'holder'], ['house', 'number'], ['national', 'id'], ['social', 'security'], ['license', 'plate'], ['device', 'id']]
/** In a table about people, these are about a person too. */
const IN_A_TABLE_OF_PEOPLE = new Set(['name', 'name 1', 'title', 'city', 'ort', 'stadt', 'age', 'alter', 'birth', 'initials', 'kurzname', 'anrede', 'salutation'])
const PEOPLE = new Set(['person', 'persons', 'people', 'employee', 'employees', 'staff', 'customer', 'customers', 'client', 'clients', 'contact', 'contacts', 'user', 'users', 'member', 'members', 'patient', 'patients', 'student', 'students', 'candidate', 'candidates', 'applicant', 'applicants', 'driver', 'drivers', 'tenant', 'tenants', 'guest', 'guests', 'mitarbeiter', 'kunde', 'kunden', 'personen', 'personal', 'benutzer', 'ansprechpartner', 'patienten', 'mieter', 'fahrer', 'bewerber', 'mitglied', 'mitglieder', 'lead', 'leads', 'supplier', 'suppliers', 'lieferant', 'lieferanten', 'vendor', 'vendors', 'hr'])
/** Names of SAP and other systems, whose words say nothing. */
const CODES = new Set(['name1', 'name2', 'stras', 'pstlz', 'ort01', 'telf1', 'telf2', 'telfx', 'smtp_addr', 'gbdat', 'vorna', 'nachn', 'gesch', 'stcd1', 'stcd2', 'bankn', 'koinh'])
/** Texts in which people write what they want, also about others. */
export const FREE_TEXT = new Set(['note', 'notes', 'comment', 'comments', 'remark', 'remarks', 'message', 'body', 'text', 'description', 'subject', 'reason', 'feedback', 'bemerkung', 'bemerkungen', 'notiz', 'notizen', 'kommentar', 'nachricht', 'beschreibung', 'betreff', 'grund', 'memo'])

export function looksPersonal(table: Pick<TableDescription, 'name'>, column: Pick<ColumnDescription, 'name' | 'comment'> & Partial<Pick<ColumnDescription, 'kind' | 'aboutPerson'>>): boolean {
  if (column.aboutPerson || CODES.has(column.name.toLowerCase())) return true
  const words = wordsOf(column.name)
  // moved_by, erfasst_von: who did it, in the text that somebody signs with
  if (column.kind === 'text' && words.length > 1 && ['by', 'von'].includes(words.at(-1)!)) return true
  const has = (list: readonly string[]): boolean => list.some((word) => ALWAYS.has(word)) || PAIRS.some(([first, second]) => list.includes(first) && list.includes(second))
  if (has(words) || ALWAYS.has(words.join(''))) return true
  const glued = words.join('')
  if (/(?:vorname|nachname|firstname|lastname|email|telefon|geburts|phone)/.test(glued)) return true
  if (wordsOf(table.name).some((word) => PEOPLE.has(word)) && words.some((word) => IN_A_TABLE_OF_PEOPLE.has(word))) return true
  return column.comment !== undefined && /\b(?:e-?mail|phone number|telephone|first name|last name|full name|date of birth|home address|personal data|gdpr|dsgvo|personenbezogen\w*|vorname|nachname|geburtsdatum|privatadresse|gehalt|salary)\b/i.test(column.comment)
}

/** Whether people write in it what they want, also about others. */
export const mayHoldAnything = (name: string): boolean => wordsOf(name).some((word) => FREE_TEXT.has(word))

/** The name with which somebody signs in. It is about a person, and a company gives it like a number: other tables write it down to say who it was. */
export const isLogin = (column: Pick<ColumnDescription, 'name'>): boolean => /^(?:login|username|loginname|logon|benutzername|anmeldename)$/.test(wordsOf(column.name).join(''))

/** True when the reader may read different values of this column, provided that the area allows examples at all. */
export function mayGiveExamples(table: Pick<TableDescription, 'name'>, column: ColumnDescription): boolean {
  if (column.kind !== 'text' && column.kind !== 'integer' && column.kind !== 'boolean') return false
  if (column.written) return false
  if (column.maxLength !== undefined && column.maxLength > 60) return false
  if (looksPersonal(table, column) || column.masked !== undefined) return false
  return !wordsOf(column.name).some((word) => FREE_TEXT.has(word))
}

/** An email address, an account number, a telephone number, the address of a machine. What a name of a person looks like, no pattern knows. */
const WHO = [/[^\s@]@[^\s@]+\.[^\s@]/, /^[A-Z]{2}\d{2}(?: ?[A-Z\d]){11,30}$/, /^(?:\+|00|\()[\d ()/.-]{6,}$/, /^0\d+[ /-][\d /-]{4,}$/, /^\d{1,3}(?:\.\d{1,3}){3}$/]
export const saysWho = (value: string): boolean => WHO.some((one) => one.test(value.trim()))

/** `DE`, `WH-01`, `EUR`, `in_transit`, `wrong size`, 5: what a person writes into a condition. Everything else could be somebody's name or number. */
export const isShortCode = (value: string): boolean =>
  [...value].length <= 20 && (value.match(/\d/g)?.length ?? 0) <= 6 && /^(?:[\p{Lu}\d]+(?:[-_./][\p{Lu}\d]+)*|[\p{Ll}\d]+(?:[-_ ][\p{Ll}\d]+)*)$/u.test(value)
