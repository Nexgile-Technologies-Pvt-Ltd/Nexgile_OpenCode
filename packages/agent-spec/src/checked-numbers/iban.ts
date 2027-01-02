/**
 * How an account number is made in each country (the registry of SWIFT, ISO 13616), behind the country and its two check digits: `8n12c` is eight digits
 * and then twelve letters or digits, `a` is a letter. With it a letter O in the place of a zero is found for certain, and is named.
 */
const ACCOUNTS: Readonly<Record<string, string>> = {
  AD: '8n12c', AE: '19n', AL: '8n16c', AT: '16n', AZ: '4a20c', BA: '16n', BE: '12n', BG: '4a6n8c', BH: '4a14c', BI: '23n', BR: '23n1a1c',
  BY: '4c4n16c', CH: '5n12c', CR: '18n', CY: '8n16c', CZ: '20n', DE: '18n', DJ: '23n', DK: '14n', DO: '4c20n', EE: '16n', EG: '25n', ES: '20n',
  FI: '14n', FK: '2a12n', FO: '14n', FR: '10n11c2n', GB: '4a14n', GE: '2a16n', GI: '4a15c', GL: '14n', GR: '7n16c', GT: '24c', HN: '4a20n', HR: '17n',
  HU: '24n', IE: '4a14n', IL: '19n', IQ: '4a15n', IS: '22n', IT: '1a10n12c', JO: '4a4n18c', KW: '4a22c', KZ: '3n13c', LB: '4n20c', LC: '4a24c',
  LI: '5n12c', LT: '16n', LU: '3n13c', LV: '4a13c', LY: '21n', MC: '10n11c2n', MD: '20c', ME: '18n', MK: '3n10c2n', MN: '16n', MR: '23n',
  MT: '4a5n18c', MU: '4a19n3a', NI: '4a20n', NL: '4a10n', NO: '11n', OM: '3n16c', PK: '4a16c', PL: '24n', PS: '4a21c', PT: '21n', QA: '4a21c',
  RO: '4a16c', RS: '18n', RU: '14n15c', SA: '2n18c', SC: '4a20n3a', SD: '14n', SE: '20n', SI: '15n', SK: '20n', SM: '1a10n12c', SO: '19n', ST: '21n',
  SV: '4a20n', TL: '19n', TN: '20n', TR: '6n16c', UA: '6n19c', VA: '18n', VG: '4a16n', XK: '16n', YE: '4a4n18c',
}
const PARTS = /(\d+)([nac])/g
const SIGNS: Readonly<Record<string, string>> = { n: '[0-9]', a: '[A-Z]', c: '[A-Z0-9]' }

/** How many signs an IBAN of each country has. */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(ACCOUNTS).map(([country, account]) => [country, 4 + [...account.matchAll(PARTS)].reduce((sum, [, count]) => sum + Number(count), 0)]),
)

/** What may stand at each place of an IBAN of this country: `n` a digit, `a` a letter, `c` both. */
export const ibanPlaces = (country: string): string => `aann${[...(ACCOUNTS[country] ?? '').matchAll(PARTS)].map(([, count, kind]) => kind!.repeat(Number(count))).join('')}`

/** The form of an IBAN of every country, without its check digits. */
export const fitsPlaces = (iban: string): boolean => new RegExp(`^${[...ibanPlaces(iban.slice(0, 2))].map((kind) => SIGNS[kind]).join('')}$`).test(iban)
