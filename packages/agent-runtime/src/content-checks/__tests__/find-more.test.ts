/** SAF-3: the numbers of a person in twelve countries, dates of birth, addresses of computers and places on the map. Every number is made up. */
import { describe, expect, test } from 'bun:test'
import { USUAL_SHAPES, type ContentShape } from '../../contracts/index.ts'
import { findInText, sameValueKey } from '../find.ts'
import { MORE_SHAPES } from '../find-more.ts'
import { NUMBER_SHAPES } from '../numbers.ts'

const ALL: ReadonlySet<ContentShape> = new Set(USUAL_SHAPES)
const found = (text: string, asked = ALL): string[] => findInText(text, asked).map(({ kind, start, end }) => `${kind}: ${text.slice(start, end)}`)
/** Each text with what is found in it. */
const each = (cases: Record<string, string[]>) => {
  for (const [text, expected] of Object.entries(cases)) expect({ text, found: found(text) }).toEqual({ text, found: expected })
}

describe('numbers of countries', () => {
  test('tax', () => {
    each({
      'Steuer-ID: 86 095 742 719': ['tax_id: 86 095 742 719'],
      'Meine Steueridentifikationsnummer ist 47036892816.': ['tax_id: 47036892816'],
      'Steuernummer 21/815/08150 beim Finanzamt': ['tax_id: 21/815/08150'],
      'Votre numéro fiscal : 30 23 217 600 053': ['tax_id: 30 23 217 600 053'],
      'Codice fiscale RSSMRA85T10A562S, grazie': ['tax_id: RSSMRA85T10A562S'],
      'RSSMRA85T10A562S': ['tax_id: RSSMRA85T10A562S'],
      'NIP: 856-734-62-15': ['tax_id: 856-734-62-15'],
      'UTR 19558 39661': ['tax_id: 19558 39661'],
      'PAN card ABCPK1234D': ['tax_id: ABCPK1234D'],
      'The ITIN is 912-90-3456': ['tax_id: 912-90-3456'],
      'EIN 12-3456789': ['tax_id: 12-3456789'],
    })
  })

  test('identity cards and social insurance', () => {
    each({
      'Rentenversicherungsnummer 15 070649 C 103': ['national_id: 15 070649 C 103'],
      '15070649C103': ['national_id: 15070649C103'],
      'Personalausweis L01X00T471, gültig bis 2031': ['national_id: L01X00T471'],
      'AHV-Nr. 756.9217.0769.85': ['national_id: 756.9217.0769.85'],
      'Sécurité sociale : 2 55 08 14 168 025 38': ['national_id: 2 55 08 14 168 025 38'],
      'Mi DNI es 12345678Z y el de ella X-1234567-L': ['national_id: 12345678Z', 'national_id: X-1234567-L'],
      'BSN 111222333': ['national_id: 111222333'],
      'PESEL 44051401359': ['national_id: 44051401359'],
      'Dowód osobisty ABA 300000': ['national_id: ABA 300000'],
      'NI number AB 12 34 56 C': ['national_id: AB 12 34 56 C'],
      'PPS number 1234567FA': ['national_id: 1234567FA'],
      'Aadhaar 2341 2341 2346': ['national_id: 2341 2341 2346'],
      '身份证号码 360426199101010071': ['national_id: 360426199101010071'],
      'CPF 390.533.447-05': ['national_id: 390.533.447-05'],
    })
  })

  test('health', () => {
    each({
      'Versichertennummer A123456780': ['health_id: A123456780'],
      'SV-Nummer 1237 010180': ['health_id: 1237 010180'],
      'NHS number 943 476 5919': ['health_id: 943 476 5919'],
      'Medicare number 1EG4-TE5-MK73': ['health_id: 1EG4-TE5-MK73'],
    })
  })

  test('passports, driving licences and plates', () => {
    each({
      'Reisepass C01X00T47': ['passport: C01X00T47'],
      'My passport number is 123456789.': ['passport: 123456789'],
      'Passeport : 09AB12345': ['passport: 09AB12345'],
      'Führerschein Nr. B072RRE2I55': ['driving_licence: B072RRE2I55'],
      'Driving licence MORGA657054SM9IJ': ['driving_licence: MORGA657054SM9IJ'],
      'Kennzeichen B-MK 1234': ['number_plate: B-MK 1234'],
      'Das Auto mit dem Kennzeichen M-AB 123 E steht dort': ['number_plate: M-AB 123'],
      'plaque AB-123-CD': ['number_plate: AB-123-CD'],
      'He drives AB12 CDE': ['number_plate: AB12 CDE'],
      'Matrícula 1234 BCD': ['number_plate: 1234 BCD'],
      'MH-12-AB-1234': ['number_plate: MH-12-AB-1234'],
    })
  })

  test('the two lines at the foot of a passport', () => {
    const lines = 'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10'
    expect(found(lines)).toEqual([`passport: ${lines}`])
    // with a check digit that is wrong it is something else
    expect(found(lines.replace('7408122', '7408123'))).toEqual([])
  })

  test('banks', () => {
    each({
      'BIC: NEXGDEFFXXX': ['bank_code: NEXGDEFFXXX'],
      'Bankleitzahl 100 500 00': ['bank_code: 100 500 00'],
      'Sort code 20-00-00': ['bank_code: 20-00-00'],
      'Routing number 111000025': ['bank_code: 111000025'],
      'IFSC NEXG0123456': ['bank_code: NEXG0123456'],
    })
  })

  test('a shape that many numbers have counts only beside its word', () => {
    each({
      'Bestellung 86095742719 ist da': [],
      'Order 111222333, invoice 1955839661': [],
      'Ticket 943 476 5919': [],
      'Artikel AB-123 und B-MK 1234': [],
      'Passport control closes at 18:00, gate 12345678': [],
      'Sein Reisepass ist weg. Rechnung 12345678': [],
      'The licence of this program is Apache-2.0': [],
      'NEXGDEFF': [],
    })
  })

  test('the word may stand in the head of a column, in the line above, or before a list', () => {
    each({
      'Kunde;Steuer-ID;Betrag\nA;86095742719;86095742719\nB;47036892816;5': ['tax_id: 86095742719', 'tax_id: 47036892816'],
      '| Nr | Reisepass |\n| --- | --- |\n| 12345678 | C01X00T47 |': ['passport: C01X00T47'],
      'Steuer-ID:\n86095742719': ['tax_id: 86095742719'],
      'Passports C01X00T47, C01X00T48 and C01X00T49': ['passport: C01X00T47', 'passport: C01X00T48', 'passport: C01X00T49'],
    })
  })

  test('two spellings of one number are the same value', () => {
    expect(sameValueKey({ kind: 'tax_id', value: '86 095 742 719' })).toBe(sameValueKey({ kind: 'tax_id', value: '86095742719' }))
    expect(sameValueKey({ kind: 'passport', value: 'c01x00t47' })).toBe(sameValueKey({ kind: 'passport', value: 'C01X00T47' }))
    // B-MK 12 and BM-K 12 are two cars
    expect(sameValueKey({ kind: 'number_plate', value: 'B-MK 12' })).not.toBe(sameValueKey({ kind: 'number_plate', value: 'BM-K 12' }))
  })

  test('all twelve countries of the plan have a number', () => {
    const countries = new Set(NUMBER_SHAPES.map(({ country }) => country))
    expect(['DE', 'AT', 'CH', 'FR', 'IT', 'ES', 'NL', 'PL', 'GB', 'IE', 'IN', 'US'].filter((country) => !countries.has(country))).toEqual([])
  })
})

describe('dates of birth', () => {
  test('beside a word that says so, in many languages and forms', () => {
    each({
      'geboren am 4.5.1980 in Bonn': ['birth_date: 4.5.1980'],
      'geb. 04.05.80': ['birth_date: 04.05.80'],
      'Geburtsdatum: 1980-05-04': ['birth_date: 1980-05-04'],
      'She was born on 4 May 1980.': ['birth_date: 4 May 1980'],
      'DOB: 05/04/1980': ['birth_date: 05/04/1980'],
      'date of birth May 4th, 1980': ['birth_date: May 4th, 1980'],
      'née le 4 mai 1980': ['birth_date: 4 mai 1980'],
      'Nacido el 4 de mayo de 1980': ['birth_date: 4 de mayo de 1980'],
      'nata il 4 maggio 1980': ['birth_date: 4 maggio 1980'],
      'geboren op 4 mei 1980': ['birth_date: 4 mei 1980'],
      'ur. 4 maja 1980': ['birth_date: 4 maja 1980'],
      '1980年5月4日出生': ['birth_date: 1980年5月4日'],
      'Name,Geburtsdatum\nA,04.05.1980\nB,05.06.1981': ['birth_date: 04.05.1980', 'birth_date: 05.06.1981'],
      'Dr Oliver Bishop examined Priya Young (9 November 1972) on 4 May 2026': ['birth_date: 9 November 1972'],
      'die Patientin Hannelore von Rabenau (11.10.1950)': ['birth_date: 11.10.1950'],
      'Born\n1980-05-04': ['birth_date: 1980-05-04'],
      // whole sentences, also with the word behind the day
      'Ich wurde am 04.05.1980 geboren.': ['birth_date: 04.05.1980'],
      'Ich bin am 4. Mai 1980 in Kiel geboren und am 4. Juni 2026 umgezogen': ['birth_date: 4. Mai 1980'],
      'geboren wurde ich am 04.05.1980': ['birth_date: 04.05.1980'],
      'Mein Geburtstag ist der 4. Mai 1980': ['birth_date: 4. Mai 1980'],
      'geboren am Sonntag, dem 4. Mai 1980': ['birth_date: 4. Mai 1980'],
      'geboren am vierten Mai 1980': ['birth_date: vierten Mai 1980'],
      'geb. Muster, 04.05.1980': ['birth_date: 04.05.1980'],
      'I was born on the 4th of May 1980': ['birth_date: 4th of May 1980'],
      'My birthday is May 4, 1980': ['birth_date: May 4, 1980'],
      'Born on Sunday, 4 May 1980': ['birth_date: 4 May 1980'],
      'nací el 4 de mayo de 1980': ['birth_date: 4 de mayo de 1980'],
      'nato a Roma il 4 maggio 1980': ['birth_date: 4 maggio 1980'],
      // as forms and systems write it
      '"birthDate":"1980-05-04T00:00:00.000Z"': ['birth_date: 1980-05-04'],
      'Geburtsdatum (TT.MM.JJJJ): 04.05.1980': ['birth_date: 04.05.1980'],
      'Geb.-Dat.: 04.05.1980': ['birth_date: 04.05.1980'],
      'DOB 19800504': ['birth_date: 19800504'],
      'DOB: 04-May-80': ['birth_date: 04-May-80'],
      'born 05/1980': ['birth_date: 05/1980'],
      'BDAY;VALUE=date:1980-05-04': ['birth_date: 1980-05-04'],
    })
  })

  test('other dates are none', () => {
    each({
      'Order of 4 May 1980': [],
      'Bestellung vom 04.05.1980': [],
      'Born in the USA, sold on 4 May 1980': [],
      'geboren am 45.13.1980': [],
      'Signed by Priya Young (9 November 2026)': [],
      'the invoice (4 May 1980)': [],
      'The baby is due on 4 May 2027': [],
      'Die Firma wurde am 4. Mai 1980 gegründet, der Sohn später geboren': [],
      'The idea was born. 4 May 1980 is the day of the fair': [],
      'Birth certificate issued: 04.05.2020': [],
      'Place of birth: Kiel, 04.05.2020': [],
      'z. B. 4.5.1980': [],
      'geboren: 99999999': [],
    })
  })
})

describe('addresses of computers', () => {
  test('found', () => {
    each({
      'Login from 203.0.113.77 failed': ['ip_address: 203.0.113.77'],
      'Client 10.0.0.5': ['ip_address: 10.0.0.5'],
      'IP: 1.2.3.4': ['ip_address: 1.2.3.4'],
      '2001:db8:85a3::8a2e:370:7334': ['ip_address: 2001:db8:85a3::8a2e:370:7334'],
      'fe80::1ff:fe23:4567:890a': ['ip_address: fe80::1ff:fe23:4567:890a'],
      'MAC 00:1A:2B:3C:4D:5E': ['mac_address: 00:1A:2B:3C:4D:5E'],
      '001a.2b3c.4d5e': ['mac_address: 001a.2b3c.4d5e'],
    })
  })

  test('a version, a time, a section and this computer itself are none', () => {
    each({
      'version 1.2.3.4': [],
      'Version 192.168.3.4 of the firmware': [],
      'See 4.2.1.3 of the contract': [],
      'Build 10.0.19045.3803': [],
      '127.0.0.1 and ::1': [],
      'mask 255.255.255.0': [],
      'at 12:30:45': [],
      'a::b': [],
      '12:30:45:12:30:45:12:30:45': [],
      '00:00:00:00:00:00': [],
    })
  })
})

describe('places on the map', () => {
  test('found', () => {
    each({
      '52.520008, 13.404954': ['location: 52.520008, 13.404954'],
      'GPS: 52.52, 13.40': [],
      'GPS 52.520, 13.405': ['location: 52.520, 13.405'],
      '52° 31\' 12.0" N, 13° 24\' 18.0" E': ['location: 52° 31\' 12.0" N, 13° 24\' 18.0" E'],
      '9F4MGC22+QX': ['location: 9F4MGC22+QX'],
      'https://maps.example.test/@52.5200,13.4049,15z': ['location: 52.5200,13.4049'],
      'lat: 52.520008\nlng: 13.404954': ['location: 52.520008', 'location: 13.404954'],
    })
  })

  test('two amounts, and numbers that are on no map', () => {
    each({
      '1.250, 2.750': [],
      '152.520008, 13.404954': [],
      'Prices 12.95, 13.95': [],
    })
  })
})

test('a kind is looked for only where the area asks for it', () => {
  const text = 'Steuer-ID 86095742719, Reisepass C01X00T47, geboren am 4.5.1980, IP 203.0.113.77'
  expect(found(text, new Set())).toEqual([])
  for (const kind of MORE_SHAPES) for (const one of found(text, new Set([kind]))) expect(one.startsWith(`${kind}: `)).toBe(true)
  expect(found(text, new Set<ContentShape>(['passport']))).toEqual(['passport: C01X00T47'])
})

test('a kind that goes through does not stand in the way of one that is hidden', () => {
  // the shape of an American phone number too
  const text = 'NHS number 943-476-5919'
  expect(found(text, new Set<ContentShape>(['health_id']))).toContain('health_id: 943-476-5919')
})

test('a long hostile text takes time in proportion to its length', () => {
  const pieces = ['Steuer-ID ', '1 2 3 ', 'geboren am ', 'geb. a, ', 'born on the ', '1.1.1980 in a ', '1. Mai 80 ', 'Tel. 0431 ', 'Tel. 1 2 ', 'a (at) b ', 'a at b dot ', '"a ', 'a.', 'a@ b. ', '1.2.3.4 ', 'a:b:c:', 'P<', '12.34, ', 'AB-', 'Passport A1, ', '| ', '\t', '° ', '\n', '1-', 'lat ', '(((', '99 ']
  for (const piece of pieces) {
    const time = (length: number) => {
      const text = piece.repeat(Math.ceil(length / piece.length)).slice(0, length)
      const since = performance.now()
      findInText(text, ALL)
      return performance.now() - since
    }
    time(20_000)
    const [short, long] = [Math.max(2, time(100_000)), time(400_000)]
    const isFast = long < short * 12 || long < 300
    expect({ piece, isFast, long: isFast ? 0 : long }).toEqual({ piece, isFast: true, long: 0 })
  }
}, 30_000)
