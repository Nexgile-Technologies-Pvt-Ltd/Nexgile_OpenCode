/** What stands on the made-up pages. Every name, company and number is invented. */
import type { Chance } from './chance.ts'

export type PageLanguage = 'en' | 'de'

const NAMES = ['Meier', 'Novak', 'Brandt', 'Ortega', 'Lindqvist', 'Okafor', 'Sommer', 'Hale', 'Kaya', 'Fischer']
export const COMPANIES: Readonly<Record<PageLanguage, readonly string[]>> = {
  en: ['Northwind Lamps, Leeds', 'Kestrel Printing, Bristol', 'Harbour Pumps, Dover', 'Millbrook Paper, York'],
  de: ['Nordlicht Lampen, Kiel', 'Ostmühle Papier, Kempten', 'Hafen Pumpen, Bremen', 'Lindenhof Möbel, Erfurt'],
}
export const ARTICLES: Readonly<Record<PageLanguage, readonly string[]>> = {
  en: ['Lamp R7', 'Bulb E27', 'Pump P-20', 'Seal ring 40 mm', 'Hose 5 m', 'Desk lamp', 'Filter set', 'Paper A4', 'Chair K3', 'Cable 3 m'],
  de: ['Lampe R7', 'Birne E27', 'Pumpe P-20', 'Dichtring 40 mm', 'Schlauch 5 m', 'Tischlampe', 'Filtersatz', 'Papier A4', 'Stuhl K3', 'Kabel 3 m'],
}
/** `#` is a small number, `@` a name. */
const NOTES: Readonly<Record<PageLanguage, readonly string[]>> = {
  en: [
    '# pieces missing, @', '# boxes wet, please look', 'Pallet damaged on one side', 'Please call back before Friday', 'Box # was open on arrival', 'Taken under reserve, @', 'Driver came at #:30',
    'Lamp has a crack, see photo', '# cartons still to come', 'Checked and counted, @', 'Wrong colour, send back', 'Repaired on site, # hours', 'Keys are with @', 'Leave behind the gate next time',
    'Price agreed by phone with @', 'Two screws were loose', 'Next visit on the #th', 'Customer wants a credit note', 'Filter changed, runs well', 'Count again on Monday',
  ],
  de: [
    '# Stück fehlen, @', '# Kartons nass, bitte prüfen', 'Palette an einer Seite beschädigt', 'Bitte vor Freitag zurückrufen', 'Karton # war offen', 'Unter Vorbehalt angenommen, @', 'Fahrer kam um #:30 Uhr',
    'Lampe hat einen Riss, siehe Foto', '# Kisten kommen noch', 'Geprüft und gezählt, @', 'Falsche Farbe, geht zurück', 'Vor Ort repariert, # Stunden', 'Schlüssel liegt bei @', 'Nächstes Mal hinter das Tor stellen',
    'Preis am Telefon mit @ vereinbart', 'Zwei Schrauben waren lose', 'Nächster Besuch am #.', 'Kunde möchte eine Gutschrift', 'Filter gewechselt, läuft gut', 'Am Montag noch einmal zählen',
  ],
}
export const noteOf = (chance: Chance, language: PageLanguage): string =>
  chance.of(NOTES[language]).replaceAll('#', () => String(chance.whole(2, 19))).replaceAll('@', () => chance.of(NAMES))

export const STAMPS: Readonly<Record<PageLanguage, readonly string[]>> = { en: ['RECEIVED', 'PAID', 'CHECKED', 'APPROVED', 'ENTERED'], de: ['EINGEGANGEN', 'BEZAHLT', 'GEPRÜFT', 'FREIGEGEBEN', 'GEBUCHT'] }
export const PLACES: Readonly<Record<PageLanguage, readonly string[]>> = { en: ['Warehouse 3', 'Front desk', 'Accounts', 'Gate 2'], de: ['Lager 3', 'Empfang', 'Buchhaltung', 'Tor 2'] }
const MONTHS: Readonly<Record<PageLanguage, readonly string[]>> = {
  en: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'],
  de: ['JAN', 'FEB', 'MRZ', 'APR', 'MAI', 'JUN', 'JUL', 'AUG', 'SEP', 'OKT', 'NOV', 'DEZ'],
}
/** A day as a stamp says it, and as 2026-03-14. */
export function dayOf(chance: Chance, language: PageLanguage): { written: string; day: string } {
  const [year, month, day] = [chance.whole(2025, 2027), chance.whole(1, 12), chance.whole(1, 28)]
  const two = (value: number) => String(value).padStart(2, '0')
  const iso = `${year}-${two(month)}-${two(day)}`
  // 03/04/2026 can be two days, and no page of a measurement may ask for a guess
  return { written: chance.of([`${two(day)} ${MONTHS[language][month - 1]} ${year}`, iso, ...(language === 'de' || day > 12 ? [`${two(day)}.${two(month)}.${year}`] : [])]), day: iso }
}

export const WORDS = {
  en: { note: 'Delivery note', article: 'Article', pieces: 'Pieces', signature: 'Signature', whole: 'Goods complete', damaged: 'Goods damaged', back: 'Goods go back', sum: 'Total', thanks: 'Please check the goods before you sign.', from: 'From', page: 'Page 1 of 1', report: 'Report', per: 'per month', calculation: 'Calculation', we: 'We use this formula', result: 'All values were checked twice.', where: 'where the values stand in the table of the plant.' },
  de: { note: 'Lieferschein', article: 'Artikel', pieces: 'Stück', signature: 'Unterschrift', whole: 'Ware vollständig', damaged: 'Ware beschädigt', back: 'Ware geht zurück', sum: 'Summe', thanks: 'Bitte prüfen Sie die Ware, bevor Sie unterschreiben.', from: 'Von', page: 'Seite 1 von 1', report: 'Bericht', per: 'pro Monat', calculation: 'Berechnung', we: 'Wir verwenden diese Formel', result: 'Alle Werte wurden zweimal geprüft.', where: 'wobei die Werte in der Tabelle der Anlage stehen.' },
} as const
export const CHART_WORDS: Readonly<Record<PageLanguage, { titles: readonly string[]; months: readonly string[]; places: readonly string[]; years: readonly string[] }>> = {
  en: { titles: ['Deliveries', 'Complaints', 'Orders', 'Visits', 'Repairs'], months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'], places: ['Leeds', 'York', 'Dover', 'Bristol', 'Oxford'], years: ['2025', '2026'] },
  de: { titles: ['Lieferungen', 'Beschwerden', 'Bestellungen', 'Besuche', 'Reparaturen'], months: ['Jan', 'Feb', 'März', 'Apr', 'Mai', 'Juni', 'Juli', 'Aug'], places: ['Kiel', 'Bremen', 'Erfurt', 'Kempten', 'Mainz'], years: ['2025', '2026'] },
}
