/**
 * How often the personal data finder is right and wrong (DSI-6), on a made-up set (made-up.ts, the same each time) and
 * on the technical documents of this repository:
 *
 *   bun scripts/personal-data/rates.ts            prints both tables
 *   bun scripts/personal-data/rates.ts --write    and writes the first into docs/specs/personal-data.md
 *
 * `scripts/__tests__/personal-data-rates.test.ts` runs with the other unit tests, each night too: it fails when a rate
 * passes its limit or the guide shows other numbers than the finder gives.
 */
import { Glob } from 'bun'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findPersonalData, PERSONAL_DATA_KINDS, type PersonalDataKind } from '../../packages/shared/src/personal-data/index.ts'
import * as made from './made-up.ts'

export const GUIDE = 'docs/specs/personal-data.md'
const ROOT = resolve(import.meta.dir, '../..')
const EACH = 300

interface KindSet {
  /** What stands in the guide. */
  what: string
  right(r: made.Random, i: number): string
  /** Looks like the kind and is none. */
  near(r: made.Random, i: number): string
}

const table = (heading: readonly string[], rows: ReadonlyArray<readonly string[]>) => [heading, heading.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n')
const rows = (n: number, row: (i: number) => string[]) => Array.from({ length: n }, (_, i) => row(i))
const number = (r: made.Random, n: number) => String(1 + Math.floor(r() * 9)) + Array.from({ length: n - 1 }, () => Math.floor(r() * 10)).join('')
/** `value` with its last digit changed. */
const broken = (value: string) => value.replace(/\d(?=\D*$)/, (d) => String((Number(d) + 1) % 10))

export const SETS: Readonly<Record<PersonalDataKind, KindSet>> = {
  person_name: {
    what: 'columns of names',
    right: (r) =>
      made.pick(r, [
        () => table(['No', 'First name', 'Last name'], rows(8, (i) => [String(i), made.pick(r, made.FIRST_NAMES), made.pick(r, made.SURNAMES)])),
        () => table(['Kunde', 'Telefon'], rows(8, () => [made.fullName(r), made.nationalPhone(r)])),
        () => table(['Name', 'E-Mail'], rows(8, () => [made.fullName(r), made.email(r)])),
        () => table(['Ansprechpartner', 'Ort'], rows(8, () => [made.fullName(r), 'Köln'])),
      ])(),
    near: (r) =>
      made.pick(r, [
        () => table(['Name', 'Type', 'Required'], [['customerId', 'uuid', 'yes'], ['Order Date', 'date', 'yes'], ['Total Amount', 'decimal', 'no']]),
        () => table(['Owner', 'Area'], [['Platform Team', 'Search'], ['Billing Team', 'Invoices'], ['Mobile Team', 'Android App']]),
        () => table(['Customer', 'Plan'], [['Northwind Traders', 'Team'], ['Kestrel Logistics', 'Enterprise'], ['Blue Harbour', 'Free']]),
        () => table(['Field', 'Example'], [['First name', '1 to 80 letters'], ['Last name', '1 to 80 letters']]),
      ])(),
  },
  email: {
    what: 'email addresses',
    right: (r) => made.pick(r, [`Please write to ${made.email(r)}.`, `<${made.email(r)}>`, `Kontakt: ${made.email(r)}, bitte`, `[mail](mailto:${made.email(r)})`]),
    near: (r) => made.pick(r, ['user@example.com', 'support@northwindmail.com', 'logo@2x.png', `left-pad@1.${number(r, 2)}.3`, 'git@github.com:acme/shop.git', 'https://deploy:word@host.northwindmail.com/x', '@media screen', 'anna@shop.test', 'getty@tty1.service']),
  },
  phone: {
    what: 'telephone numbers',
    right: (r) => made.pick(r, [`Call ${made.phone(r)} before noon.`, `Tel. ${made.nationalPhone(r)}`, `Handy: ${made.nationalPhone(r)}`, `(${made.phone(r)})`]),
    near: (r) => made.pick(r, [`Order ${number(r, 10)} was sent.`, `growth of +${number(r, 2)} 000 000 records`, `2026-12-${10 + Math.floor(r() * 20)} 10:15:00`, `serial 00${number(r, 9)}`, `lines +${number(r, 3)}/-${number(r, 5)}`, `part 0${number(r, 3)}-${number(r, 5)}`, `UTC+01:00`, `build 1.4.${number(r, 5)}`]),
  },
  address: {
    what: 'columns of street addresses',
    right: (r) =>
      made.pick(r, [
        () => table(['Kunde', 'Straße', 'Ort'], rows(8, () => [made.fullName(r), made.street(r), 'Köln'])),
        () => table(['No', 'Address'], rows(8, (i) => [String(i), made.street(r)])),
        () => table(['No', 'Lieferanschrift'], rows(8, (i) => [String(i), `${made.street(r)}, ${number(r, 5)} Köln`])),
      ])(),
    near: (r) =>
      made.pick(r, [
        () => table(['Service', 'Address'], [['API', 'http://localhost:4100'], ['Web', 'http://localhost:5180'], ['Mail', '127.0.0.1:8025']]),
        () => table(['Register', 'Address'], [['CTRL', '0x4000'], ['DATA', '0x4004'], ['STAT', '0x4008']]),
        () => table(['Address', 'Meaning'], [['The page a person opens', 'path'], ['The page after sign-in', 'path']]),
      ])(),
  },
  birth_date: {
    what: 'dates of birth',
    right: (r) => made.pick(r, [`${made.fullName(r)}, born on ${made.birthDate(r)}`, `Geburtsdatum: ${made.birthDate(r)}`, `date of birth ${made.birthDate(r)}`, `née le ${made.birthDate(r)}`]),
    near: (r) => made.pick(r, [`released on ${made.birthDate(r)}`, `Gültig ab ${made.birthDate(r)}`, 'date of birth: YYYY-MM-DD', 'The date of birth is checked against 31 days', `born out of the need for ${number(r, 3)} reports`]),
  },
  iban: {
    what: 'bank account numbers (IBAN)',
    right: (r) => `Pay to ${made.iban(r)} within 14 days`,
    near: (r) => made.pick(r, [`Pay to ${broken(made.iban(r))}`, `Part DE${number(r, 20).slice(0, 20)}x`, `ticket AT${number(r, 6)}`]),
  },
  card: {
    what: 'payment card numbers',
    right: (r) => `Card ${made.card(r)} was charged`,
    near: (r) => made.pick(r, [`Order ${made.orderNumber(r)}`, `Order ${number(r, 12)}`, `trace ${number(r, 24)}`, `amount ${number(r, 13)}.50`]),
  },
  national_id: {
    what: 'national numbers',
    right: (r) => made.pick(r, [`SSN ${made.socialSecurityNumber(r)}`, `Steuer-ID ${made.germanTaxId(r)}`, `Her number is ${made.socialSecurityNumber(r)}.`]),
    near: (r) => made.pick(r, [`Steuer-ID ${broken(made.germanTaxId(r))}`, `range 000-${number(r, 2)}-${number(r, 4)}`, `Article ${number(r, 11)}`, `room 9${number(r, 2)}-${number(r, 2)}-${number(r, 4)}`, `invoice ${number(r, 9)}`]),
  },
  ip_address: {
    what: 'public IP addresses',
    right: (r) => `Request from ${made.publicAddress(r)} at noon`,
    near: (r) => made.pick(r, ['listens on 127.0.0.1:4100', `node 10.1.${number(r, 2)}.7`, `version 17.8.${number(r, 2)}.1`, 'see 4.2.1.3 Payment', '192.168.0.12', '203.0.113.7', '10.0.0.0/8', '::1']),
  },
}

export interface KindRate {
  kind: PersonalDataKind
  what: string
  /** Shares of 1. */
  found: number
  wrong: number
}

export function measureRates(): KindRate[] {
  return PERSONAL_DATA_KINDS.map((kind, k) => {
    const r = made.random(1000 + k)
    let found = 0
    let wrong = 0
    for (let i = 0; i < EACH; i++) {
      if (findPersonalData(SETS[kind].right(r, i)).some((f) => f.kind === kind)) found++
      // any finding in a near miss is a wrong one, whatever its kind
      if (findPersonalData(SETS[kind].near(r, i)).length > 0) wrong++
    }
    return { kind, what: SETS[kind].what, found: found / EACH, wrong: wrong / EACH }
  })
}

/** The repository's own guides, records and descriptions, and those with a finding: ordinary technical documents. */
export function measureDocuments(): { documents: number; marked: string[] } {
  const files = ['docs/**/*.md', 'apps/*/README.md', 'packages/*/README.md'].flatMap((p) => [...new Glob(p).scanSync(ROOT)]).filter((f) => !f.includes('node_modules')).sort()
  return { documents: files.length, marked: files.filter((f) => findPersonalData(readFileSync(join(ROOT, f), 'utf8')).length > 0) }
}

const percent = (share: number) => `${(share * 100).toFixed(1).replace(/\.0$/, '')} %`

export function ratesTable(rates: readonly KindRate[]): string {
  return [`| Kind | Found of ${EACH} made-up examples | Wrong findings in ${EACH} near misses |`, '| --- | --- | --- |', ...rates.map((r) => `| ${r.what} | ${percent(r.found)} | ${percent(r.wrong)} |`)].join('\n')
}

const BLOCK = /(<!-- rates -->\n)[\s\S]*?(\n<!-- \/rates -->)/

/** The table as the guide shows it, or null when the guide has no place for it. */
export function tableInGuide(guide: string): string | null {
  return BLOCK.exec(guide) ? guide.slice(guide.indexOf('<!-- rates -->\n') + 15, guide.indexOf('\n<!-- /rates -->')) : null
}

if (import.meta.main) {
  const text = ratesTable(measureRates())
  console.log(text)
  const documents = measureDocuments()
  console.log(`\n${documents.marked.length} of ${documents.documents} documents of this repository have a finding${documents.marked.length > 0 ? `: ${documents.marked.join(', ')}` : ''}`)
  if (process.argv.includes('--write')) {
    const path = join(ROOT, GUIDE)
    const guide = readFileSync(path, 'utf8')
    if (!BLOCK.test(guide)) throw new Error(`${GUIDE} has no <!-- rates --> block`)
    writeFileSync(path, guide.replace(BLOCK, `$1${text}$2`))
    console.log(`${GUIDE} written`)
  }
}
