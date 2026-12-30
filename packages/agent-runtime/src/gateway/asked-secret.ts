/**
 * Whether a system asks a person for something that opens an account or pays: a password, a key, a code of a sign-in, a card. The protocol
 * forbids its servers to ask for that in a form (`elicitation/create`, CNX-11), and one that does it all the same gets no answer from here:
 * what somebody writes into a question stands in the record of the run.
 *
 * It goes by the words, in the languages of the letters that agents read. So it finds an honest question; for the others, the sentence above
 * each form says never to write a password into it.
 */
import type { Json, JsonObject } from '../contracts/index.ts'

const SECRET = [
  'pass(?:word|wd|phrase|code)s?|pwd|credentials|(?:api|access|secret|private|encryption|signing|recovery|ssh) keys?|(?:access|refresh|bearer|session|api|auth) tokens?|(?:client|shared|api) secrets?',
  '(?:one time|otp|totp|2fa|mfa|authenticator|recovery|backup|security) codes?|otp|cvv|cvc|(?:credit|debit) card(?: numbers?)?',
  'passw(?:o|oe|ö)rt(?:er|es|s)?|kennw(?:o|oe|ö)rt(?:er|es|s)?|zugangsdaten|geheimzahl|(?:zugriffs|geheim|api )schlüssel|kreditkarte(?:n ?nummer)?|sicherheitscode|einmalcode',
  'mots? de passe|contraseñas?|parola d ordine|wachtwoord|senha|hasło',
].join('|')
/** What may stand behind it: "Password for the database", "Kennwort des Kontos". With another word it is about something else: "Password policy", "API key owner". */
const OF = '(?:\\d+|again|repeated|for|of|to|from|in|on|and|or|für|von|vom|des|der|zu|zum|zur|und|oder|de|du|del|van|voor|para|do|da)'
const NAMED = new RegExp(`(?:^| )(?:${SECRET})(?:$| ${OF}(?: |$))|^(?:token|secret)$`, 'u')
const VERBS = 'enter|type|type in|give|provide|send|tell|share|supply|what is|what s|what are|gib|geben|nenne|nennen|schick|schicke|schicken|wie ist|wie lautet|was ist'
const ASKED = new RegExp(`(?:^| )(?:${VERBS})(?: [\\p{L}\\p{N}]+){0,5} (?:${SECRET})(?:$|[.]| ${OF} )`, 'u')

/** As words with one space between them: `clientSecret`, `API-Key` and `API_KEY` too. What ends a part of a sentence is a dot. */
const wordsOf = (text: string): string => text.normalize('NFC').replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').toLowerCase().replace(/[.?!,:;()]+/g, '.').replace(/[^\p{L}\p{N}.]+/gu, ' ').replace(/ ?\. ?/g, '.').trim()
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

const isName = (value: Json | undefined): boolean => typeof value === 'string' && NAMED.test(wordsOf(value.slice(0, 300)).replaceAll('.', ' ').trim())
const isSaid = (value: Json | undefined): boolean => typeof value === 'string' && wordsOf(value.slice(0, 5_000)).split('.').some((part) => ASKED.test(part))

/** Only where somebody writes something: a choice, a day or a yes gives nothing away. */
const isWritten = (field: Json): field is JsonObject =>
  isObject(field) && ['string', 'integer', 'number'].includes(field.type as string) && !('enum' in field || 'oneOf' in field) && !['date', 'date-time', 'email', 'uri'].includes(field.format as string)

/** Of one `elicitation/create` of a server. */
export function wantsSecret({ params }: JsonObject): boolean {
  if (!isObject(params) || !isObject(params.requestedSchema) || !isObject(params.requestedSchema.properties)) return false
  const written = Object.entries(params.requestedSchema.properties).flatMap(([name, field]) => (isWritten(field) ? [{ name, field }] : []))
  return written.length > 0 && (isSaid(params.message) || written.some(({ name, field }) => field.format === 'password' || isName(name) || isName(field.title) || isSaid(field.description)))
}
