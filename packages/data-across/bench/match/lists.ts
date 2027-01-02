/**
 * Two lists of customers whose truth is known: the one of a CRM, looked after by people of sales, and the one of a support system, in which everybody types what they know. Companies and people of five countries,
 * with the mistakes that such systems have. Made by chance from a number, so everybody gets the same. None of the numbers is given out by a network, and no address can get mail.
 */
import type { MatchRow } from '../../src/match/index.ts'
import { Chance } from './chance.ts'
import { COMPANY_FORMS, FIRST, LAST, type Land, PROVIDERS, SOUNDS, STREETS, TOWNS, TRADES } from './words.ts'

/** What makes a record hard, for the numbers of a measurement. */
export type Trap = 'group' | 'family' | 'same_house' | 'moved' | 'renamed' | 'double' | 'tried' | 'reception' | 'plain'

interface Thing {
  id: number
  land: Land
  person: { first: string; last: string; woman: boolean; age: '' | 'jun.' | 'sen.' } | null
  company: { words: string[]; trade: [string, string?] | null; form: [number, ...string[]] } | null
  street: string
  house: string
  code: string
  town: [name: string, code: string, other?: string]
  phone: { area: string; number: string }
  mobile: string
  domain: string
  mailbox: string
  born: string
  trap: Trap
  /** It is beside this one: a company of its group, somebody of its family, somebody in its house. */
  beside: number | null
}

export interface MadeLists {
  left: MatchRow[]
  right: MatchRow[]
  /** The key of the right side for a key of the left side. One that is not in it has no partner. */
  truth: Map<string, string>
  /** What makes a record of the left side hard. */
  traps: Map<string, Trap>
  /** Keys of the right side that are beside the thing of a left one, and are another thing. */
  beside: Map<string, string[]>
}

export interface ListsOf {
  seed: number
  left?: number
  right?: number
  /** So many are in both. */
  both?: number
  /** The share of people among them. The others are companies. */
  people?: number
  /** Only of these countries. */
  lands?: Land[]
  /** With the day of birth of people, as a clinic or an insurance has it. */
  withBorn?: boolean
}

const plain = (text: string): string => text.toLowerCase().replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss').replaceAll('ł', 'l').replaceAll('ı', 'i').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '')
const SHORT: Readonly<Record<string, string>> = { Thomas: 'Tom', Michael: 'Mike', Robert: 'Bob', William: 'Bill', Elizabeth: 'Liz', Katharina: 'Kathrin', Stefan: 'Stephan', Matthew: 'Matt', Andrew: 'Andy', Christopher: 'Chris', Patricia: 'Pat', Daniel: 'Dan', Małgorzata: 'Gosia', Katarzyna: 'Kasia', Tomasz: 'Tomek', Philipp: 'Philip', Günther: 'Günter', Steven: 'Steve', Jennifer: 'Jen', Deborah: 'Debbie' }

function makeThings(chance: Chance, { left, right, both, people, lands }: Required<Omit<ListsOf, 'seed' | 'withBorn'>>): Thing[] {
  const things: Thing[] = []
  // a name on the internet belongs to one company, and a mailbox to one person: who comes later has to take another one
  const taken = new Set<string>()
  const own = (one: Thing): Thing => {
    const place = () => (one.company ? one.domain : `${one.mailbox}@${one.domain}`)
    for (let more = 2; taken.has(place()); more++) {
      if (one.company) one.domain = `${one.domain.replace(/(?:-\d+)?\.test$/, '')}-${more}.test`
      else one.mailbox = `${one.mailbox.replace(/-\d+$/, '')}-${more}`
    }
    taken.add(place())
    return one
  }
  const all = left + right - both
  while (things.length < all) {
    const land = chance.one(lands)
    const one = own(makeThing(chance, things.length, land, chance.is(people)))
    things.push(one)
    // one of fifteen has something beside it that is no partner: here the mistakes are made
    if (things.length < all && chance.is(1 / 15)) things.push(beside(chance, things.length, one))
  }
  return things
}

function makeThing(chance: Chance, id: number, land: Land, isPerson: boolean): Thing {
  const woman = chance.is(0.5)
  const person = isPerson ? { first: chance.often(woman ? FIRST[land].women : FIRST[land].men), last: lastOf(chance, land, woman), woman, age: '' as const } : null
  const company = isPerson ? null : makeCompany(chance, land)
  const town = chance.one(TOWNS[land])
  const name = company ? company.words.join('-') : `${person!.first}.${person!.last}`
  const domain = company ? `${plain(name)}${chance.is(0.4) && company.trade ? `-${plain(company.trade[0])}` : ''}.test` : chance.one(PROVIDERS[land])
  return {
    id, land, person, company, street: chance.one(STREETS[land]), house: `${chance.between(1, chance.is(0.8) ? 90 : 320)}${chance.is(0.08) ? chance.one(['a', 'b', 'c']) : ''}`, code: makeCode(chance, land, town[1]), town,
    phone: { area: String(chance.between(20, 999)), number: `1${String(chance.below(1_000_000)).padStart(6, '0')}` }, mobile: `1${String(chance.below(100_000_000)).padStart(8, '0')}`,
    domain, mailbox: company ? chance.one(['info', 'kontakt', 'office', 'contact', 'mail', 'biuro', 'sales']) : mailboxOf(chance, person!), born: `${chance.between(1938, 2004)}-${String(chance.between(1, 12)).padStart(2, '0')}-${String(chance.between(1, 28)).padStart(2, '0')}`, trap: 'plain', beside: null,
  }
}
const lastOf = (chance: Chance, land: Land, woman: boolean): string => {
  const last = chance.often(LAST[land])
  return woman && land === 'PL' ? last.replace(/ski$/, 'ska').replace(/cki$/, 'cka') : last
}
const mailboxOf = (chance: Chance, { first, last }: { first: string; last: string }): string => chance.one([`${plain(first)}.${plain(last)}`, `${plain(first)[0]}.${plain(last)}`, `${plain(last)}${chance.between(1, 99)}`, `${plain(first)}${chance.between(1950, 2004)}`, `${plain(first)}.${plain(last)}${chance.between(1, 99)}`])
const makeWord = (chance: Chance): string => `${chance.one(SOUNDS.begin)}${chance.is(0.45) ? chance.one(SOUNDS.middle) : ''}${chance.one(SOUNDS.end)}`
function makeCompany(chance: Chance, land: Land): NonNullable<Thing['company']> {
  const last = () => chance.often(LAST[land])
  const way = chance.next()
  const words = way < 0.5 ? [makeWord(chance)] : way < 0.75 ? [last()] : way < 0.85 ? [last(), land === 'DE' ? '& Söhne' : land === 'FR' ? '& Fils' : land === 'PL' ? 'i Synowie' : '& Sons'] : way < 0.93 ? [chance.often(FIRST[land].men), last()] : [makeWord(chance), chance.one(['Nord', 'Süd', 'Plus', '24', 'One', 'Pro'])]
  return { words, trade: chance.is(0.78) || way >= 0.5 ? chance.one(TRADES[land]) : null, form: chance.one(COMPANY_FORMS[land].flatMap((form) => new Array<typeof form>(Math.ceil(form[0] / 4)).fill(form))) }
}
const two = (chance: Chance): string => String(chance.below(100)).padStart(2, '0')
const makeCode = (chance: Chance, land: Land, begin: string): string => land === 'GB' ? `${begin}${chance.between(1, 28)} ${chance.between(1, 9)}${chance.one([...'ABDEFGHJLNPQRSTUWXYZ'])}${chance.one([...'ABDEFGHJLNPQRSTUWXYZ'])}` : land === 'PL' ? `${begin}-${String(chance.below(1000)).padStart(3, '0')}` : land === 'FR' ? `${begin}${chance.one(['000', '100', '200', '300', '400', '500', '003', '005', '009', '014'])}` : `${begin}${chance.below(10)}${two(chance)}`

/** Another thing that looks like this one. */
function beside(chance: Chance, id: number, one: Thing): Thing {
  const other = makeThing(chance, id, one.land, one.person !== null)
  const home = { street: one.street, house: one.house, code: one.code, town: one.town }
  if (one.person) {
    if (chance.is(0.3)) return { ...other, ...home, trap: 'same_house', beside: one.id }
    // somebody of the family: a son with the name of his father, or another first name
    const isSon = !one.person.woman && chance.is(0.2)
    const person = isSon ? { ...one.person, age: chance.one(['jun.', 'jun.', ''] as const) } : { ...other.person!, last: lastOfFamily(one, other.person!.woman) }
    if (isSon && person.age !== '' && chance.is(0.5)) one.person.age = 'sen.'
    return { ...other, ...home, person, mailbox: mailboxOf(chance, person), phone: chance.is(0.7) ? one.phone : other.phone, domain: chance.is(0.5) ? one.domain : other.domain, trap: 'family', beside: one.id }
  }
  if (chance.is(0.35)) return { ...other, ...home, trap: 'same_house', beside: one.id }
  // a company of the same group: another trade or another form, often in the same house with the same reception
  const isForm = chance.is(0.35)
  const company = { ...one.company!, trade: isForm ? one.company!.trade : chance.one(TRADES[one.land].filter((trade) => trade !== one.company!.trade)), form: isForm ? chance.one(COMPANY_FORMS[one.land].filter((form) => form !== one.company!.form)) : chance.one(COMPANY_FORMS[one.land]) }
  const isHere = chance.is(0.7)
  return { ...other, ...(isHere ? home : {}), company, phone: isHere && chance.is(0.6) ? { area: one.phone.area, number: chance.is(0.5) ? one.phone.number : `${one.phone.number.slice(0, -2)}${two(chance)}` } : other.phone, domain: chance.is(0.7) ? one.domain : other.domain, mailbox: chance.is(0.3) ? one.mailbox : chance.one(['service', 'einkauf', 'holding', 'team']), trap: 'group', beside: one.id }
}
const lastOfFamily = (one: Thing, woman: boolean): string => (one.land !== 'PL' ? one.person!.last : woman ? one.person!.last.replace(/ski$/, 'ska').replace(/cki$/, 'cka') : one.person!.last.replace(/ska$/, 'ski').replace(/cka$/, 'cki'))

/** How carefully a system is kept: the share of fields that are empty or wrong. */
interface Care {
  empty: { street: number; code: number; town: number; phone: number; mail: number; country: number }
  /** A letter that is wrong, for each name or street. */
  slips: number
  /** The name of a company without its form, or with its trade cut short or left out. */
  short: number
  /** A town, a title or a branch that stands in the name. */
  more: number
  capitals: number
  /** The mail of somebody who works there, and not the one of the company. */
  ownMail: number
  /** Another phone than the other system has. */
  otherPhone: number
  nonsense: number
  /** The longest name that fits. */
  longest: number
}
const CRM: Care = { empty: { street: 0.06, code: 0.05, town: 0.03, phone: 0.12, mail: 0.2, country: 0.3 }, slips: 0.02, short: 0.06, more: 0.03, capitals: 0.05, ownMail: 0.15, otherPhone: 0.05, nonsense: 0.01, longest: 60 }
const SUPPORT: Care = { empty: { street: 0.35, code: 0.25, town: 0.25, phone: 0.35, mail: 0.12, country: 0.6 }, slips: 0.06, short: 0.22, more: 0.07, capitals: 0.1, ownMail: 0.35, otherPhone: 0.14, nonsense: 0.03, longest: 35 }

function slip(chance: Chance, text: string): string {
  const at = chance.between(1, Math.max(1, text.length - 2))
  const letter = text[at] ?? ''
  const way = chance.below(4)
  if (way === 0) return text.slice(0, at) + text.slice(at + 1)
  if (way === 1) return text.slice(0, at) + letter + text.slice(at)
  if (way === 2) return text.slice(0, at) + (text[at + 1] ?? '') + letter + text.slice(at + 2)
  return text.slice(0, at) + chance.one([...'abcdefghiklmnoprstu']) + text.slice(at + 1)
}
const withoutDots = (chance: Chance, text: string): string => chance.is(0.5)
  ? text.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('Ö', 'Oe').replaceAll('Ü', 'Ue').replaceAll('ß', 'ss').replaceAll('ł', 'l').replaceAll('Ł', 'L')
  : text.replaceAll('ł', 'l').replaceAll('Ł', 'L').replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '')

const PHONE_COUNTRY: Record<Land, string> = { DE: '49', FR: '33', GB: '44', PL: '48', US: '1' }
function phoneAs(chance: Chance, land: Land, area: string, number: string): string {
  const way = chance.below(5)
  const zero = land === 'PL' || land === 'US' ? '' : '0'
  if (way === 0) return `+${PHONE_COUNTRY[land]} ${area} ${number}`
  if (way === 1) return `${zero}${area}/${number}`
  if (way === 2) return `${zero}${area} ${number.slice(0, 3)} ${number.slice(3)}`
  if (way === 3) return zero ? `+${PHONE_COUNTRY[land]} (0)${area} ${number.slice(0, 4)}-${number.slice(4)}` : `(${area}) ${number.slice(0, 3)}-${number.slice(3)}`
  return `00${PHONE_COUNTRY[land]}${area}${number}`
}

function nameAs(chance: Chance, one: Thing, care: Care): string {
  let name: string
  if (one.company) {
    const { words, trade, form } = one.company
    const isShort = chance.is(care.short)
    const parts = [words.join(' ')]
    if (trade && !(isShort && chance.is(0.45))) parts.push(trade[1] !== undefined && chance.is(care.short) ? trade[1] : trade[0])
    const ways = form.slice(1) as string[]
    if (!(isShort && chance.is(0.7))) parts.push(chance.is(care.slips * 6) ? chance.one(ways) : ways[0]!)
    if (chance.is(care.more)) parts.push(one.town[0])
    name = parts.join(' ')
    if (chance.is(0.2)) name = name.replace(' & ', one.land === 'DE' ? ' und ' : one.land === 'FR' ? ' et ' : ' and ')
  } else {
    const { first, last, woman, age } = one.person!
    const given = chance.is(care.short * 0.25) ? `${first[0]}.` : SHORT[first] !== undefined && chance.is(care.short * 0.5) ? SHORT[first]! : first
    const title = chance.is(care.more) ? { DE: woman ? 'Frau ' : 'Herr ', FR: woman ? 'Mme ' : 'M. ', GB: woman ? 'Mrs ' : 'Mr ', PL: woman ? 'Pani ' : 'Pan ', US: 'Dr. ' }[one.land] : ''
    const middle = chance.is(care.more) ? ` ${chance.one([...'ABEHJKLMRS'])}.` : ''
    name = chance.is(care.short * 0.4) ? `${last}, ${given}` : `${title}${given}${middle} ${last}`
    // whoever types it in leaves the sign out now and then
    if (age !== '' && !chance.is(care.short)) name += ` ${age}`
  }
  if (chance.is(care.slips)) name = slip(chance, name)
  if (/[^\p{ASCII}]/u.test(name) && chance.is(care.slips * 5)) name = withoutDots(chance, name)
  if (chance.is(care.capitals)) name = name.toUpperCase()
  return name.slice(0, care.longest).trim()
}

function streetAs(chance: Chance, one: Thing, care: Care): string {
  let street = one.street
  if (chance.is(0.35)) street = street.replace(/straße$/, 'str.').replace(/Straße$/, 'Str.').replace(/ Street$/, ' St').replace(/ Road$/, ' Rd').replace(/ Avenue$/, ' Ave').replace(/^avenue/, 'av.').replace(/^boulevard/, 'bd').replace(/^ul\. /, '')
  else if (chance.is(0.1)) street = street.replace(/straße$/, '-Straße').replace(/Straße$/, 'Strasse')
  if (chance.is(care.slips)) street = slip(chance, street)
  if (chance.is(care.slips * 3)) street = withoutDots(chance, street)
  const isFront = one.land === 'FR' || one.land === 'GB' || one.land === 'US'
  const inside = chance.is(0.08) ? { DE: ', 2. OG', FR: ', Bât. B', GB: ', Flat 4', PL: ` m. ${chance.between(1, 60)}`, US: ' Suite 200' }[one.land] : ''
  return `${isFront ? `${one.house}${one.land === 'FR' && chance.is(0.5) ? ', ' : ' '}${street}` : `${street} ${one.house}`}${inside}`
}

const codeAs = (chance: Chance, one: Thing, care: Care): string => {
  let { code } = one
  // a sheet has taken the zero in front away
  if (code.startsWith('0') && chance.is(0.25)) code = code.replace(/^0+/, '')
  if (chance.is(care.slips * 0.5)) code = code.replace(/\d(?=\D*$)/, (digit) => String((Number(digit) + 1) % 10))
  return one.land === 'DE' && chance.is(0.06) ? `D-${code}` : one.land === 'GB' && chance.is(0.2) ? code.replace(' ', '') : one.land === 'US' && chance.is(0.15) ? `${code}-${two(chance)}${two(chance)}` : code
}
const COUNTRY: Record<Land, string[]> = { DE: ['DE', 'Deutschland', 'Germany', 'D'], FR: ['FR', 'France', 'Frankreich'], GB: ['GB', 'United Kingdom', 'UK', 'England'], PL: ['PL', 'Polska', 'Poland'], US: ['US', 'USA', 'United States'] }
const NONSENSE = { name: 'Test', street: 'unknown', code: '00000', town: '-', phone: '000000', mail: 'n/a', country: '?' } as const

function write(chance: Chance, key: string, one: Thing, care: Care, withBorn: boolean): MatchRow {
  const put = (field: keyof Care['empty'], value: () => string): string | null => (chance.is(care.empty[field]) ? (chance.is(0.1) ? NONSENSE[field] : null) : chance.is(care.nonsense) ? NONSENSE[field] : value())
  const isCompany = one.company !== null
  const other = makeThing(chance, 0, one.land, !isCompany)
  const phone = () => {
    const { area, number } = chance.is(care.otherPhone) ? other.phone : one.phone
    if (!isCompany && chance.is(0.3)) return phoneAs(chance, one.land, one.mobile.slice(0, 3), one.mobile.slice(3))
    // behind the number of a company are its extensions
    return phoneAs(chance, one.land, area, isCompany && chance.is(0.25) ? `${number.slice(0, -2)}${two(chance)}` : number)
  }
  const mail = () => {
    const box = isCompany && chance.is(care.ownMail) ? `${plain(chance.often([...FIRST[one.land].men, ...FIRST[one.land].women]))}.${plain(chance.often(LAST[one.land]))}` : one.mailbox
    const whole = `${box}@${!isCompany && chance.is(0.06) ? chance.one(PROVIDERS[one.land]) : one.domain}`
    return chance.is(0.08) ? whole.toUpperCase() : whole
  }
  return [
    key, nameAs(chance, one, care), put('street', () => streetAs(chance, one, care)), put('code', () => codeAs(chance, one, care)), put('town', () => (one.town[2] !== undefined && chance.is(0.2) ? one.town[2] : one.town[0])), put('country', () => chance.one(COUNTRY[one.land])),
    put('phone', phone), put('mail', mail), withBorn && !isCompany && !chance.is(0.1) ? one.born : null, null,
  ]
}

/** What happened since one of both systems was written: a move, a new name. */
function later(chance: Chance, one: Thing): Thing {
  const other = makeThing(chance, one.id, one.land, one.person !== null)
  if (chance.is(0.05)) return { ...one, street: other.street, house: other.house, code: other.code, town: chance.is(0.5) ? one.town : other.town, phone: chance.is(0.6) ? other.phone : one.phone, trap: 'moved' }
  if (chance.is(0.012)) return { ...one, ...(one.person ? { person: { ...one.person, last: chance.often(LAST[one.land]) } } : { company: { ...one.company!, words: [makeWord(chance)] } }), trap: 'renamed' }
  return one
}

export function makeLists({ seed, left = 4_000, right = 4_000, both = 3_000, people = 0.35, lands = ['DE', 'DE', 'DE', 'FR', 'GB', 'PL', 'US'], withBorn = false }: ListsOf): MadeLists {
  const chance = new Chance(seed)
  const things = makeThings(chance, { left, right, both, people, lands })
  const order = chance.shuffled(things)
  const keyRight = (number: number) => `C-${String(10_000 + number).padStart(6, '0')}`
  const keyLeft = (number: number) => String(80_000 + number)
  const [inBoth, onlyRight, onlyLeft] = [order.slice(0, both), order.slice(both, right), order.slice(right)]
  const rights = chance.shuffled([...inBoth, ...onlyRight])
  const place = new Map(rights.map((one, at) => [one.id, keyRight(at)]))
  const rightRows = rights.map((one, at) => write(chance, keyRight(at), one, CRM, withBorn))
  const [truth, traps, besides]: [Map<string, string>, Map<string, Trap>, Map<string, string[]>] = [new Map(), new Map(), new Map()]
  // one of thirty is there twice: somebody did not find the first one
  const twice = Math.round(both * 0.03)
  const lefts = chance.shuffled([...inBoth, ...onlyLeft.slice(0, Math.max(0, onlyLeft.length - twice)), ...inBoth.slice(0, onlyLeft.length > twice ? twice : 0)])
  const seen = new Set<number>()
  const family = new Map<number, number[]>()
  for (const { id, beside: of } of things) if (of !== null) for (const [a, b] of [[id, of], [of, id]] as const) family.set(a, [...(family.get(a) ?? []), b])
  const reception = phoneAs(chance, 'DE', '40', '1000000')
  const leftRows = lefts.map((one, at): MatchRow => {
    const key = keyLeft(at)
    const now = later(chance, one)
    const partner = place.get(one.id)
    if (partner !== undefined) truth.set(key, partner)
    const near = (family.get(one.id) ?? []).flatMap((id) => place.get(id) ?? [])
    if (near.length > 0) besides.set(key, near)
    const row = [...write(chance, key, now, SUPPORT, withBorn)] as [string, ...Array<string | null>]
    // the phone of the reception, that somebody types to get on; and records that were made to try the system
    if (chance.is(0.012)) { row[6] = reception; traps.set(key, 'reception') } else traps.set(key, now.trap !== 'plain' ? now.trap : near.length > 0 ? 'group' : seen.has(one.id) ? 'double' : 'plain')
    if (partner === undefined && chance.is(0.02)) { row[1] = chance.one(['Test', 'Testkunde 3', 'test test', 'Demo GmbH']); row[7] = 'test@test.test'; traps.set(key, 'tried') }
    seen.add(one.id)
    return row
  })
  return { left: leftRows, right: rightRows, truth, traps, beside: besides }
}
