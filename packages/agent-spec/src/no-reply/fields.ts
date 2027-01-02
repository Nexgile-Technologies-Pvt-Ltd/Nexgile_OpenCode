/** How a system, or whoever has written a package, calls the parts of a mail. */
import { addressesAt } from '../mail-addresses/index.ts'

export const nameOf = (field: string): string => field.normalize('NFD').replace(/[^\p{L}]/gu, '').toLowerCase()
export const FROM = new Set(['from', 'sender', 'fromaddress', 'fromemail', 'senderemail', 'senderaddress', 'absender', 'von', 'expediteur', 'remitente', 'mittente', 'afzender', 'remetente', 'nadawca'])
/** In a ticket the system names whoever waits for the answer, and that is the form as well. */
export const WAITS = new Set(['requester', 'requesteremail', 'reporter', 'reporteremail', 'submitter', 'submitteremail', 'suppliedemail', 'customer', 'customeremail', 'contact', 'contactemail', 'email', 'mail', 'emailaddress', 'mailaddress', 'address', 'kunde', 'kundin', 'kontakt'])
export const ANSWERS_TO = new Set(['answersto', 'replyto', 'replytoaddress', 'replytoaddresses', 'antwortan', 'replyaddress', 'replyemail'])
export const TO = new Set(['to', 'cc', 'bcc', 'recipient', 'recipients', 'mailbox', 'empfanger', 'an', 'kopie'])
export const TEXT = new Set(['text', 'body', 'content', 'message', 'description', 'html', 'nachricht', 'inhalt', 'mailtext', 'messagetext', 'textbody', 'plain', 'plaintext', 'contenu', 'mensaje', 'messaggio', 'bericht', 'mensagem', 'wiadomosc', 'tresc'])
export const NAME = new Set(['fromname', 'sendername'])
export const SUBJECT = new Set(['subject', 'title', 'betreff', 'objet', 'asunto', 'oggetto', 'onderwerp', 'assunto', 'temat'])
export const AUTOMATIC = new Set(['isautomatic'])

export type Fields = Readonly<Record<string, unknown>>
export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
export const addressesIn = (value: unknown): string[] => [...new Set(addressesAt(value).map(({ address }) => address))]
export const under = (fields: Fields, names: ReadonlySet<string>): string[] => [...new Set(Object.entries(fields).flatMap(([name, one]) => (names.has(nameOf(name)) ? addressesIn(one) : [])))]

/** The sender, the receivers, the subject and the text of a mail. Null: it is none. */
export function fieldsOfMail(mail: unknown): { from: string[]; name: string | null; to: string[]; subject: string; text: string } | null {
  if (!isFields(mail)) return null
  const textsOf = (names: ReadonlySet<string>): string[] => Object.entries(mail).flatMap(([name, one]) => (names.has(nameOf(name)) && typeof one === 'string' ? [one] : []))
  // a ticket that somebody has opened by mail names them as the one who asks
  const from = under(mail, FROM)
  return { from: from.length > 0 ? from : under(mail, WAITS), name: textsOf(NAME)[0] ?? null, to: under(mail, TO), subject: textsOf(SUBJECT)[0] ?? '', text: textsOf(TEXT)[0] ?? '' }
}
