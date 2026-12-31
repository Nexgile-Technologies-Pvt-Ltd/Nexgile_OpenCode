/** Made-up numbers of twelve countries with their check digits, for the table that `personal-data.test.ts` prints, and those of thirty more and of devices (GRD-7). */
import type { ContentShape } from '../../contracts/index.ts'
import { NUMBER_SHAPES } from '../numbers.ts'
import type { Maker } from './test-set.ts'

/**
 * `#` a digit, `9` a digit that is not 0, `A` a letter, `B` a consonant; everything else is itself. Each has the name of its shape in `numbers.ts`, and is
 * drawn until the shape takes it. The sentence says what it is, in the language of its country.
 */
type Form = readonly [shape: string, country: string, form: string, sentence: string]
const FORMS: readonly Form[] = [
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

export const MORE_FORMS: readonly Form[] = [
  ['Tax file number', 'AU', '### ### ###', 'My tax file number is {} and I start on Monday.'],
  ['Australian business number', 'AU', '## ### ### ###', 'Please put ABN {} on the invoice.'],
  ['IRD number', 'NZ', '###-###-###', 'Her IRD number is {}.'],
  ['NIF', 'PT', '### ### ###', 'O meu NIF é {}.'],
  ['AFM', 'GR', '#########', 'ΑΦΜ {} στην απόδειξη.'],
  ['Adóazonosító jel', 'HU', '8#########', 'Adóazonosító jel: {}'],
  ['RNOKPP', 'UA', '##########', 'РНОКПП {} у довідці.'],
  ['RFC', 'MX', 'GOMK840312AB#', 'El RFC del cliente es {}.'],
  ['CUIT', 'AR', '##-########-#', 'El CUIT de la empresa es {}.'],
  ['NRIC or FIN', 'SG', 'S#######A', 'The visitor showed NRIC {} at the gate.'],
  ['MyKad', 'MY', '8#0#1#-1#-####', 'MyKad {} telah disahkan.'],
  ['Thai identity card', 'TH', '#-####-#####-##-#', 'เลขประจำตัวประชาชน {}'],
  ['NIK', 'ID', '3#0#0#1#0#8###0#', 'NIK {} sudah terdaftar.'],
  ['Social insurance number', 'CA', '### ### ###', 'His social insurance number is {}.'],
  ['My Number', 'JP', '#### #### ####', 'マイナンバー {} を確認しました。'],
  ['Resident registration number', 'KR', '8#0#1#-1######', '주민등록번호 {} 확인했습니다.'],
  ['Hong Kong identity card', 'HK', 'A######(#)', 'HKID {} was copied at the desk.'],
  ['Emirates ID', 'AE', '784-198#-#######-#', 'Emirates ID {} expires in June.'],
  ['National ID or Iqama', 'SA', '2#########', 'Iqama number {} of the driver.'],
  ['Teudat Zehut', 'IL', '#########', 'Teudat Zehut {} on the form.'],
  ['T.C. Kimlik No', 'TR', '9##########', 'T.C. Kimlik No: {}'],
  ['South African identity number', 'ZA', '8#0#1# #### 08 #', 'My ID number is {}, from Durban.'],
  ['CURP', 'MX', 'GOMK84031#HDFRRN0#', 'Mi CURP es {}.'],
  ['RUT', 'CL', '1#.###.###-#', 'RUT {} del arrendatario.'],
  ['CPF', 'BR', '#########-##', 'O CPF do comprador é {}.'],
  ['Fødselsnummer', 'NO', '1#0#8# #####', 'Fødselsnummer {} mangler.'],
  ['CPR-nummer', 'DK', '1#0#8#-####', 'CPR-nummer {} på skemaet.'],
  ['Henkilötunnus', 'FI', '1#0#8#-###A', 'Henkilötunnus {} puuttuu.'],
  ['Kennitala', 'IS', '1#0#8#-###9', 'Kennitala {} vantar.'],
  ['Rodné číslo', 'CZ', '8#0#1#/####', 'Rodné číslo {} chybí.'],
  ['Cod numeric personal', 'RO', '18#0#1#######', 'CNP {} pe contract.'],
  ['EGN', 'BG', '8#0#1#####', 'ЕГН {} липсва.'],
  ['OIB', 'HR', '###########', 'OIB {} na računu.'],
  ['EMŠO or JMBG', 'SI', '1#0#98#######', 'EMŠO {} v pogodbi.'],
  ['Isikukood or asmens kodas', 'EE', '38#0#1#####', 'Isikukood {} on puudu.'],
  ['Taiwanese identity card', 'TW', 'A1########', '身分證 {} 已確認。'],
  ['SNILS', 'RU', '###-###-### ##', 'СНИЛС {} указан в заявлении.'],
  ['Medicare card', 'AU', '2### ##### #', 'Her Medicare card {} was scanned.'],
  ['Individual healthcare identifier', 'AU', '8003 60## #### ####', 'The healthcare identifier {} is on file.'],
  ['Health card', 'CA', '####-###-###-AA', 'Ontario health card {} at the desk.'],
  ['National health index', 'NZ', 'BBB####', 'NHI number {} of the patient.'],
  ['AMKA', 'GR', '1#0#8######', 'ΑΜΚΑ {} του ασθενούς.'],
  ['TAJ-szám', 'HU', '### ### ###', 'TAJ-szám: {}'],
  ['Passport', 'AU', 'PA#######', 'Passport {} was issued in Perth.'],
  ['Driving licence', 'AU', '### ### ###', 'Her driver licence {} is from Hobart.'],
  ['IMEI', '', '35-######-######-#', 'The IMEI of the stolen phone is {}.'],
  ['IMEISV or IMSI', '', '26201##########', 'IMSI {} of the card.'],
  ['ICCID', '', '8949 #### #### #### ###', 'Die SIM-Karte {} ist gesperrt.'],
  ['Advertising or device ID', '', '4#e#c1a#-7b#d-4f##-9a##-0#d#e#f#a#b#', 'Geräte-ID {} im Protokoll.'],
  ['Serial number', '', 'BBB#####B#', 'The serial number of the laptop is {}.'],
]

export interface NumberSample {
  country: string
  kind: ContentShape
  text: string
  value: string
}

export function numberSamples(m: Maker, each: number, forms: readonly Form[] = FORMS): NumberSample[] {
  return forms.flatMap(([name, country, form, sentence]) => {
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
