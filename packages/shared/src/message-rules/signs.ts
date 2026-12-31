/** The signs that stand in the place of hidden values: `[email 1 kfzqt]` (CTL-13). Browser-safe: no Node dependencies. */

/** What a sign says of its value, and the kind that this is in the record and in `chat.hidden.kind.*`. As `LABELS` of `@nexgile/agent-runtime` writes them (cloud-runner `message-rules/__tests__/calls.test.ts`). */
export const SIGN_KINDS = {
  card: 'card', iban: 'iban', ssn: 'us_ssn', email: 'email', phone: 'phone', key: 'secret', own: 'own', person: 'name', address: 'address', birthdate: 'birth_date', user: 'user_name', taxid: 'tax_id',
  idnumber: 'national_id', healthid: 'health_id', passport: 'passport', licence: 'driving_licence', plate: 'number_plate', bank: 'bank_code', ip: 'ip_address', mac: 'mac_address', place: 'location',
  device: 'device_number',
} as const satisfies Readonly<Record<string, string>>
const SIGN = new RegExp(String.raw`\[(${Object.keys(SIGN_KINDS).join('|')}) (\d{1,9}(?:\.\d{1,3})?) [bcdfghjkmnpqrstvwxz]{5}\]`, 'g')

export interface SignInText {
  /** As it stands there. */
  sign: string
  kind: (typeof SIGN_KINDS)[keyof typeof SIGN_KINDS]
  number: string
}

/** A text in pieces: what stands there, and its signs. */
export function signPieces(text: string): (string | SignInText)[] {
  if (!text.includes('[')) return text === '' ? [] : [text]
  const pieces: (string | SignInText)[] = []
  let at = 0
  for (const match of text.matchAll(SIGN)) {
    if (match.index > at) pieces.push(text.slice(at, match.index))
    pieces.push({ sign: match[0], kind: SIGN_KINDS[match[1] as keyof typeof SIGN_KINDS], number: match[2]! })
    at = match.index + match[0].length
  }
  if (at < text.length) pieces.push(text.slice(at))
  return pieces
}
/** For a line that names something, as the title of a chat: `Write to […] please`. */
export const withoutSigns = (text: string): string => signPieces(text).map((piece) => (typeof piece === 'string' ? piece : '[…]')).join('')
/** Each sign once. One of before a restart counts too: what it stood for nobody knows any more. */
export const signsOf = (text: string): string[] => [...new Set(signPieces(text).flatMap((piece) => (typeof piece === 'string' ? [] : [piece.sign])))]
