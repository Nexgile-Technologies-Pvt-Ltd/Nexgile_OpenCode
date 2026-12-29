/**
 * SAF-2, SAF-3: the same record is judged alike as fields of a case and as a text: JSON, XML, a table, what a form sends. Somebody who pastes it on the
 * page "Try the rules" sees what a run does, and what a tool gives back as a text is no worse off than what it gives back as fields.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { CONTENT_SHAPES } from '../../contracts/index.ts'
import { randomFrom } from '../../testing/random.ts'
import { rulesForText } from '../alone/index.ts'
import { createContentChecks, MemoryHiddenValues } from '../index.ts'
import { processMeaningFinder } from '../meaning/finder.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())

const hide = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, 'hide' as const]))
const policy = rulesForText({ organization: { content: { places: { input: hide } } } })
type Item = Record<string, string>
const checks = () => createContentChecks({ values: new MemoryHiddenValues(), meanings, policyOf: () => policy })
const looked = async <T extends string | Item>(value: T) => (await checks().check({ areaId: 'area', caseId: 'case', place: 'input', value })).value

/** Names of fields and values of each kind. All values are made up. */
const KINDS: ReadonlyArray<[fields: readonly string[], values: readonly string[]]> = [
  [['name', 'customer_name', 'lastName', 'last_name', 'contact', 'Ansprechpartner', 'Nachname', 'kunde', 'full name', 'account_holder', 'patientName'], ['Klein', 'Sommer', 'Anna Berger', 'Ayse Yilmaz', 'Koch', 'Baker', 'Rose Hill', 'Vogel', 'Peter Klein']],
  [['phone', 'telefon', 'mobile_number', 'phoneNumber', 'tel', 'Handy', 'contact_phone', 'fax'], ['0431 1234567', '01701234567', '(0221) 998877', '4930123456']],
  [['birth_date', 'dateOfBirth', 'dob', 'geburtsdatum', 'born', 'date_of_birth', 'geb_datum'], ['1984-03-12', '12.03.1984', '03/12/1984', '12 March 1984']],
  [['tax_id', 'steuer_id', 'taxId', 'Steuer-ID', 'steuernummer', 'tax_number'], ['65929970489', '181/815/08155', '65 929 970 489']],
  [['passport', 'passport_number', 'passportNo', 'reisepass', 'reisepassnummer'], ['C01X00T47']],
  [['driving_licence', 'drivers_license_number', 'fuehrerschein', 'Führerscheinnummer'], ['B072RRE2I55', 'MORGA657054SM9IJ']],
  [['versichertennummer', 'kvnr'], ['A123456780']],
  [['number_plate', 'kennzeichen', 'license_plate', 'vehicle_registration'], ['KI-AB 1234', 'AB12 CDE', 'B MW 123']],
  [['street', 'address', 'strasse', 'anschrift', 'delivery_address', 'home_address'], ['Lindenstraße 12', 'Am Markt 5', '221B Baker Street', '12 High Street, Leeds']],
  [['user', 'username', 'login', 'user_name', 'benutzername', 'created_by', 'last_modified_by'], ['aberger', 'p.klein', 'klein77']],
  [['client_ip', 'ipAddress', 'remote_addr'], ['10.2.3.4', '93.184.216.34']],
]
const NOBODY: Readonly<Record<string, readonly string[]>> = {
  status: ['open', 'in stock'], city: ['Kiel', 'Florence'], amount: ['300', '19.99'], created_at: ['2026-05-04'], color: ['Rose', 'Winter White'], created_by: ['import', 'system', 'batch'], order_id: ['4711', 'A-100'], department: ['Sales'],
}

const tag = (field: string): string => field.replace(/[^\p{L}\p{N}_-]/gu, '_')
const each = (one: Item, write: (field: string, value: string) => string, between = ''): string => Object.entries(one).map(([field, value]) => write(field, value)).join(between)
const FORMS: Readonly<Record<string, (one: Item) => string>> = {
  JSON: (one) => JSON.stringify(one),
  'JSON in lines, behind a sentence': (one) => `The system says:\n${JSON.stringify({ data: [one] }, null, 2)}\nWhat now?`,
  'JSON in a field of JSON': (one) => JSON.stringify({ payload: JSON.stringify(one) }),
  'an object of a program': (one) => `{ ${each(one, (field, value) => `${tag(field)}: '${value}'`, ', ')} }`,
  YAML: (one) => each(one, (field, value) => `${field}: ${value}`, '\n'),
  XML: (one) => `<row>${each(one, (field, value) => `<${tag(field)}>${value}</${tag(field)}>`)}</row>`,
  'attributes of XML': (one) => `<row ${each(one, (field, value) => `${tag(field)}="${value}"`, ' ')}/>`,
  'a table of a page': (one) => `<table><tr>${each(one, (field) => `<th>${field}</th>`)}</tr><tr>${each(one, (_, value) => `<td>${value}</td>`)}</tr></table>`,
  CSV: (one) => `${Object.keys(one).join(';')}\n${Object.values(one).join(';')}`,
  Markdown: (one) => `| ${Object.keys(one).join(' | ')} |\n|${each(one, () => ' --- ', '|')}|\n| ${Object.values(one).join(' | ')} |`,
  'what a form sends': (one) => new URLSearchParams({ ...one, send: '1' }).toString(),
}

/** Records with one field of each of six kinds, and two that say nothing about a person. */
function records(many: number): Item[] {
  const { below } = randomFrom(2034)
  const pick = <T>(some: readonly T[]): T => some[below(some.length)]!
  return Array.from({ length: many }, () => {
    const kinds = [...KINDS]
    const one: Item = {}
    for (let i = 0; i < 6; i++) {
      const [[fields, values]] = kinds.splice(below(kinds.length), 1) as [(typeof KINDS)[number]]
      one[pick(fields)] = pick(values)
    }
    for (let i = 0; i < 2; i++) {
      const field = pick(Object.keys(NOBODY))
      one[field] ??= pick(NOBODY[field]!)
    }
    return one
  })
}
const ITEMS = records(60)

describe('a record as a text', () => {
  const found = Promise.all(ITEMS.map(looked))
  for (const [name, write] of Object.entries(FORMS)) {
    test(`${name}: what is hidden as a field is hidden here, and nothing else`, async () => {
      const wrong: string[] = []
      let values = 0
      for (const [i, one] of ITEMS.entries()) {
        const asFields = (await found)[i]!
        const text = decodeURIComponent((await looked(write(one))).replaceAll('+', ' '))
        for (const [field, value] of Object.entries(one)) {
          // two fields of one record can hold parts of the same words
          if (Object.values(one).filter((other) => other.includes(value)).length > 1) continue
          values++
          const isHidden = !String(asFields[field] ?? '').includes(value)
          if (isHidden === text.includes(value)) wrong.push(`${field}: ${value} (${isHidden ? 'stays' : 'is hidden'} in the text)`)
        }
      }
      expect(values).toBeGreaterThan(350)
      expect(wrong).toEqual([])
    }, 60_000)
  }

  test('the names of fields stay what they are', async () => {
    for (const one of await found) for (const field of Object.keys(one)) expect(field).not.toStartWith('[')
  })
})

test('who did something is hidden, and a program that did it is not', async () => {
  const written = 'ticket;created_by;closed_by\n4711;aberger;import\n4712;p.klein;system\n4713;Anna Berger;batch'
  const [, first, second, third] = (await looked(written)).split('\n')
  expect(first).toMatch(/^4711;\[user \d+ \w+\];import$/)
  expect(second).toMatch(/^4712;\[user \d+ \w+\];system$/)
  expect(third).toMatch(/^4713;\[person \d+ \w+\];batch$/)
})
