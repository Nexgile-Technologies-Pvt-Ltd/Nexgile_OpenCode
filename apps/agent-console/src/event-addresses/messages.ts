import type { TextKey } from '../i18n/index.ts'

/** What the Runtime says about a field, where the page has words of its own for it. The Runtime speaks English. */
const MESSAGES: ReadonlyArray<readonly [RegExp, TextKey]> = [
  [/^is no value of the workflow/, 'addresses.wrong.noValue'],
  [/^is needed: every run/, 'addresses.form.place.missing'],
  [/^is no place in a message/, 'addresses.wrong.place'],
  [/^has to stand in the message/, 'addresses.wrong.ownPlace'],
  [/^is no name of a header/, 'addresses.wrong.header'],
  [/^is a header that the connection needs/, 'addresses.wrong.takenHeader'],
  [/^is no id of an organisation/, 'addresses.wrong.organization'],
  [/^is no certificate/, 'addresses.wrong.certificate'],
  [/^is missing: the one that has issued/, 'addresses.wrong.names'],
  [/^is missing: to take only some/, 'addresses.form.event.missing'],
  [/^is not signed, so anybody/, 'addresses.wrong.timeNotSigned'],
  [/^has to have \{body\} once/, 'addresses.wrong.signs'],
  [/^names the header of the signature/, 'addresses.wrong.ownHeader'],
  [/^cannot have a colon/, 'addresses.wrong.colon'],
  [/^needs "clientCertificateHeader"/, 'addresses.wrong.noCertificateHeader'],
  [/^would be more than/, 'addresses.wrong.tooMany'],
  [/^No active release of this area has/, 'addresses.wrong.gone'],
  [/^This workflow works in the name of a person/, 'schedules.form.whyNot.needs_person'],
  [/^(is missing|The field ".*" is missing)/, 'starts.field.missing'],
]
export const messageKey = (message: string): TextKey | null => MESSAGES.find(([words]) => words.test(message))?.[1] ?? null
