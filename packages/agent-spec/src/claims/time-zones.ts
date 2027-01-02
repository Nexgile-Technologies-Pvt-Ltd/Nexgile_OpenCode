/** The clocks that people name beside a time: "EST", "New York time", "Wiener Zeit". */

/**
 * In winter and summer alike people write "EST" and mean what the clock in New York shows, and some mean the distance of winter. So both stand there, the
 * more likely one first. "IST" is the time of India, of Ireland and of Israel.
 */
export const ZONES_BY_ABBREVIATION: ReadonlyMap<string, readonly string[]> = new Map(
  ([
    ['UTC GMT Z', ['+00:00']],
    ['ET EST EDT', ['America/New_York', '-05:00', '-04:00']],
    ['CT CST CDT', ['America/Chicago', '-06:00', '-05:00', 'Asia/Shanghai']],
    ['MT MST MDT', ['America/Denver', '-07:00', '-06:00', 'America/Phoenix']],
    ['PT PST PDT', ['America/Los_Angeles', '-08:00', '-07:00']],
    ['CET CEST MEZ MESZ', ['Europe/Berlin', '+01:00', '+02:00']],
    ['EET EEST OEZ OESZ', ['Europe/Helsinki', '+02:00', '+03:00']],
    ['WET WEST', ['Europe/Lisbon', '+00:00', '+01:00']],
    ['BST', ['Europe/London', '+01:00']],
    ['IST', ['Asia/Kolkata', 'Europe/Dublin', 'Asia/Jerusalem']],
    ['JST', ['Asia/Tokyo']], ['KST', ['Asia/Seoul']], ['SGT', ['Asia/Singapore']], ['HKT', ['Asia/Hong_Kong']], ['MSK', ['Europe/Moscow']], ['GST', ['Asia/Dubai']],
    ['AET AEST AEDT', ['Australia/Sydney', '+10:00', '+11:00']], ['NZST NZDT', ['Pacific/Auckland', '+12:00', '+13:00']], ['BRT', ['America/Sao_Paulo']],
  ] as const).flatMap(([names, zones]) => names.split(' ').map((name) => [name, zones] as const)),
)

/** What no time zone is called after, and what people call it in other languages. */
const MORE: Readonly<Record<string, string>> = {
  'America/New_York': 'eastern|boston|washington|philadelphia|atlanta|miami|nueva york|nova york|nova iorque|new yorkze',
  'America/Chicago': 'central|houston|dallas|austin|minneapolis', 'America/Denver': 'mountain', 'America/Los_Angeles': 'pacific|san francisco|seattle|san diego|california|kalifornien',
  'Europe/London': 'uk|british|britische|englische|londres|londra|londen|londynu|manchester|edinburgh|birmingham', 'Europe/Dublin': 'irish|irische|dublino',
  'Europe/Berlin': 'german|germany|deutsche|deutschland|allemagne|central european|mitteleuropäische|hamburg|munich|münchen|münchn|monaco di baviera|frankfurt|cologne|köln|stuttgart|berlín|berlina',
  'Europe/Vienna': 'austria|austrian|wien|vienne|viena', 'Europe/Zurich': 'swiss|switzerland|schweizer|schweiz|zürich|züricher|zürch|zúrich|zurigo|geneva|genf|genève|basel|bern',
  'Europe/Paris': 'french|france|französische|parigi|parís|paryża|pariser|lyon|marseille', 'Europe/Madrid': 'spanish|spain|spanische|españa|barcelona', 'Europe/Rome': 'italian|italy|italienische|italia|rom|roma|milan|milano|mailand|milán|turin|torino',
  'Europe/Lisbon': 'portuguese|portugal|lissabon|lisboa|lisbonne|lisbona|porto', 'Europe/Amsterdam': 'dutch|netherlands|niederländische|nederland|rotterdam', 'Europe/Brussels': 'belgian|belgium|brüssel|bruxelles|brussel|bruselas',
  'Europe/Warsaw': 'polish|poland|polnische|warschau|warszawy|warszawa|varsovie|varsovia|krakow|kraków', 'Europe/Prague': 'prag|praga', 'Europe/Copenhagen': 'kopenhagen|danish', 'Europe/Athens': 'athen|athènes|atenas|atene|greek',
  'Europe/Moscow': 'moskau|moscou|moscú|mosca', 'Asia/Kolkata': 'indian|india|indische|mumbai|delhi|new delhi|bangalore|bengaluru|chennai|hyderabad', 'Asia/Shanghai': 'china|chinese|chinesische|beijing|peking|pékin|pekín|pechino|shenzhen',
  'Asia/Tokyo': 'japan|japanese|japanische|tokio|osaka', 'Asia/Singapore': 'singapur|singapour', 'Asia/Dubai': 'abu dhabi', 'America/Sao_Paulo': 'são paulo|brasília|rio de janeiro', 'Australia/Sydney': 'canberra', 'Asia/Jerusalem': 'tel aviv|israel',
  'America/Toronto': 'ottawa|montreal|montréal',
}

let places: Map<string, readonly string[]> | null = null
/** "New York", "Wien", "Eastern". Of the adjectives of German the end is taken away: "Londoner Zeit". Null: this is no place that is known here. */
export function zonesOfPlace(name: string): readonly string[] | null {
  if (places === null) {
    places = new Map()
    for (const zone of Intl.supportedValuesOf('timeZone')) if (zone.includes('/') && !zone.startsWith('Etc/')) places.set(zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ').toLowerCase(), [zone])
    for (const [zone, names] of Object.entries(MORE)) for (const one of names.split('|')) places.set(one, [zone])
  }
  const plain = name.toLowerCase()
  return places.get(plain) ?? (plain.endsWith('er') ? places.get(plain.slice(0, -2)) : undefined) ?? null
}
