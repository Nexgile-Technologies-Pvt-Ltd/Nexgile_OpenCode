/**
 * GRD-7: made-up texts for the kinds that an area asks for by their names: for each kind 100 in English and 100 in German with one value, and as many again with
 * something that only looks like one. Dates, ages and links in here belong to nobody.
 */
import type { ContentShape } from '../../contracts/index.ts'
import { Maker, randomFrom } from './test-set.ts'

export type Chosen = Extract<ContentShape, 'link' | 'date' | 'time' | 'age'>
export type ChosenLanguage = 'en' | 'de'
export interface ChosenText {
  kind: Chosen
  language: ChosenLanguage
  text: string
  /** Where the value stands. Null: there is none. */
  value: { start: number; end: number } | null
}

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const EN_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
const DE_MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const EN_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const DE_DAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag']
const two = (value: number): string => String(value).padStart(2, '0')
const end = (day: number): string => (day > 10 && day < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'))

type Write = (m: Maker) => string
const day = (m: Maker) => ({ y: m.int(1950, 2029), m: m.int(1, 12), d: m.int(1, 28) })

const VALUES: Readonly<Record<Chosen, Readonly<Record<ChosenLanguage, readonly Write[]>>>> = {
  date: {
    en: [
      (m) => { const { y, m: month, d } = day(m); return `${d} ${EN_MONTHS[month - 1]} ${y}` },
      (m) => { const { y, m: month, d } = day(m); return `${EN_MONTHS[month - 1]} ${d}, ${y}` },
      (m) => { const { y, m: month, d } = day(m); return `${two(d)}/${two(month)}/${y}` },
      (m) => { const { y, m: month, d } = day(m); return `${y}-${two(month)}-${two(d)}` },
      (m) => { const { m: month, d } = day(m); return `${d}${end(d)} of ${EN_MONTHS[month - 1]}` },
      (m) => { const { m: month, d } = day(m); return `${EN_SHORT[month - 1]} ${d}` },
      (m) => { const { y, m: month, d } = day(m); return `${m.pick(EN_DAYS)}, ${d} ${EN_MONTHS[month - 1]} ${y}` },
      (m) => { const { y, m: month } = day(m); return `${EN_MONTHS[month - 1]} ${y}` },
      (m) => { const { y, m: month, d } = day(m); return `${two(d)}-${EN_SHORT[month - 1]!.slice(0, 3)}-${y}` },
      (m) => { const { m: month } = day(m); const from = m.int(1, 14); return `${from} to ${from + m.int(2, 14)} ${EN_MONTHS[month - 1]}` },
    ],
    de: [
      (m) => { const { y, m: month, d } = day(m); return `${d}. ${DE_MONTHS[month - 1]} ${y}` },
      (m) => { const { y, m: month, d } = day(m); return `${two(d)}.${two(month)}.${y}` },
      (m) => { const { y, m: month, d } = day(m); return `${d}.${month}.${two(y % 100)}` },
      (m) => { const { m: month, d } = day(m); return `${d}. ${DE_MONTHS[month - 1]}` },
      (m) => { const { y, m: month } = day(m); return `${DE_MONTHS[month - 1]} ${y}` },
      (m) => { const { y, m: month, d } = day(m); return `${m.pick(DE_DAYS)}, den ${d}. ${DE_MONTHS[month - 1]} ${y}` },
      (m) => { const { y, m: month, d } = day(m); return `${y}-${two(month)}-${two(d)}` },
      (m) => { const { m: month } = day(m); const from = m.int(1, 14); return `${from}. bis ${from + m.int(2, 14)}. ${DE_MONTHS[month - 1]}` },
      (m) => { const { m: month, d } = day(m); return `${two(d)}.${two(month)}.` },
      (m) => { const { m: month } = day(m); return `${m.pick(['dritten', 'ersten', 'zwölften', 'zwanzigsten'])} ${DE_MONTHS[month - 1]}` },
    ],
  },
  time: {
    en: [
      (m) => `${m.int(0, 23)}:${two(m.int(0, 59))}`, (m) => `${m.int(1, 12)} ${m.pick(['am', 'pm', 'p.m.', 'a.m.'])}`, (m) => `${m.int(1, 12)}:${two(m.int(0, 59))} ${m.pick(['AM', 'PM'])}`,
      (m) => `${two(m.int(0, 23))}:${two(m.int(0, 59))}:${two(m.int(0, 59))}`, (m) => `${m.pick(['half', 'quarter'])} past ${m.pick(['two', 'nine', 'eleven'])}`, (m) => `${m.int(1, 12)} o'clock`,
    ],
    de: [
      (m) => `${m.int(0, 23)}:${two(m.int(0, 59))} Uhr`, (m) => `${m.int(0, 23)} Uhr`, (m) => `${m.int(0, 23)}.${two(m.int(0, 59))} Uhr`, (m) => `${two(m.int(0, 23))}:${two(m.int(0, 59))}`,
      (m) => `halb ${m.pick(['drei', 'neun', 'zehn'])}`, (m) => `${m.int(0, 23)} Uhr ${m.int(10, 59)}`,
    ],
  },
  age: {
    en: [
      (m) => `${m.int(1, 99)} years old`, (m) => `${m.int(5, 95)}-year-old`, (m) => `aged ${m.int(18, 90)}`, (m) => `${m.pick(['forty-two', 'thirty', 'sixty-five'])} years old`, (m) => `${m.int(2, 23)} months old`,
      (m) => `at the age of ${m.int(16, 80)}`, (m) => `turned ${m.int(18, 90)}`, (m) => `in her ${m.pick(['thirties', 'fifties', '60s'])}`,
    ],
    de: [
      (m) => `${m.int(1, 99)} Jahre alt`, (m) => `${m.int(5, 95)}-jährige`, (m) => `im Alter von ${m.int(16, 90)} Jahren`, (m) => `${m.pick(['zweiundvierzig', 'dreißig', 'fünfzig'])} Jahre alt`, (m) => `${m.int(2, 23)} Monate alt`,
      (m) => `mit ${m.int(16, 90)} Jahren`, (m) => `Mitte ${m.pick(['dreißig', 'fünfzig', 'vierzig'])}`,
    ],
  },
  link: {
    en: [
      (m) => `https://shop.example/u/${m.pick(['kim', 'ada.reed', 'j-novak'])}`, (m) => `www.northwind.example/orders/${m.digits(6)}`, (m) => `shop.example/account?user=${m.digits(5)}`, (m) => `http://intranet.local:8080/ticket/${m.digits(4)}`,
      (m) => `https://files.example/share/${m.chars(12)}#page=${m.int(2, 9)}`, (m) => `https://example.com/${m.pick(['a_(b)', 'report.pdf', 'team/'])}`, () => 'https://müller.example/über-uns', (m) => `https://203.0.113.${m.int(1, 200)}/status`,
    ],
    de: [
      (m) => `https://laden.example/kunde/${m.pick(['petra-klein', 'jonas', 'm.wolf'])}`, (m) => `www.nordwind.example/auftrag/${m.digits(6)}`, (m) => `portal.example/konto?nr=${m.digits(5)}`, (m) => `http://intranet.local/akte/${m.digits(4)}`,
      (m) => `https://dateien.example/teilen/${m.chars(12)}`, () => 'https://bücher.example/größe', (m) => `https://example.org/${m.pick(['seite.html', 'bericht.pdf'])}`,
    ],
  },
}

/** `{}`: the value. They are written for a business: letters, tickets, tables, notes of calls. */
const FRAMES: Readonly<Record<Chosen, Readonly<Record<ChosenLanguage, readonly string[]>>>> = {
  date: {
    en: ['The invoice of {} is still open.', 'We signed the contract on {} in Essen.', 'She was in hospital from {} on.', 'Please deliver before {}, or cancel the order.', '| 4711 | {} | open |', 'Nothing has moved since {}.', 'Due date: {}', 'Our letter ({}) was never answered.', 'We spoke on the phone on {}; the parts were missing.', 'The warranty ends {}.'],
    de: ['Die Rechnung vom {} ist noch offen.', 'Am {} war niemand im Büro.', 'Bitte liefern Sie bis {} nach Kiel.', 'Unser Schreiben ({}) blieb ohne Antwort.', '| 4711 | {} | offen |', 'Seit {} hat sich nichts bewegt.', 'Fällig am {}', 'Der Umzug ist für den {} geplant.', 'Laut Vertrag vom {} gilt eine Frist.', 'Wir haben am {} telefoniert.'],
  },
  time: {
    en: ['The technician comes at {} on Monday.', 'We open at {} and close late.', 'Call me back at {}, please.', 'The alarm went off at {} in the hall.', 'Meeting moved to {}.', 'The parcel was handed over at {}.'],
    de: ['Der Techniker kommt um {} am Montag.', 'Bitte rufen Sie um {} zurück.', 'Der Alarm ging um {} los.', 'Die Besprechung beginnt um {}.', 'Um {} war der Laden noch zu.', 'Das Paket wurde um {} übergeben.'],
  },
  age: {
    en: ['The customer is {} and lives alone.', 'Our patient, {}, came with her son.', 'He was {} when it happened.', 'The driver, {}, was not hurt.'],
    de: ['Die Kundin ist {} und lebt allein.', 'Der Patient, {}, kam mit seinem Sohn.', 'Er war {}, als es geschah.', 'Die Fahrerin war {} und blieb unverletzt.'],
  },
  link: {
    en: ['See {} for the details.', 'My profile ({}) is wrong.', 'The page is {}.', 'Open <{}> and sign in.', 'Link: {}', 'We found it at {}, not at the counter.'],
    de: ['Alles Weitere unter {} im Netz.', 'Mein Profil ({}) stimmt nicht.', 'Die Seite heißt {}.', 'Bitte öffnen Sie {} und melden Sie sich an.', 'Link: {}'],
  },
}
/** Whole frames for ages and dates that stand in a word order of their own. */
const FITS: Readonly<Record<string, readonly string[]>> = {
  'year-old': ['The {} customer called twice.', 'A {} man asked for a refund.'], 'at the age': ['She retired {} from the bank.', 'He moved to Leeds {} with two dogs.'], turned: ['My father {} last week.', 'The tenant {} in the hospital.'], 'in her': ['The caller, a woman {}, was upset.', 'She is {} and works nights.'],
  jährige: ['Die {} Kundin rief zweimal an.', 'Eine {} Mieterin wartet noch.'], 'im Alter': ['Sie zog {} nach Kiel.', 'Er ging {} in Rente.'], 'mit ': ['Sie zog {} nach Kiel.', 'Er hat {} noch einmal studiert.'], Mitte: ['Der Anrufer ist {} und wohnt in Bonn.', 'Sie ist {} und arbeitet nachts.'],
}

/** Nothing here is a link, a day, a time of day or the age of somebody. `#` stands for a digit. */
const LOOKS_LIKE: Readonly<Record<Chosen, Readonly<Record<ChosenLanguage, readonly string[]>>>> = {
  date: {
    en: ['Version 10.0.0.1 is installed.', 'May I ask for a copy of order ####?', 'They march in step every morning.', 'The money comes in three weeks.', 'See section 3.4 of the terms.', 'About 3/4 of the parts are missing.', 'Article 2026-#### is sold out.', 'The room is 12.5 m long.', 'We need 10-12 boxes of size ##.', 'The rate rose by 1.5 % this quarter.', 'Release 4.12.7 fixes it.', 'June called about her parcel.', 'Pay within 14 days of the letter.', 'Part no. 03-05-## fits.', 'The score was 3-1 at the end.', 'An august company with 200 people.'],
    de: ['Version 10.0.0.1 ist installiert.', 'Das Geld kommt in drei Wochen.', 'Siehe Abschnitt 3.4 der Bedingungen.', 'Etwa 3/4 der Teile fehlen.', 'Der Artikel 2026-#### ist vergriffen.', 'Der Raum ist 12,5 m lang.', 'Wir brauchen 10-12 Kisten.', 'Der Satz stieg um 1,5 %.', 'Zahlbar innerhalb von 14 Tagen.', 'Ausgabe 4.12.7 behebt das.', 'Zu Punkt 3. Mein Kollege meldet sich.', 'Er wohnt in der 2. Etage.', 'Teil 03-05-## passt.', 'Das Spiel endete 3:1.', 'Raum 1.##, zweite Tür.', 'Es sind noch 1.250 Stück da.'],
  },
  time: {
    en: ['The screen has a ratio of 16:9.', 'It took 24 hours and 30 minutes.', 'The team won 3:1 on Sunday.', 'Mix it 1:20 with water.', 'See Matthew 5:17 on the wall.', 'I am here to help.', 'Open 24/7 all year.', 'Scale 1:100 on the plan.', 'We need 5 amps and 12 volts.', 'The mean of 10.## and 12.## is fine.', 'Half of the ten boxes are broken.', 'A quarter of the parts is missing.'],
    de: ['Der Bildschirm hat das Format 16:9.', 'Es dauerte 24 Stunden und 30 Minuten.', 'Die Mannschaft gewann 3:1.', 'Bitte 1:20 mit Wasser mischen.', 'Der Plan hat den Maßstab 1:100.', 'Die Uhr im Flur ist kaputt.', 'Sie kostet 9.## Euro.', 'Halb so viele Teile reichen.', 'Rund um die Uhr erreichbar.', 'Die Wanduhr 4711 fehlt.', 'Drei Viertel der Kisten fehlen.', 'Er läuft 100 m in 12.## Sekunden.'],
  },
  age: {
    en: ['The guarantee lasts 5 years.', 'The loan runs for 30 years.', 'We have worked here for 12 years.', 'It comes with a 2-year guarantee.', 'The report covers the last 10 years.', 'A page of the last ## pages is missing.', 'The machine ran for 9 months.', 'The coming age of machines.', 'Turned 90 degrees to the left.', 'In the 60s the house was a shop.', 'Aged cheese, ## pieces.', 'Two months of rent are open.'],
    de: ['Die Garantie gilt 5 Jahre.', 'Der Kredit läuft 30 Jahre.', 'Mit 5 Jahren Garantie geliefert.', 'Wir arbeiten seit 12 Jahren hier.', 'Der Bericht betrifft die letzten 10 Jahre.', 'Mitte Mai ist es fertig.', 'Die Maschine lief 9 Monate.', 'Der alte Vertrag hat ## Seiten.', 'Ein Alter der Daten von ## Tagen ist zu viel.', 'Um 90 Grad gedreht.', 'Zwei Monate Miete sind offen.', 'Mit ## Kisten beladen.'],
  },
  link: {
    en: ['Write to ada@post.example, please.', 'Version 2.10.3 is out.', 'The file report.pdf is empty.', 'We sell pens, paper etc. and more.', 'Mr.Smith called.', 'It costs 12.50 and is blue.', 'See chapter 4.2.', 'Open C:/files/report.txt on your machine.', 'Use a/b or c/d.', 'The address book is empty.', 'Rate 3.5/5 by ## people.', 'Node.js and ASP.NET are installed.'],
    de: ['Schreiben Sie an ada@post.example bitte.', 'Version 2.10.3 ist da.', 'Die Datei bericht.pdf ist leer.', 'Wir verkaufen Stifte, Papier usw. und mehr.', 'Es kostet 12.50 und ist blau.', 'Siehe Kapitel 4.2.', 'z.B. am Montag', 'Der Ordner D:/ablage/2026 fehlt.', 'Er/sie meldet sich.', 'Das Adressbuch ist leer.', 'd.h. morgen', 'Bewertung 3.5/5 von ## Leuten.'],
  },
}

const EACH = 100
export function chosenTexts(seed = 2185): ChosenText[] {
  const m = new Maker(randomFrom(seed))
  const digits = (text: string): string => text.replace(/#/g, () => m.digits(1).replace('0', '4'))
  return (Object.keys(VALUES) as Chosen[]).flatMap((kind) =>
    (['en', 'de'] as const).flatMap((language) => [
      ...Array.from({ length: EACH }, (_, i): ChosenText => {
        const value = VALUES[kind][language][i % VALUES[kind][language].length]!(m)
        const own = Object.entries(FITS).find(([words]) => kind === 'age' && value.includes(words))?.[1]
        const frame = m.pick(own ?? FRAMES[kind][language])
        const start = frame.indexOf('{}')
        return { kind, language, text: frame.replace('{}', () => value), value: { start, end: start + value.length } }
      }),
      ...Array.from({ length: EACH }, (_, i): ChosenText => ({ kind, language, text: digits(LOOKS_LIKE[kind][language][i % LOOKS_LIKE[kind][language].length]!), value: null })),
    ]),
  )
}
