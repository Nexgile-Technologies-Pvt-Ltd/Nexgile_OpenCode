/**
 * Names, streets and phone numbers of the made-up company. The first 50 companies stand in pictures and guides, so they were looked up on 1 January 2027: 49 of
 * the words are in no name of the worldwide register of companies with an LEI, and nobody has them as .com or .de. `Nordwerk` is the example of the plan (#2424)
 * and of Studio. Several companies use the word, and none was found that is called `Nordwerk Handels GmbH`. All other names are put together from syllables that
 * mean nothing. Phone numbers are of the blocks that the authorities of Germany, the United Kingdom, France and the United States keep for films and examples;
 * the Netherlands and Poland have none, so theirs begin with a zero after the code of the town, which no real one does.
 */
import { type Dice, filled } from './numbers.ts'

export type Country = 'DE' | 'FR' | 'NL' | 'PL' | 'GB' | 'US'
export const REGIONS = ['North', 'South', 'East', 'West'] as const
export type Region = (typeof REGIONS)[number]
export interface Town { name: string; code: string; region: Region; /** The start of a phone number. */ phone: string }

export const TOWNS: Readonly<Record<Country, readonly Town[]>> = {
  DE: [
    { name: 'Hamburg', code: '20457', region: 'North', phone: '+49 40 66969' }, { name: 'Bremen', code: '28195', region: 'North', phone: '+49 40 66969' },
    { name: 'Kiel', code: '24103', region: 'North', phone: '+49 40 66969' }, { name: 'München', code: '80331', region: 'South', phone: '+49 89 99998' },
    { name: 'Nürnberg', code: '90402', region: 'South', phone: '+49 89 99998' }, { name: 'Stuttgart', code: '70173', region: 'South', phone: '+49 89 99998' },
    { name: 'Berlin', code: '10115', region: 'East', phone: '+49 30 23125' }, { name: 'Leipzig', code: '04109', region: 'East', phone: '+49 30 23125' },
    { name: 'Dresden', code: '01067', region: 'East', phone: '+49 30 23125' }, { name: 'Köln', code: '50667', region: 'West', phone: '+49 221 4710' },
    { name: 'Düsseldorf', code: '40213', region: 'West', phone: '+49 221 4710' }, { name: 'Frankfurt am Main', code: '60311', region: 'West', phone: '+49 69 90009' },
  ],
  FR: [{ name: 'Lille', code: '59000', region: 'North', phone: '+33 3 53 01' }, { name: 'Lyon', code: '69002', region: 'South', phone: '+33 4 65 71' }, { name: 'Nantes', code: '44000', region: 'West', phone: '+33 2 61 91' }, { name: 'Paris', code: '75011', region: 'West', phone: '+33 1 99 00' }],
  NL: [{ name: 'Groningen', code: '9711 LM', region: 'North', phone: '+31 50 0' }, { name: 'Utrecht', code: '3511 AB', region: 'West', phone: '+31 30 0' }, { name: 'Rotterdam', code: '3011 AA', region: 'West', phone: '+31 10 0' }],
  PL: [{ name: 'Gdańsk', code: '80-831', region: 'North', phone: '+48 58 0' }, { name: 'Poznań', code: '61-772', region: 'East', phone: '+48 61 0' }, { name: 'Kraków', code: '31-042', region: 'East', phone: '+48 12 0' }],
  GB: [{ name: 'Leeds', code: 'LS1 4DY', region: 'North', phone: '+44 113 496' }, { name: 'Bristol', code: 'BS1 4DJ', region: 'South', phone: '+44 117 496' }],
  US: [{ name: 'Boston', code: '02108', region: 'North', phone: '+1 617 555 01' }, { name: 'Austin', code: '78701', region: 'South', phone: '+1 512 555 01' }],
}
export const COUNTRIES: ReadonlyArray<readonly [Country, number]> = [['DE', 55], ['FR', 18], ['NL', 10], ['PL', 9], ['GB', 4], ['US', 4]]
const LEGAL: Readonly<Record<Country, readonly string[]>> = { DE: ['GmbH', 'GmbH & Co. KG', 'AG', 'e.K.', 'OHG'], FR: ['SARL', 'SAS', 'SA'], NL: ['B.V.', 'V.O.F.'], PL: ['Sp. z o.o.', 'S.A.'], GB: ['Ltd', 'LLP'], US: ['Inc.', 'LLC'] }
const TRADES: Readonly<Record<Country, readonly string[]>> = {
  DE: ['Handels', 'Lichttechnik', 'Einrichtungen', 'Hotels', 'Bau', 'Wohnen', 'Elektro', 'Großhandel', 'Ladenbau', 'Gastronomie'], FR: ['Éclairage', 'Hôtels', 'Mobilier', 'Distribution', 'Bâtiment'],
  NL: ['Verlichting', 'Interieur', 'Groothandel', 'Bouw'], PL: ['Oświetlenie', 'Meble', 'Hurt', 'Budowa'], GB: ['Lighting', 'Interiors', 'Trading', 'Hotels'], US: ['Lighting', 'Interiors', 'Supply', 'Hotels'],
}
const STREETS: Readonly<Record<Country, readonly string[]>> = {
  DE: ['Hafenstraße', 'Lindenstraße', 'Bahnhofstraße', 'Am Speicher', 'Gartenstraße', 'Mühlenweg', 'Ringstraße', 'Schillerstraße', 'Alter Markt', 'Werkstraße'], FR: ['Rue du Port', 'Rue des Tilleuls', 'Avenue de la Gare', 'Quai du Nord', 'Rue du Moulin'],
  NL: ['Havenstraat', 'Lindelaan', 'Stationsweg', 'Molenweg'], PL: ['ul. Portowa', 'ul. Lipowa', 'ul. Dworcowa', 'ul. Ogrodowa'], GB: ['Harbour Street', 'Mill Lane', 'Station Road', 'Garden Row'], US: ['Harbor Street', 'Mill Road', 'Station Avenue', 'Garden Drive'],
}
const STARTS = ['Tolv', 'Brann', 'Quend', 'Mirv', 'Velk', 'Sorr', 'Kald', 'Dorv', 'Fenn', 'Gralt', 'Hirv', 'Jast', 'Lomm', 'Nerv', 'Oskv', 'Parv', 'Rulk', 'Stev', 'Trov', 'Ulm', 'Varn', 'Wend', 'Xand', 'Yrv', 'Zolt', 'Alv', 'Birk', 'Crev', 'Drav', 'Elv', 'Frov', 'Gerv', 'Holv', 'Imr', 'Jorv', 'Krav', 'Lurv', 'Morv', 'Nolv', 'Orv', 'Plev', 'Quarv', 'Rinv', 'Skarv', 'Tarv', 'Urv', 'Vorn', 'Wirv', 'Yelv', 'Zarv']
const MIDDLES = ['a', 'e', 'i', 'o', 'u', 'an', 'el', 'in', 'or', 'um']
const ENDS = ['dek', 'nix', 'tora', 'vik', 'mund', 'lo', 'rena', 'sta', 'quist', 'bar', 'zen', 'fald', 'gor', 'hame', 'jola', 'kett', 'lund', 'moss', 'nara', 'pell', 'rund', 'sek', 'tamm', 'voss', 'wyn']
const FIRST_NAMES = ['Mila', 'Jonas', 'Ines', 'Karim', 'Lotte', 'Pavel', 'Nora', 'Emil', 'Sanne', 'Hugo', 'Alva', 'Tomasz', 'Ruth', 'Yann', 'Greta', 'Omar', 'Ida', 'Felix', 'Zofia', 'Anton']
const LAST_NAMES = ['Muster', 'Beispiel', 'Probst-Muster', 'Exempel', 'Specimen', 'Echantillon', 'Voorbeeld', 'Przykład', 'Sample', 'Example', 'Modell', 'Demo']

/** The ones that buy most, and so stand in pictures. */
export const FRONT: readonly string[] = [
  'Nordwerk', 'Quendelva', 'Tolvarik', 'Brannelux', 'Mirvandel', 'Velkorund', 'Sorrendek', 'Kaldamoor', 'Dorvenash', 'Fennaquist', 'Graltheim', 'Hirvolund', 'Jastovar', 'Lommerada', 'Nerovalda', 'Oskvalen', 'Parvolux', 'Rulkander', 'Stevorand', 'Trovamund',
  'Ulmarenta', 'Varnoquell', 'Wendorica', 'Xandoreth', 'Yrvamark', 'Zoltanere', 'Alvarundo', 'Birkovest', 'Crevandor', 'Dravolisk', 'Elvorana', 'Frovakett', 'Gervotamm', 'Holvarena', 'Imrovald', 'Jorvanette', 'Kravolind', 'Lurvegaard', 'Morvasund', 'Nolvarette',
  'Orvadune', 'Plevorin', 'Quarvenholt', 'Rinvolara', 'Skarvolux', 'Tarvendahl', 'Urvamonde', 'Vornelisse', 'Wirvalto', 'Yelvanore',
]
/** How many different ones `companyName` can make: more than there are customers. */
export const NAMES_THERE_ARE = STARTS.length * MIDDLES.length * ENDS.length

export interface CompanyName { /** `Nordwerk Handels GmbH`. */ full: string; word: string; trade: string; legal: string }
/** `n` names one of the words without a rest: two customers with another `n` never share one. */
export function companyName(n: number, country: Country, throws: Dice): CompanyName {
  // a step that has no part in common with the number of words walks through all of them, and neighbours do not look alike
  const at = (n * 7_919) % NAMES_THERE_ARE
  const word = FRONT[n] ?? `${STARTS[at % STARTS.length]}${MIDDLES[Math.floor(at / STARTS.length) % MIDDLES.length]}${ENDS[Math.floor(at / STARTS.length / MIDDLES.length)]}`
  const trade = n === 0 ? 'Handels' : throws.one(TRADES[country])
  const legal = n === 0 ? 'GmbH' : throws.one(LEGAL[country])
  return { full: `${word} ${trade} ${legal}`, word, trade, legal }
}
export const streetIn = (country: Country, throws: Dice): string => throws.one(STREETS[country])
/** In the United States the number of the house stands first, in France and the United Kingdom too. */
export const addressLine = (country: Country, street: string, house: number): string => (country === 'DE' || country === 'NL' || country === 'PL' ? `${street} ${house}` : `${house} ${street}`)
/** `+49 40 66969 4711`. Two customers of a town never share one, except in the United States, where the block has 100. */
export function phoneOf(country: Country, town: Town, no: number): string {
  if (country === 'US') return `${town.phone}${filled(no % 100, 2)} x${no}`
  if (country === 'GB') return `${town.phone} 0${filled(no % 1_000, 3)} x${no}`
  if (country === 'FR') return `${town.phone} ${filled(Math.floor(no / 100) % 100, 2)} ${filled(no % 100, 2)} p${no}`
  return `${town.phone} ${filled(no, country === 'DE' ? 4 : 6)}`
}
export const personName = (throws: Dice): string => `${throws.one(FIRST_NAMES)} ${throws.one(LAST_NAMES)}`
/** Everything but letters and digits becomes a hyphen: `nordwerk-handels-gmbh`. */
export const mailName = (name: string): string => name.normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').replaceAll('ł', 'l').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
