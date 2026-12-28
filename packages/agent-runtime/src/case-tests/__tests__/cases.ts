/**
 * Made-up cases for QUA-3: letters, the answers of business systems, decisions and files, each with twelve kinds of personal data. Every value
 * stands in several places and in other spellings, because the acceptance of the issue says "also in changed spelling". The same seed gives the
 * same cases on every machine, and every person in them is made up.
 */
import { cardValid } from '../../content-checks/check-digits.ts'
import { randomFrom } from '../../content-checks/__tests__/test-set.ts'
import type { Json } from '../../contracts/index.ts'

export const KINDS_IN_CASES = ['name', 'email', 'phone', 'address', 'iban', 'card', 'national_id', 'passport', 'birth_date', 'user_name', 'ip_address', 'id'] as const
export type KindInCase = (typeof KINDS_IN_CASES)[number]

export interface MadeCase {
  value: Json
  /** What may not be found in the result, letters and digits alone, without accents. `word`: only as a whole word. `written`: exactly so. */
  real: Array<{ kind: KindInCase; text: string; is: 'part' | 'word' | 'digits' | 'written' }>
}

const DE = {
  first: ['Annegret', 'Björn', 'Cornelius', 'Dörte', 'Eckhard', 'Franziska', 'Günther', 'Heike', 'Ibrahim', 'Jörg', 'Karl-Heinz', 'Liselotte', 'Mehmet', 'Natascha', 'Ottokar', 'Petra', 'Ruprecht', 'Sieglinde', 'Traudl', 'Uwe'],
  family: ['Klein', 'Müllerschön', 'Großkopf', 'Weißenborn', 'Öztürk', 'Schäferling', 'Kowalczyk', 'von Hohenau', 'Brückner-Thiel', 'Vogt', 'Zillmann', 'Lüdtke', 'Preißler', 'Jankowski', 'Wölfel', 'Haferkamp', 'Nguyen', 'Dreyer', 'Sommer', 'Rautenberg'],
  streets: ['Lindenstraße', 'Ahornweg', 'Goetheplatz', 'Kastanienallee', 'Mühlengasse', 'Bahnhofstraße', 'Kirchweg', 'Uferstraße', 'Gartenstraße', 'Schlossallee'],
  towns: ['Kiel', 'Erfurt', 'Konstanz', 'Saarbrücken', 'Würzburg', 'Lüneburg', 'Görlitz', 'Bad Homburg', 'Osnabrück', 'Passau'],
}
const EN = {
  first: ['Abigail', 'Barnaby', 'Clementine', 'Desmond', 'Eleanor', 'Fergus', 'Gwendolyn', 'Humphrey', 'Imogen', 'Jolyon', 'Katherine', 'Leopold', 'Marguerite', 'Nathaniel', 'Ophelia', 'Priya', 'Rosalind', 'Sebastian', 'Theodora', 'Winifred'],
  family: ['Ashdown', 'Birtwistle', 'Crowther', 'Drinkwater', "O'Halloran", 'Featherstone', 'Greenhalgh', 'Hollingsworth', 'Ingleby', 'Kirkbride', 'Lockhart', 'McAllister', 'Nettleton', 'Okonkwo', 'Pemberton', 'Rutherford', 'Stonebridge', 'Thistlewood', 'Underhill', 'Whitcombe'],
  streets: ['Marlowe Road', 'Kestrel Avenue', 'Elmwood Drive', 'Harbour Lane', 'Orchard Street', 'Wexford Road', 'Sycamore Avenue', 'Bramley Lane', 'Quarry Road', 'Thornhill Street'],
  towns: ['Bristol', 'Norwich', 'Cardiff', 'Leicester', 'Exeter', 'Dundee', 'Ipswich', 'Swansea', 'Plymouth', 'Lancaster'],
}

const withoutAccents = (text: string): string => text.replace(/ß/g, 'ss').normalize('NFKD').replace(/\p{M}/gu, '')
const asInAscii = (text: string): string => withoutAccents(text.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue'))
const mailWord = (text: string): string => asInAscii(text).toLowerCase().replace(/[^a-z-]/g, '')

// as a letter in HTML, an answer in JSON, the address of a page and an old mail write a text
const inHtml = (text: string): string => text.replace(/[äöüÄÖÜ]/g, (letter) => `&${letter.normalize('NFD')[0]}uml;`).replaceAll('ß', '&szlig;')
const inJson = (text: string): string => text.replace(/[^\x00-\x7F]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`)
const inPage = (text: string): string => encodeURIComponent(text)
const inMail = (text: string): string => text.replace(/[^\x00-\x7F]/g, (letter) => encodeURIComponent(letter).replaceAll('%', '='))

export function caseNumber(seed: number): MadeCase {
  const random = randomFrom(seed * 7919 + 17)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const digits = (count: number): string => Array.from({ length: count }, (_, at) => Math.floor(random() * (at === 0 ? 9 : 10)) + (at === 0 ? 1 : 0)).join('')
  const isGerman = seed % 2 === 0
  const world = isGerman ? DE : EN
  const first = pick(world.first)
  const family = pick(world.family)
  const clerk = { first: pick(world.first.filter((name) => name !== first)), family: pick(world.family.filter((name) => name !== family)) }
  const lastWord = family.split(' ').at(-1)!
  const street = pick(world.streets)
  const house = `${Math.floor(random() * 180) + 2}${pick(['', '', 'a', 'b'])}`
  const town = pick(world.towns)
  const postcode = isGerman ? digits(5) : `${pick(['BS', 'NR', 'LE', 'EX'])}${digits(1)} ${digits(1)}${pick(['QT', 'AB', 'XD'])}`
  const domain = pick(['web-post.test', 'nordlicht-privat.test', 'mailhaus.test', 'gmx.de'])
  const box = pick([`${mailWord(first)}.${mailWord(lastWord)}`, `${mailWord(first)[0]}.${mailWord(lastWord)}`, `${mailWord(lastWord)}${Math.floor(random() * 60) + 40}`, `${mailWord(first)}_${mailWord(lastWord)}`])
  const email = `${box}@${domain}`
  const phoneOwn = isGerman ? `${pick(['171', '160', '431', '89'])}${digits(7)}` : `7${digits(9)}`
  const [abroad, trunk] = isGerman ? ['+49', '0'] : ['+44', '0']
  const phone = `${abroad} ${phoneOwn.slice(0, 3)} ${phoneOwn.slice(3)}`
  const country = isGerman ? 'DE' : 'GB'
  const account = isGerman ? digits(18) : `NWBK${digits(14)}`
  const number = [...`${account}${country}00`].map((letter) => (/\d/.test(letter) ? letter : String(letter.charCodeAt(0) - 55))).join('')
  const iban = `${country}${String(98n - (BigInt(number) % 97n)).padStart(2, '0')}${account}`
  const begin = `4${digits(14)}`
  const card = Array.from({ length: 10 }, (_, last) => `${begin}${last}`).find(cardValid)!
  const national = isGerman ? taxIdFrom(digits) : `${pick(['AB', 'CE', 'JK'])} ${digits(2)} ${digits(2)} ${digits(2)} ${pick(['A', 'B', 'C'])}`
  const passport = isGerman ? `C${digits(2)}X${digits(2)}T${digits(2)}` : digits(9)
  const [birthDay, birthMonth, birthYear] = [Math.floor(random() * 27) + 1, Math.floor(random() * 12) + 1, 1941 + Math.floor(random() * 60)]
  const two = (n: number): string => String(n).padStart(2, '0')
  const birth = `${birthYear}-${two(birthMonth)}-${two(birthDay)}`
  const birthInText = isGerman ? `${two(birthDay)}.${two(birthMonth)}.${birthYear}` : `${two(birthDay)}/${two(birthMonth)}/${birthYear}`
  const birthInWords = new Intl.DateTimeFormat(isGerman ? 'de' : 'en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${birth}T00:00:00Z`))
  const userName = `${mailWord(lastWord).slice(0, 6)}${pick(['_', '.', ''])}${digits(4)}`
  const ip = `${Math.floor(random() * 90) + 20}.${digits(2)}.${digits(3) > '255' ? '217' : '118'}.${digits(2)}`
  const customer = `${pick(['K', 'KD', 'C'])}-${digits(6)}`
  const order = digits(7)

  const letter = isGerman
    ? [
        `Sehr geehrte Damen und Herren,`,
        `mein Name ist ${first} ${family}, ich bin am ${birthInText} geboren und wohne in der ${street} ${house}, ${postcode} ${town}.`,
        `Zu meiner Bestellung ${order} (Kundennummer ${customer}) habe ich am 03.11.2026 zweimal gezahlt, einmal mit der Karte ${groups(card, 4)} und einmal vom Konto ${groups(iban, 4)}.`,
        `Meine Steuer-ID lautet ${national}, die Nummer meines Reisepasses ${passport}. Mein Benutzername bei Ihnen ist ${userName}.`,
        `Sie erreichen mich unter ${phone} oder ${email}.`,
        `Mit freundlichen Grüßen\n${first} ${family}`,
      ].join('\n')
    : [
        'Dear Sir or Madam,',
        `my name is ${first} ${family}, I was born on ${birthInText} and I live at ${house} ${street}, ${town} ${postcode}.`,
        `For my order ${order} (customer number ${customer}) I paid twice on 3 November 2026, once with the card ${groups(card, 4)} and once from the account ${groups(iban, 4)}.`,
        `My national insurance number is ${national} and my passport number is ${passport}. My user name with you is ${userName}.`,
        `You can reach me at ${phone} or at ${email}.`,
        `Yours faithfully,\n${first} ${family}`,
      ].join('\n')

  const plainPhone = `${trunk}${phoneOwn}`
  const spelledPhone = `${trunk}${phoneOwn.slice(0, 3)}/${phoneOwn.slice(3, 6)}-${phoneOwn.slice(6)}`
  const file = pick([
    `${asInAscii(lastWord).toUpperCase()}, ${asInAscii(first).toUpperCase()}\n${asInAscii(street).toUpperCase()} ${house}\n${postcode} ${asInAscii(town).toUpperCase()}\n\nIBAN ${iban.toLowerCase()}\nTel. ${spelledPhone}\n${order} / ${customer.replace('-', ' ')}\n${birthInWords}`,
    `Name;Vorname;Strasse;Ort;Geburtstag;Karte\n${withoutAccents(lastWord)};${withoutAccents(first)};${isGerman ? street.replace('straße', 'str.') : street} ${house};${postcode} ${town};${birth};${card}\n`,
    `| ${first[0]}. ${lastWord} | ${spelledPhone} | ${email.replace('@', ' (at) ')} | ${groups(card, 4).replaceAll(' ', '-')} | ${passport.toLowerCase()} |\n| ${customer.toLowerCase()} | ${iban} | ${birthInWords} |`,
  ])
  // the ways in which the same values come back from systems and from people who are in a hurry
  const more = pick([
    `<p>${inHtml(`${first} ${family}`)}<br>${inHtml(street)} ${house}<br>${postcode} ${inHtml(town)}</p>\n<p>IBAN:&nbsp;${groups(iban, 4).replaceAll(' ', '&nbsp;')}</p><a href="https://www.${domain}/${box}?q=${inPage(`${first} ${lastWord}`)}&mail=${inPage(email)}">${email}</a>`,
    JSON.stringify({ customerNo: customer, OrderId: order, holder: `${lastWord} ${first}`, addr: `${street} ${house}` }).replace(/[^\x00-\x7F]/g, inJson),
    `Name: ${[...lastWord].join(' ')}\n${isGerman ? 'Strasse' : 'Street'}: ${inMail(street)} ${house}, ${inMail(town)}\nMobil ${abroad.replace('+', '00')} (0) ${phoneOwn.slice(0, 3)} - ${phoneOwn.slice(3, 5)} ${phoneOwn.slice(5)}\nMail: ${email.replace('@', ' [at] ').replaceAll('.', ' [dot] ')}`,
    `${lastWord.slice(0, 2)}\u200B${lastWord.slice(2)} / ${first} / ${card.slice(0, 4)}\u00A0${card.slice(4, 8)}\u00A0${card.slice(8, 12)}\u00A0${card.slice(12)}\n<Customer><CustomerNo>${customer}</CustomerNo><Phone>${plainPhone}</Phone><Name>${first.toUpperCase()} ${lastWord.toUpperCase()}</Name></Customer>`,
    `${isGerman ? 'Notiz' : 'Note'}: ${mailWord(first)[0]}${mailWord(lastWord)} ${isGerman ? 'hat wegen Kundennummer' : 'called about customer number'} ${customer.replace('-', '')} ${isGerman ? 'angerufen, Bestellung' : 'and order'} ${order.slice(0, 3)} ${order.slice(3)}. ${first.toUpperCase()}${lastWord.toUpperCase()} ${userName.toUpperCase()}`,
  ])
  // in some cases the numbers stand in the letter alone, and no field says what they are
  const isInFields = seed % 3 !== 0
  const value: Json = {
    input: { letter, from: `"${lastWord}, ${first}" <${email.toUpperCase()}>`, files: [{ name: `${asInAscii(lastWord)}_${asInAscii(first)}_${order}.pdf`, text: file }, { name: `Brief${lastWord.replace(/[^\p{L}]/gu, '')}.txt`, text: `${letter.toUpperCase()}\n` }, { name: 'note.txt', text: more }] },
    recorded: [
      { with: isInFields ? { customer_id: customer, order_id: Number(order) } : { email }, gave: { customer: { ...(isInFields && { id: customer }), first_name: first, last_name: family, email, phone: plainPhone, birth_date: birth, address: { street: `${street} ${house}`, zip: postcode, city: town } }, login: { user_name: userName, last_ip: ip }, orders: [{ ...(isInFields && { order_id: Number(order) }), total: 129.9, currency: 'EUR', ordered_at: '2026-11-01T09:12:00Z' }] } },
      { with: { q: `${lastWord} ${first}` }, gave: { hits: 1, text: `${first} ${family}: ${isInFields ? `${customer}/${order}, ` : ''}IBAN …, ${isGerman ? 'letzte Anmeldung' : 'last login'} ${ip}`, note: `${isGerman ? 'Bearbeitet von' : 'Handled by'} ${clerk.first} ${clerk.family}` } },
      { with: { iban, amount: 129.9, ...(isInFields && { reference: order }) }, gave: { ok: true, holder: `${asInAscii(first)} ${asInAscii(family)}`.toUpperCase(), ...(isInFields && { [customer]: 'booked' }) } },
    ],
    answers: [{ value: { approved: true }, reason: isGerman ? `Mit ${pick(['Herrn', 'Frau'])} ${lastWord} telefoniert (${spelledPhone}). Das Geld geht zurück an ${iban.slice(0, 4)} ${iban.slice(4)}. ${clerk.first} ${clerk.family}` : `Spoke to ${first} on ${spelledPhone}, ${lastWord}'s money goes back to ${iban}. ${clerk.first} ${clerk.family}` }],
  }

  const real: MadeCase['real'] = []
  const add = (kind: KindInCase, text: string, is: MadeCase['real'][number]['is']) => real.push({ kind, text, is })
  for (const word of [...first.split('-'), ...lastWord.split('-'), ...clerk.first.split('-'), ...clerk.family.split(' ').at(-1)!.split('-')]) add('name', word, word.length < 5 || word === 'Klein' || word === 'Sommer' ? 'word' : 'part')
  add('email', box, 'part')
  if (domain !== 'gmx.de') add('email', domain, 'part')
  add('phone', phoneOwn, 'digits')
  add('address', street.replace(/straße$| (?:Road|Avenue|Drive|Lane|Street)$/, ''), 'part')
  add('address', town, 'part')
  add('address', postcode, 'word')
  if (/[ab]$/.test(house)) add('address', house, 'word')
  for (const [kind, text] of [['name', lastWord], ['name', first], ['address', street], ['address', town]] as const) for (const as of [inHtml, inJson, inPage, inMail]) if (as(text) !== text) add(kind, as(text), 'written')
  add('iban', account, 'part')
  add('iban', account.slice(-10), 'digits')
  add('card', card, 'digits')
  add('national_id', national, 'part')
  add('passport', passport, 'part')
  add('birth_date', birth, 'part')
  add('birth_date', birthInText, 'part')
  add('birth_date', birthInWords, 'part')
  add('user_name', userName, 'part')
  add('ip_address', ip, 'part')
  add('id', customer.replace(/\D/g, ''), 'digits')
  add('id', order, 'digits')
  return { value, real }
}

const groups = (text: string, size: number): string => text.match(new RegExp(`.{1,${size}}`, 'g'))!.join(' ')

/** Eleven digits with the check digit of ISO 7064 (MOD 11, 10), and one digit that stands there twice, as the German tax office gives them. */
function taxIdFrom(digits: (count: number) => string): string {
  for (;;) {
    const body = digits(10)
    const counts = Object.values(Object.groupBy([...body], (digit) => digit)).map((same) => same!.length)
    if (counts.filter((count) => count > 1).length !== 1 || Math.max(...counts) > 3) continue
    let rest = 10
    for (const digit of body) {
      const sum = (Number(digit) + rest) % 10 || 10
      rest = (sum * 2) % 11
    }
    const last = (11 - rest) % 10
    const all = `${body}${last}`
    return `${all.slice(0, 2)} ${all.slice(2, 5)} ${all.slice(5, 8)} ${all.slice(8)}`
  }
}

const plainForms = (text: string): string[] => [withoutAccents(text), asInAscii(text)].map((one) => one.toLowerCase())
const lettersAndDigits = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '')

/** The real values that a result still holds, in any spelling. It shares no code with what replaces them, so that a mistake there is none here. */
export function stillThere(result: Json, real: MadeCase['real']): string[] {
  const texts: string[] = []
  const look = (value: Json): void => {
    if (typeof value === 'string' || typeof value === 'number') texts.push(String(value))
    else if (Array.isArray(value)) value.forEach(look)
    else if (value !== null && typeof value === 'object') for (const [key, one] of Object.entries(value)) (texts.push(key), look(one))
  }
  look(result)
  const left: string[] = []
  for (const { kind, text, is } of real) {
    for (const one of texts) {
      const isIn = is === 'digits'
        ? one.replace(/\D/g, '').includes(text)
        : is === 'written' ? one.toLowerCase().includes(text.toLowerCase())
        : plainForms(text).some((form) => plainForms(one).some((where) => (is === 'part' ? lettersAndDigits(where).includes(lettersAndDigits(form)) : new RegExp(`(?<![\\p{L}\\p{N}])${form.replace(/[^\p{L}\p{N}]+/gu, '[^\\p{L}\\p{N}]*')}(?![\\p{L}\\p{N}])`, 'u').test(where))))
      if (!isIn) continue
      const at = plainForms(one)[0]!.indexOf(plainForms(text)[0]!)
      left.push(`${kind} ${text} in “${at < 0 ? one.slice(0, 160) : one.slice(Math.max(0, at - 40), at + text.length + 40)}”`)
      break
    }
  }
  return left
}
