/** How somebody is reached: phones and mail addresses. "040/12 34-711", "+49 (0)40 1234 711" and "0049401234711" are one number. Pure. */
import { even } from './letters.ts'

/** The numbers of countries, the longest first. */
const COUNTRIES = ['351', '352', '353', '354', '356', '357', '358', '359', '370', '371', '372', '373', '375', '380', '381', '385', '386', '387', '389', '420', '421', '20', '27', '30', '31', '32', '33', '34', '36', '39', '40', '41', '43', '44', '45', '46', '47', '48', '49', '52', '54', '55', '61', '62', '64', '65', '66', '81', '82', '84', '86', '90', '91', '92', '98', '1', '7']
const FEWEST_DIGITS = 6

/** A number without the country and without the zero for calls inside of it. Null: it is none. */
export function cleanPhone(text: string): string | null {
  // in Germany the number of the desk stands behind the one of the company and is a part of it; elsewhere somebody asks for it after the call was taken
  const said = even(text).replace(/(?:ext\.?|extension|x|poste|wew\.?)\s*\d{1,5}\s*$/u, '').replace(/(?:durchwahl|dw\.?)\s*(?=\d{1,5}\s*$)/u, '')
  // "+49 (0)40": the zero is for those who call from inside
  const isAbroad = /^[^\d]*(?:\+|00)\s*\(?[1-9]/u.test(said)
  let digits = said.replace(isAbroad ? /\(0\)/u : /(?!)/u, '').replace(/\D/g, '')
  if (isAbroad) {
    digits = digits.replace(/^00/, '')
    const country = COUNTRIES.find((number) => digits.startsWith(number))
    if (country !== undefined) digits = digits.slice(country.length)
    digits = digits.replace(/^0(?=\d{6})/, '')
  } else digits = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits.replace(/^0(?=\d)/, '')
  // one digit again and again, and the ones that stand beside each other on a keyboard, are what somebody types into a field that has to be filled
  if (digits.length < FEWEST_DIGITS || digits.length > 15 || /^(\d)\1+$/.test(digits) || '1234567890123'.startsWith(digits) || '9876543210'.startsWith(digits)) return null
  return digits
}
/** Several in one field: "040 1234, 0171 2345". */
export const phonesIn = (text: string): string[] => [...new Set(text.split(/[,;|\n]|\s(?:oder|or|ou|lub|und|and)\s/u).flatMap((part) => cleanPhone(part) ?? []))]

/** Where everybody can have an address, so the part behind the @ says nothing. */
const FOR_EVERYBODY = new Set('gmail.com googlemail.com outlook.com outlook.de outlook.fr hotmail.com hotmail.de hotmail.fr hotmail.co.uk live.com live.de live.fr live.co.uk msn.com yahoo.com yahoo.de yahoo.fr yahoo.co.uk ymail.com icloud.com me.com mac.com aol.com aol.de proton.me protonmail.com gmx.de gmx.net gmx.at gmx.com web.de t-online.de freenet.de arcor.de posteo.de mailbox.org 1und1.de online.de vodafone.de kabelmail.de orange.fr wanadoo.fr free.fr laposte.net sfr.fr neuf.fr bbox.fr numericable.fr btinternet.com sky.com virginmedia.com talktalk.net ntlworld.com blueyonder.co.uk wp.pl onet.pl onet.eu interia.pl interia.eu o2.pl op.pl poczta.onet.pl gazeta.pl tlen.pl comcast.net verizon.net att.net sbcglobal.net cox.net charter.net bellsouth.net'.split(' '))

export interface CleanMail {
  /** The whole address. */
  whole: string
  /** What stands before the @. */
  person: string
  /** The company's own name on the internet. Null: everybody can have an address there. */
  company: string | null
}
/** Null: it is none. */
export function cleanMail(text: string): CleanMail | null {
  const found = /([^\s<>,;:"'()[\]]+)@([\p{L}\p{N}.-]+\.\p{L}{2,})/u.exec(even(text).replace(/^mailto:/, ''))
  if (!found) return null
  const domain = found[2]!.replace(/^www\./, '').replace(/^googlemail\.com$/, 'gmail.com')
  let person = found[1]!.replace(/\+.*$/, '')
  if (domain === 'gmail.com') person = person.replaceAll('.', '')
  if (person === '' || /^(?:no-?reply|nomail|none|keine|unknown|unbekannt|test|dummy|brak|n\/?a)$/.test(person)) return null
  return { whole: `${person}@${domain}`, person, company: FOR_EVERYBODY.has(domain) ? null : domain }
}
