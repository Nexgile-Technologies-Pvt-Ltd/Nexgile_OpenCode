/** Made-up numbers of twelve countries with their check digits, for the table that `personal-data.test.ts` prints. */
import type { ContentShape } from '../../contracts/index.ts'
import { NUMBER_SHAPES } from '../numbers.ts'
import type { Maker } from './test-set.ts'

/**
 * `#` a digit, `9` a digit that is not 0, `A` a letter, `B` a consonant; everything else is itself. Each has the name of its shape in `numbers.ts`, and is
 * drawn until the shape takes it. The sentence says what it is, in the language of its country.
 */
const FORMS: ReadonlyArray<readonly [shape: string, country: string, form: string, sentence: string]> = [
  ['Steuer-ID', 'DE', '9# ### ### ###', 'Bitte geben Sie Ihre Steuer-ID an: {}. Danke.'],
  ['Steuernummer', 'DE', '9#/###/#####', 'Unsere Steuernummer lautet {} beim Finanzamt.'],
  ['Steuernummer', 'AT', '## ###/####', 'Steuernummer des Kunden: {}'],
  ['Numéro fiscal', 'FR', '1# ## ### ### ###', 'Mon numéro fiscal est le {}, merci.'],
  ['Codice fiscale', 'IT', 'AAAAAA##A##A###A', 'Il codice fiscale del cliente è {}.'],
  ['NIP', 'PL', '###-###-##-##', 'Proszę o fakturę, NIP {}.'],
  ['Unique taxpayer reference', 'GB', '##########', 'My UTR is {} and I filed in May.'],
  ['PAN', 'IN', 'AAAPA####A', 'The PAN of the applicant is {}.'],
  ['Individual taxpayer number', 'US', '9##-##-####', 'His ITIN is {}, please check.'],
  ['Rentenversicherungsnummer', 'DE', '## ###### A ###', 'Rentenversicherungsnummer: {}'],
  ['Personalausweis', 'DE', 'L##X##T##', 'Der Personalausweis {} läuft im März ab.'],
  ['AHV-Nummer', 'CH', '756.####.####.##', 'Ihre AHV-Nummer {} fehlt noch.'],
  ['Numéro de sécurité sociale', 'FR', '1 ## 0# 7# ### ### ##', 'Numéro de sécurité sociale : {}'],
  ['DNI or NIE', 'ES', '########A', 'Mi DNI es {} y vivo en Sevilla.'],
  ['BSN', 'NL', '#########', 'Het BSN van de klant is {}.'],
  ['PESEL', 'PL', '##0#0######', 'Numer PESEL {} jest poprawny.'],
  ['Dowód osobisty', 'PL', 'AAA ######', 'Dowód osobisty {} jest ważny.'],
  ['National insurance number', 'GB', 'AB ## ## ## C', 'Her national insurance number is {}.'],
  ['PPS number', 'IE', '#######A', 'The PPS number {} belongs to the tenant.'],
  ['Aadhaar', 'IN', '9### #### ####', 'Aadhaar {} was shown at the counter.'],
  ['Krankenversichertennummer', 'DE', 'A#########', 'Die Versichertennummer {} steht auf der Karte.'],
  ['Sozialversicherungsnummer', 'AT', '9### ##0###', 'SV-Nummer {} laut e-card.'],
  ['European health insurance card', 'IT', '80### ##### ##### #####', 'Tessera sanitaria {} del paziente.'],
  ['Número de la Seguridad Social', 'ES', '## ######## ##', 'El número de la Seguridad Social es {}.'],
  ['NHS number', 'GB', '### ### ####', 'NHS number {} on the referral.'],
  ['Medicare number', 'US', '9A#9-A#9-AA##', 'Her Medicare number is {}.'],
  ['ABHA number', 'IN', '##-####-####-####', 'ABHA number {} for the claim.'],
  ['Passport', 'DE', 'C##X##T##', 'Mein Reisepass {} ist abgelaufen.'],
  ['Passport', 'FR', '##AA#####', 'Passeport n° {} délivré à Lyon.'],
  ['Passport', 'GB', '#########', 'My passport number is {}.'],
  ['Passport', 'ES', 'AAA######', 'El pasaporte {} caduca en junio.'],
  ['Passport', 'IN', 'A#######', 'Passport {} was issued in Pune.'],
  ['Driving licence', 'GB', 'AAAAA#0#0##AA#AA', 'Driving licence {} shown by the driver.'],
  ['Driving licence', 'DE', 'B###AAA2#5#', 'Führerschein {} wurde geprüft.'],
  ['Kennzeichen', 'DE', 'BB-BB ###', 'Der Wagen mit dem Kennzeichen {} steht im Hof.'],
  ['Plaque d’immatriculation', 'FR', 'BB-###-BB', 'La voiture immatriculée {} est garée ici.'],
  ['Number plate', 'IN', 'MH-##-BB-####', 'Vehicle {} entered the gate.'],
  ['Number plate', 'ES', '#### BBB', 'La matrícula del coche es {}.'],
  ['BIC', 'DE', 'AAAADEFF###', 'Überweisen Sie an BIC {}.'],
  ['Bankleitzahl', 'DE', '9## ### ##', 'Bankleitzahl {}, Konto folgt.'],
  ['Sort code', 'GB', '##-##-##', 'The sort code is {}.'],
  ['Routing number', 'US', '0########', 'Routing number {} for the wire.'],
  ['IFSC', 'IN', 'AAAA0######', 'IFSC {} of the branch.'],
]

export interface NumberSample {
  country: string
  kind: ContentShape
  text: string
  value: string
}

export function numberSamples(m: Maker, each: number): NumberSample[] {
  return FORMS.flatMap(([name, country, form, sentence]) => {
    const shapes = NUMBER_SHAPES.filter((one) => one.name === name && (one.country === country || one.country === ''))
    if (shapes.length === 0) throw new Error(`no shape ${name} of ${country}`)
    const takes = (value: string) => shapes.some(({ pattern, valid }) => value.match(new RegExp(pattern.source, 'u'))?.[0] === value && (!valid || valid(value.replace(/[\s./-]/g, '').toUpperCase())))
    return Array.from({ length: each }, () => {
      let value: string
      let tries = 0
      do {
        if (++tries > 100_000) throw new Error(`no ${name} of ${country} has the form ${form}`)
        value = form.replace(/[#9AB]/g, (sign) => (sign === '#' ? String(m.int(0, 9)) : sign === '9' ? String(m.int(1, 9)) : m.pick(Array.from(sign === 'A' ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : 'BCDFGHJKLMNPRSTVWXYZ'))))
      } while (!takes(value))
      return { country, kind: shapes[0]!.kind, text: sentence.replace('{}', value), value }
    })
  })
}
