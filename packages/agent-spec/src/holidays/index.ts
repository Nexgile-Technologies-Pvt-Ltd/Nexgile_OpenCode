/**
 * The public holidays that a schedule can leave out (FLW-1, #2062), and a question that counts working days (`working-days`). They come from rules and not from a service: the Runtime of a company may
 * have no way out, and a start must not depend on whether somebody else answers. docs/agents/schedules.md says where each country publishes them, and what is left out here: days that only one town keeps,
 * and days that a government names anew each year. For those, a schedule has days of its own.
 *
 * When a law changes, change the rule with `from` or `to`, so that the years before stay as they were: questions look back. From 2016 on the days are those that were kept in that year.
 */
const DAY_MS = 86_400_000

/** For people, in the languages of the Console. */
export interface Words {
  en: string
  de: string
}

const NAMES = {
  all_saints: ['All Saints’ Day', 'Allerheiligen'],
  armistice: ['Armistice Day', 'Tag des Waffenstillstands'],
  ascension: ['Ascension Day', 'Christi Himmelfahrt'],
  assumption: ['Assumption Day', 'Mariä Himmelfahrt'],
  boxing_day: ['26 December', 'Zweiter Weihnachtstag'],
  boyne: ['Battle of the Boyne', 'Tag der Schlacht am Boyne'],
  bruder_klaus: ['Saint Nicholas of Flüe', 'Bruder Klaus'],
  childrens_day: ['World Children’s Day', 'Weltkindertag'],
  christmas: ['Christmas Day', 'Weihnachten'],
  christmas_eve: ['Christmas Eve', 'Heiligabend'],
  civic: ['Bank holiday', 'Bankfeiertag'],
  columbus: ['Columbus Day', 'Kolumbus-Tag'],
  constitution: ['Constitution Day', 'Tag der Verfassung'],
  corpus_christi: ['Corpus Christi', 'Fronleichnam'],
  easter: ['Easter Sunday', 'Ostersonntag'],
  easter_monday: ['Easter Monday', 'Ostermontag'],
  epiphany: ['Epiphany', 'Heilige Drei Könige'],
  europe: ['Europe Day', 'Europatag'],
  fahrtsfest: ['Näfelser Fahrt', 'Näfelser Fahrt'],
  fast_day: ['Federal Day of Thanksgiving', 'Bettagsmontag'],
  francis: ['Saint Francis of Assisi', 'Heiliger Franz von Assisi'],
  geneva_fast: ['Fast of Geneva', 'Genfer Bettag'],
  geneva_republic: ['Restoration of the Republic', 'Wiederherstellung der Republik'],
  good_friday: ['Good Friday', 'Karfreitag'],
  great_prayer: ['Great Prayer Day', 'Großer Gebetstag'],
  hus: ['Jan Hus Day', 'Jan-Hus-Tag'],
  immaculate: ['Immaculate Conception', 'Mariä Empfängnis'],
  independence: ['Independence Day', 'Unabhängigkeitstag'],
  joseph: ['Saint Joseph’s Day', 'Josefstag'],
  juneteenth: ['Juneteenth', 'Juneteenth'],
  jura: ['Independence of the Jura', 'Tag der Unabhängigkeit des Jura'],
  kings_day: ['King’s Day', 'Königstag'],
  labour: ['Labour Day', 'Tag der Arbeit'],
  liberation: ['Liberation Day', 'Tag der Befreiung'],
  maundy_thursday: ['Maundy Thursday', 'Gründonnerstag'],
  may: ['1 May', 'Erster Mai'],
  memorial: ['Memorial Day', 'Gedenktag für die Gefallenen'],
  midsummer: ['Midsummer Day', 'Mittsommertag'],
  midsummer_eve: ['Midsummer Eve', 'Mittsommerabend'],
  mlk: ['Martin Luther King Day', 'Martin-Luther-King-Tag'],
  national: ['National holiday', 'Nationalfeiertag'],
  neuchatel_republic: ['Republic Day', 'Tag der Republik'],
  new_year: ['New Year’s Day', 'Neujahr'],
  penance: ['Day of Repentance and Prayer', 'Buß- und Bettag'],
  peter_paul: ['Saints Peter and Paul', 'Peter und Paul'],
  presidents: ['Washington’s Birthday', 'Washingtons Geburtstag'],
  reconciliation: ['Truth and Reconciliation Day', 'Tag für Wahrheit und Versöhnung'],
  reformation: ['Reformation Day', 'Reformationstag'],
  remembrance: ['Remembrance Day', 'Gedenktag'],
  republic: ['Republic Day', 'Tag der Republik'],
  restoration: ['Restoration of Independence', 'Wiederherstellung der Unabhängigkeit'],
  second_january: ['2 January', 'Berchtoldstag'],
  slavic: ['Saints Cyril and Methodius', 'Kyrill und Method'],
  st_andrew: ['Saint Andrew’s Day', 'Andreastag'],
  st_brigid: ['Saint Brigid’s Day', 'Tag der heiligen Brigida'],
  st_patrick: ['Saint Patrick’s Day', 'Tag des heiligen Patrick'],
  statehood: ['Statehood Day', 'Tag der Staatlichkeit'],
  students: ['Day of the Fight for Freedom', 'Tag des Kampfes für die Freiheit'],
  thanksgiving: ['Thanksgiving', 'Erntedankfest'],
  third_may: ['Constitution Day', 'Tag der Verfassung'],
  unity: ['National Unity Day', 'Tag der nationalen Einheit'],
  uprising: ['75 years since 17 June 1953', '75 Jahre 17. Juni 1953'],
  veterans: ['Veterans Day', 'Tag der Veteranen'],
  victoria: ['Victoria Day', 'Victoria-Tag'],
  victory: ['Victory Day', 'Tag des Sieges'],
  whit_monday: ['Whit Monday', 'Pfingstmontag'],
  whit_sunday: ['Whit Sunday', 'Pfingstsonntag'],
  womens_day: ['Women’s Day', 'Frauentag'],
  world_cup: ['World Cup bank holiday', 'Bankfeiertag zur Weltmeisterschaft'],
} as const satisfies Record<string, readonly [en: string, de: string]>
type HolidayName = keyof typeof NAMES

/**
 * When it is: `12-25`; `easter+39`; `mo1/05`, the first Monday of May; `mo-1/05`, the last one; `mo<05-25`, the last Monday before that day; `sa>06-19`, the
 * first Saturday after it; `mo3+1/09`, one day after the third Monday.
 */
type When = string
interface Rule {
  name: HolidayName
  when: When
  /** Only in these regions. Without it: in all of the country. */
  in?: string
  from?: number
  to?: number
  /** Whether it is one in a year at all, by the day on which it falls. */
  if?(day: Date): boolean
  /** A day of the year that takes the place of another one, such as the King's Day that is no Sunday. */
  else?: When
}
interface Country {
  name: readonly [en: string, de: string]
  /** By the code of ISO 3166-2, in small letters. Empty: the days are the same everywhere, or only those of the whole country are here. */
  regions?: Readonly<Record<string, readonly [en: string, de: string]>>
  rules: readonly Rule[]
  /** What happens to one that falls on a weekend. Without it: nothing. `nearest`: Friday for a Saturday, Monday for a Sunday. `next`: the next working day that is none itself. */
  weekend?: 'nearest' | 'next'
}

const on = (name: HolidayName, when: When, more: Omit<Rule, 'name' | 'when'> = {}): Rule => ({ name, when, ...more })
const weekdayOf = (day: Date): number => day.getUTCDay()
const EASTER = { goodFriday: on('good_friday', 'easter-2'), monday: on('easter_monday', 'easter+1'), ascension: on('ascension', 'easter+39'), whitMonday: on('whit_monday', 'easter+50') }
const [NEW_YEAR, EPIPHANY, MAY, ASSUMPTION, ALL_SAINTS, IMMACULATE, CHRISTMAS, SECOND_CHRISTMAS] = [
  on('new_year', '01-01'), on('epiphany', '01-06'), on('may', '05-01'), on('assumption', '08-15'), on('all_saints', '11-01'), on('immaculate', '12-08'), on('christmas', '12-25'), on('boxing_day', '12-26'),
]
/** 26 December is left out where it would be a third day of rest in a row. */
const noThirdDay = (day: Date): boolean => ![2, 6].includes(weekdayOf(day))
const isMonday = (day: Date): boolean => weekdayOf(day) === 1
/** In this year the day was moved. */
const isNotIn = (year: number) => (day: Date): boolean => day.getUTCFullYear() !== year
/** Saint Brigid: the first Monday of February, except where the 1st is a Friday. */
const isNoFirstFriday = (day: Date): boolean => new Date(Date.UTC(day.getUTCFullYear(), 1, 1)).getUTCDay() !== 5

const COUNTRIES = {
  at: { name: ['Austria', 'Österreich'], rules: [NEW_YEAR, EPIPHANY, EASTER.monday, MAY, EASTER.ascension, EASTER.whitMonday, on('corpus_christi', 'easter+60'), ASSUMPTION, on('national', '10-26'), ALL_SAINTS, IMMACULATE, CHRISTMAS, SECOND_CHRISTMAS] },
  be: { name: ['Belgium', 'Belgien'], rules: [NEW_YEAR, on('easter', 'easter+0'), EASTER.monday, MAY, EASTER.ascension, on('whit_sunday', 'easter+49'), EASTER.whitMonday, on('national', '07-21'), ASSUMPTION, ALL_SAINTS, on('armistice', '11-11'), CHRISTMAS] },
  ca: {
    name: ['Canada, federal', 'Kanada, Bund'], weekend: 'next',
    rules: [NEW_YEAR, EASTER.goodFriday, on('victoria', 'mo<05-25'), on('national', '07-01'), on('labour', 'mo1/09'), on('reconciliation', '09-30', { from: 2021 }), on('thanksgiving', 'mo2/10'), on('remembrance', '11-11'), CHRISTMAS, SECOND_CHRISTMAS],
  },
  ch: {
    name: ['Switzerland', 'Schweiz'],
    regions: {
      ag: ['Aargau', 'Aargau'], ai: ['Appenzell Innerrhoden', 'Appenzell Innerrhoden'], ar: ['Appenzell Ausserrhoden', 'Appenzell Ausserrhoden'], be: ['Bern', 'Bern'], bl: ['Basel-Landschaft', 'Basel-Landschaft'], bs: ['Basel-Stadt', 'Basel-Stadt'],
      fr: ['Fribourg', 'Freiburg'], ge: ['Geneva', 'Genf'], gl: ['Glarus', 'Glarus'], gr: ['Grisons', 'Graubünden'], ju: ['Jura', 'Jura'], lu: ['Lucerne', 'Luzern'], ne: ['Neuchâtel', 'Neuenburg'], nw: ['Nidwalden', 'Nidwalden'], ow: ['Obwalden', 'Obwalden'],
      sg: ['St. Gallen', 'St. Gallen'], sh: ['Schaffhausen', 'Schaffhausen'], so: ['Solothurn', 'Solothurn'], sz: ['Schwyz', 'Schwyz'], tg: ['Thurgau', 'Thurgau'], ti: ['Ticino', 'Tessin'], ur: ['Uri', 'Uri'], vd: ['Vaud', 'Waadt'], vs: ['Valais', 'Wallis'], zg: ['Zug', 'Zug'], zh: ['Zurich', 'Zürich'],
    },
    rules: [
      NEW_YEAR, on('ascension', 'easter+39'), on('national', '08-01'), CHRISTMAS,
      on('second_january', '01-02', { in: 'ag be fr gl ju lu nw ow sg sh so tg vd vs zg zh' }), on('second_january', '01-02', { in: 'ne', if: isMonday }),
      on('epiphany', '01-06', { in: 'sz ti ur' }), on('neuchatel_republic', '03-01', { in: 'ne' }), on('joseph', '03-19', { in: 'nw sz ti ur vs' }),
      on('good_friday', 'easter-2', { in: 'ag ai ar be bl bs fr ge gl gr ju lu ne nw ow sg sh so sz tg ur vd zg zh' }), on('easter_monday', 'easter+1', { in: 'ag ai ar be bl bs fr ge gl gr ju lu nw ow sg sh so sz tg ti ur vd vs zg zh' }),
      on('whit_monday', 'easter+50', { in: 'ag ai ar be bl bs fr ge gl gr ju lu nw ow sg sh so sz tg ti ur vd vs zg zh' }), on('fahrtsfest', 'fahrtsfest', { in: 'gl' }), on('may', '05-01', { in: 'ag bl bs ju ne sh so tg ti zh' }),
      on('corpus_christi', 'easter+60', { in: 'ag ai fr ju lu nw ow so sz ti ur vs zg' }), on('jura', '06-23', { in: 'ju' }), on('peter_paul', '06-29', { in: 'ti' }), on('assumption', '08-15', { in: 'ag ai fr ju lu nw ow so sz ti ur vs zg' }),
      on('geneva_fast', 'su1+4/09', { in: 'ge' }), on('fast_day', 'su3+1/09', { in: 'vd' }), on('bruder_klaus', '09-25', { in: 'ow' }), on('all_saints', '11-01', { in: 'ag ai fr gl ju lu nw ow sg so sz ti ur vs zg' }),
      on('immaculate', '12-08', { in: 'ag ai fr lu nw ow sz ti ur vs zg' }), on('boxing_day', '12-26', { in: 'ag be bl bs fr gl gr lu nw ow sg sh so sz tg ti vs zg zh' }), on('boxing_day', '12-26', { in: 'ai ar ur', if: noThirdDay }), on('boxing_day', '12-26', { in: 'ne', if: isMonday }),
      on('geneva_republic', '12-31', { in: 'ge' }),
    ],
  },
  cz: { name: ['Czechia', 'Tschechien'], rules: [NEW_YEAR, EASTER.goodFriday, EASTER.monday, MAY, on('victory', '05-08'), on('slavic', '07-05'), on('hus', '07-06'), on('statehood', '09-28'), on('independence', '10-28'), on('students', '11-17'), on('christmas_eve', '12-24'), CHRISTMAS, SECOND_CHRISTMAS] },
  de: {
    name: ['Germany', 'Deutschland'],
    regions: {
      bb: ['Brandenburg', 'Brandenburg'], be: ['Berlin', 'Berlin'], bw: ['Baden-Württemberg', 'Baden-Württemberg'], by: ['Bavaria, with Assumption Day', 'Bayern, mit Mariä Himmelfahrt'], 'by-e': ['Bavaria, without Assumption Day', 'Bayern, ohne Mariä Himmelfahrt'], hb: ['Bremen', 'Bremen'], he: ['Hesse', 'Hessen'], hh: ['Hamburg', 'Hamburg'],
      mv: ['Mecklenburg-Western Pomerania', 'Mecklenburg-Vorpommern'], ni: ['Lower Saxony', 'Niedersachsen'], nw: ['North Rhine-Westphalia', 'Nordrhein-Westfalen'], rp: ['Rhineland-Palatinate', 'Rheinland-Pfalz'], sh: ['Schleswig-Holstein', 'Schleswig-Holstein'], sl: ['Saarland', 'Saarland'], sn: ['Saxony', 'Sachsen'], st: ['Saxony-Anhalt', 'Sachsen-Anhalt'], th: ['Thuringia', 'Thüringen'],
    },
    rules: [
      NEW_YEAR, EASTER.goodFriday, EASTER.monday, MAY, EASTER.ascension, EASTER.whitMonday, on('national', '10-03'), CHRISTMAS, SECOND_CHRISTMAS,
      on('epiphany', '01-06', { in: 'bw by by-e st' }), on('womens_day', '03-08', { in: 'be', from: 2019 }), on('womens_day', '03-08', { in: 'mv', from: 2023 }), on('easter', 'easter+0', { in: 'bb' }), on('whit_sunday', 'easter+49', { in: 'bb' }),
      on('corpus_christi', 'easter+60', { in: 'bw by by-e he nw rp sl' }), on('liberation', '05-08', { in: 'be', from: 2020, to: 2020 }), on('liberation', '05-08', { in: 'be', from: 2025, to: 2025 }), on('uprising', '06-17', { in: 'be', from: 2028, to: 2028 }), on('assumption', '08-15', { in: 'by sl' }), on('childrens_day', '09-20', { in: 'th', from: 2019 }),
      on('reformation', '10-31', { in: 'bb mv sn st th' }), on('reformation', '10-31', { in: 'hb hh ni sh', from: 2017 }), on('reformation', '10-31', { in: 'be bw by by-e he nw rp sl', from: 2017, to: 2017 }), on('all_saints', '11-01', { in: 'bw by by-e nw rp sl' }), on('penance', 'we<11-23', { in: 'sn' }),
    ],
  },
  dk: { name: ['Denmark', 'Dänemark'], rules: [NEW_YEAR, on('maundy_thursday', 'easter-3'), EASTER.goodFriday, on('easter', 'easter+0'), EASTER.monday, on('great_prayer', 'easter+26', { to: 2023 }), EASTER.ascension, on('whit_sunday', 'easter+49'), EASTER.whitMonday, CHRISTMAS, SECOND_CHRISTMAS] },
  es: { name: ['Spain, whole country', 'Spanien, ganzes Land'], rules: [NEW_YEAR, EPIPHANY, EASTER.goodFriday, MAY, ASSUMPTION, on('national', '10-12'), ALL_SAINTS, on('constitution', '12-06'), IMMACULATE, CHRISTMAS] },
  fi: {
    name: ['Finland', 'Finnland'],
    rules: [NEW_YEAR, EPIPHANY, EASTER.goodFriday, on('easter', 'easter+0'), EASTER.monday, MAY, EASTER.ascension, on('whit_sunday', 'easter+49'), on('midsummer_eve', 'fr>06-18'), on('midsummer', 'sa>06-19'), on('all_saints', 'sa>10-30'), on('independence', '12-06'), on('christmas_eve', '12-24'), CHRISTMAS, SECOND_CHRISTMAS],
  },
  fr: {
    name: ['France', 'Frankreich'], regions: { met: ['without Alsace and Moselle', 'ohne Elsass und Moselle'], als: ['Alsace and Moselle', 'Elsass und Moselle'] },
    rules: [NEW_YEAR, EASTER.monday, MAY, on('victory', '05-08'), EASTER.ascension, EASTER.whitMonday, on('national', '07-14'), ASSUMPTION, ALL_SAINTS, on('armistice', '11-11'), CHRISTMAS, on('good_friday', 'easter-2', { in: 'als' }), on('boxing_day', '12-26', { in: 'als' })],
  },
  gb: {
    name: ['United Kingdom', 'Vereinigtes Königreich'], regions: { eaw: ['England and Wales', 'England und Wales'], nir: ['Northern Ireland', 'Nordirland'], sct: ['Scotland', 'Schottland'] }, weekend: 'next',
    rules: [
      NEW_YEAR, on('second_january', '01-02', { in: 'sct' }), on('st_patrick', '03-17', { in: 'nir' }), EASTER.goodFriday, on('easter_monday', 'easter+1', { in: 'eaw nir' }), on('labour', 'mo1/05', { if: isNotIn(2020), else: '05-08' }), on('civic', 'mo-1/05', { if: isNotIn(2022), else: '06-02' }), on('world_cup', '06-15', { in: 'sct', from: 2026, to: 2026 }), on('boyne', '07-12', { in: 'nir' }),
      on('civic', 'mo1/08', { in: 'sct' }), on('civic', 'mo-1/08', { in: 'eaw nir' }), on('st_andrew', '11-30', { in: 'sct' }), CHRISTMAS, SECOND_CHRISTMAS,
      // the jubilee and the funeral of the Queen, and the coronation of the King
      on('civic', '06-03', { from: 2022, to: 2022 }), on('civic', '09-19', { from: 2022, to: 2022 }), on('civic', '05-08', { from: 2023, to: 2023 }),
    ],
  },
  ie: { name: ['Ireland', 'Irland'], rules: [NEW_YEAR, on('st_brigid', 'mo1/02', { from: 2023, if: isNoFirstFriday, else: '02-01' }), on('st_patrick', '03-17'), on('civic', '03-18', { from: 2022, to: 2022 }), EASTER.monday, on('may', 'mo1/05'), on('civic', 'mo1/06'), on('civic', 'mo1/08'), on('civic', 'mo-1/10'), CHRISTMAS, SECOND_CHRISTMAS] },
  it: {
    name: ['Italy', 'Italien'], regions: { all: ['without South Tyrol', 'ohne Südtirol'], bz: ['South Tyrol', 'Südtirol'] },
    rules: [NEW_YEAR, EPIPHANY, on('easter', 'easter+0'), EASTER.monday, on('liberation', '04-25'), MAY, on('republic', '06-02'), ASSUMPTION, on('francis', '10-04', { from: 2026 }), ALL_SAINTS, on('unity', 'su1/11'), IMMACULATE, CHRISTMAS, SECOND_CHRISTMAS, on('whit_monday', 'easter+50', { in: 'bz' })],
  },
  lu: { name: ['Luxembourg', 'Luxemburg'], rules: [NEW_YEAR, EASTER.monday, MAY, EASTER.ascension, on('europe', '05-09', { from: 2019 }), EASTER.whitMonday, on('national', '06-23'), ASSUMPTION, ALL_SAINTS, CHRISTMAS, SECOND_CHRISTMAS] },
  nl: {
    name: ['Netherlands', 'Niederlande'],
    rules: [NEW_YEAR, EASTER.goodFriday, on('easter', 'easter+0'), EASTER.monday, on('kings_day', '04-27', { if: (day) => weekdayOf(day) !== 0, else: '04-26' }), on('liberation', '05-05', { if: (day) => day.getUTCFullYear() % 5 === 0 }), EASTER.ascension, on('whit_sunday', 'easter+49'), EASTER.whitMonday, CHRISTMAS, SECOND_CHRISTMAS],
  },
  no: { name: ['Norway', 'Norwegen'], rules: [NEW_YEAR, on('maundy_thursday', 'easter-3'), EASTER.goodFriday, on('easter', 'easter+0'), EASTER.monday, MAY, on('constitution', '05-17'), EASTER.ascension, on('whit_sunday', 'easter+49'), EASTER.whitMonday, CHRISTMAS, SECOND_CHRISTMAS] },
  pl: { name: ['Poland', 'Polen'], rules: [NEW_YEAR, EPIPHANY, on('easter', 'easter+0'), EASTER.monday, MAY, on('third_may', '05-03'), on('whit_sunday', 'easter+49'), on('corpus_christi', 'easter+60'), ASSUMPTION, ALL_SAINTS, on('independence', '11-11'), on('independence', '11-12', { from: 2018, to: 2018 }), on('christmas_eve', '12-24', { from: 2025 }), CHRISTMAS, SECOND_CHRISTMAS] },
  pt: { name: ['Portugal', 'Portugal'], rules: [NEW_YEAR, EASTER.goodFriday, on('easter', 'easter+0'), on('liberation', '04-25'), MAY, on('corpus_christi', 'easter+60'), on('national', '06-10'), ASSUMPTION, on('republic', '10-05'), ALL_SAINTS, on('restoration', '12-01'), IMMACULATE, CHRISTMAS] },
  se: { name: ['Sweden', 'Schweden'], rules: [NEW_YEAR, EPIPHANY, EASTER.goodFriday, on('easter', 'easter+0'), EASTER.monday, MAY, EASTER.ascension, on('whit_sunday', 'easter+49'), on('national', '06-06'), on('midsummer', 'sa>06-19'), on('all_saints', 'sa>10-30'), CHRISTMAS, SECOND_CHRISTMAS] },
  us: {
    name: ['United States, federal', 'Vereinigte Staaten, Bund'], weekend: 'nearest',
    rules: [NEW_YEAR, on('mlk', 'mo3/01'), on('presidents', 'mo3/02'), on('memorial', 'mo-1/05'), on('juneteenth', '06-19', { from: 2021 }), on('independence', '07-04'), on('labour', 'mo1/09'), on('columbus', 'mo2/10'), on('veterans', '11-11'), on('thanksgiving', 'th4/11'), CHRISTMAS],
  },
} as const satisfies Record<string, Country>

const day = (year: number, month: number, date: number): number => Date.UTC(year, month - 1, date)
const WEEKDAYS = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa']

/** Easter Sunday of the Gregorian calendar (the rule of Meeus, Jones and Butcher). */
export function easterOf(year: number): number {
  const [a, b, c] = [year % 19, Math.floor(year / 100), year % 100]
  const [d, e, f] = [Math.floor(b / 4), b % 4, Math.floor((b + 8) / 25)]
  const h = (19 * a + b - d - Math.floor((b - f + 1) / 3) + 15) % 30
  const l = (32 + 2 * e + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return day(year, Math.floor(n / 31), (n % 31) + 1)
}

/** The first Thursday of April, and the second one when the first is in the Holy Week. */
function fahrtsfest(year: number): number {
  const first = momentOf('th1/04', year)
  return first === easterOf(year) - 3 * DAY_MS ? first + 7 * DAY_MS : first
}

function momentOf(when: When, year: number): number {
  if (when === 'fahrtsfest') return fahrtsfest(year)
  const easter = /^easter([+-]\d+)$/.exec(when)
  if (easter) return easterOf(year) + Number(easter[1]) * DAY_MS
  const nth = /^([a-z]{2})(-?\d)(\+\d)?\/(\d\d)$/.exec(when)
  if (nth) {
    const [weekday, place, month] = [WEEKDAYS.indexOf(nth[1]!), Number(nth[2]), Number(nth[4])]
    const from = place > 0 ? day(year, month, 1) : day(year, month + 1, 0)
    const away = place > 0 ? (weekday - new Date(from).getUTCDay() + 7) % 7 : -((new Date(from).getUTCDay() - weekday + 7) % 7)
    return from + (away + (place > 0 ? place - 1 : place + 1) * 7 + Number(nth[3] ?? 0)) * DAY_MS
  }
  const beside = /^([a-z]{2})([<>])(\d\d)-(\d\d)$/.exec(when)
  if (beside) {
    const [weekday, step] = [WEEKDAYS.indexOf(beside[1]!), beside[2] === '<' ? -1 : 1]
    let at = day(year, Number(beside[3]), Number(beside[4])) + step * DAY_MS
    while (new Date(at).getUTCDay() !== weekday) at += step * DAY_MS
    return at
  }
  const [month, date] = when.split('-').map(Number)
  return day(year, month!, date!)
}

const isWeekend = (at: number): boolean => [0, 6].includes(new Date(at).getUTCDay())
/** By their day at midnight in UTC. */
type HolidaysOfYear = ReadonlyMap<number, HolidayName>
const known = new Map<string, HolidaysOfYear>()

/** Those whose law is of this year. In the United States one of them can be on the last day of the year before. */
function ofYear(place: string, year: number): HolidaysOfYear {
  const key = `${place} ${year}`
  const before = known.get(key)
  if (before) return before
  const [code, ...rest] = place.split('-')
  const [country, region] = [COUNTRIES[code as keyof typeof COUNTRIES] as Country, rest.join('-')]
  const found = new Map<number, HolidayName>()
  for (const { name, when, in: places, from = 0, to = Infinity, if: fits, else: other } of country.rules) {
    if (year < from || year > to || (places !== undefined && !places.split(' ').includes(region))) continue
    const at = momentOf(when, year)
    if (!fits || fits(new Date(at))) found.set(at, name)
    else if (other !== undefined) found.set(momentOf(other, year), name)
  }
  const { weekend } = country
  if (weekend) {
    for (const [at, name] of [...found].sort(([a], [b]) => a - b)) {
      if (!isWeekend(at)) continue
      let instead = weekend === 'nearest' && new Date(at).getUTCDay() === 6 ? at - DAY_MS : at + DAY_MS
      while (weekend === 'next' && (isWeekend(instead) || found.has(instead))) instead += DAY_MS
      found.set(instead, name)
    }
  }
  known.set(key, found)
  // a schedule looks nine years ahead at most
  if (known.size > 500) known.delete(known.keys().next().value!)
  return found
}

const namesOf = ([en, de]: readonly [string, string]): Words => ({ en, de })

export interface HolidayCalendar extends Words {
  /** `de` for the names, and `de-be` for one of the regions. */
  id: string
  /** Where days differ from region to region, one of them has to be chosen. */
  regions: Array<Words & { id: string }>
}

/** The countries and their regions, for the form of a schedule. */
export const holidayCalendars = (): HolidayCalendar[] =>
  Object.entries(COUNTRIES as Readonly<Record<string, Country>>).map(([id, { name, regions = {} }]) => ({ id, ...namesOf(name), regions: Object.entries(regions).map(([region, words]) => ({ id: `${id}-${region}`, ...namesOf(words) })) }))

/** Each place with its name: `de-be` is "Germany, Berlin". */
const PLACES: ReadonlyMap<string, Words> = new Map(holidayCalendars().flatMap(({ id, regions, en, de }): Array<[string, Words]> => (regions.length === 0 ? [[id, { en, de }]] : regions.map((one) => [one.id, { en: `${en}, ${one.en}`, de: `${de}, ${one.de}` }]))))
/** `at`, or `de-be`: a place whose holidays are known here. */
export const isHolidayPlace = (place: string): boolean => PLACES.has(place)
export const nameOfPlace = (place: string): Words => PLACES.get(place) ?? { en: place, de: place }

/** What this day is there, or null. `at`: midnight in UTC. */
export function holidayOn(place: string, at: number): Words | null {
  if (!isHolidayPlace(place)) return null
  const year = new Date(at).getUTCFullYear()
  // the 1st of January that is a Saturday is a day of the year before
  const name = ofYear(place, year).get(at) ?? ofYear(place, year + 1).get(at)
  return name === undefined ? null : namesOf(NAMES[name])
}

/** The days of a year on which something is closed there, for whoever checks them against the list of the country. */
export function holidaysOf(place: string, year: number): string[] {
  const days = [...ofYear(place, year).keys(), ...ofYear(place, year + 1).keys()].filter((at) => new Date(at).getUTCFullYear() === year)
  return [...new Set(days)].sort((a, b) => a - b).map((at) => new Date(at).toISOString().slice(0, 10))
}
