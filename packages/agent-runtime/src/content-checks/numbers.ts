/**
 * The numbers that countries, authorities and insurers give to a person, and other data with a form: the shape of each, its check digits,
 * and the words that say what it is. A shape that many other numbers have (`weak`) counts only beside one of its words. The guide lists
 * them (docs/agents/content-checks.md).
 */

import type { ContentShape } from '../contracts/index.ts'
import {
  austrianInsuranceNumberValid,
  belgianRegisterNumberValid,
  brazilianCpfValid,
  britishTaxReferenceValid,
  chineseIdValid,
  dutchBsnValid,
  frenchSocialSecurityValid,
  frenchTaxNumberValid,
  germanHealthNumberValid,
  germanPensionNumberValid,
  germanTaxIdValid,
  healthCardValid,
  indianAadhaarValid,
  irishPpsNumberValid,
  italianTaxCodeValid,
  luhnValid,
  nationalInsuranceNumberValid,
  nhsNumberValid,
  polishIdentityCardValid,
  polishNipValid,
  polishPeselValid,
  routingNumberValid,
  spanishIdValid,
  spanishSocialSecurityValid,
  swedishPersonalNumberValid,
  swissAhvNumberValid,
  taxpayerNumberValid,
} from './check-digits.ts'

export interface NumberShape {
  kind: ContentShape
  /** ISO 3166-1 alpha-2; `''` for all countries. */
  country: string
  name: string
  pattern: RegExp
  /** Of the value in capitals, without spaces, dots, dashes and slashes. */
  valid?(compact: string): boolean
  /** It counts only beside one of `words`. */
  weak?: true
  words: RegExp
}

const START = String.raw`(?<![\p{LC}\p{N}_.+/-])`
const END = String.raw`(?![\p{LC}\p{N}_]|[./-]\p{N})`
const shape = (body: string) => new RegExp(`${START}(?:${body})${END}`, 'gu')
/** Words that stand alone: `BIC`, not the middle of `Arabica`. */
const says = (body: string) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${body})(?![\p{Ll}])`, 'giu')

const TAX = String.raw`steuer-?\s?(?:id|identifikation\w*|nummer|nr)|steueridentifikationsnummer|identifikationsnummer|idnr|id-nr|tax\s?(?:id|payer|number|no|reference)\w*|taxpayer\s?(?:id|number)|tin|utr|unique\s?taxpayer|num[ée]ro\s?fiscal|r[ée]f[ée]rence\s?fiscale|identifiant\s?fiscal|spi|codice\s?fiscale|partita\s?iva|n[úu]mero\s?(?:de\s?identificaci[óo]n\s?)?fiscal|nip|pan(?:\s?card)?|itin|fiscal\s?(?:code|number)|belasting\w*|numer\s?identyfikacji\s?podatkowej`
const INSURANCE = String.raw`(?:sozial|renten|kranken|sv-?|pensions)?-?versicherungs?(?:-?(?:nummer|nr|nummern))|sv-?(?:nummer|nr)|svnr|vsnr|krankenversicherten-?(?:nummer|nr)|kvnr|versichertennummer|versicherten-?nr|e-?card`
const HEALTH = String.raw`${INSURANCE}|kvid(?:-?10)?|nhs(?:\s?(?:no|number|nr))?|health\s?(?:insurance|card|id|identifier|number)\w*|medicare|mbi|ihi|abha|tarjeta\s?sanitaria|cip|sip|n[úu]mero\s?de\s?(?:la\s?)?(?:seguridad\s?social|afiliaci[óo]n)|seguridad\s?social|nuss|tessera\s?sanitaria|carte\s?vitale|zorgverzekering\w*|versichertenkarte|gesundheitskarte|krankenkasse\w*|ehic`
const IDENTITY = String.raw`personalausweis\w*|ausweis-?(?:nummer|nr)?|id-?(?:karte|card|number|no|nr)|identity\s?(?:card|number|no)|national\s?id|carte\s?(?:nationale\s?)?d['’]identit[ée]|cni|carta\s?d['’]identit[àa]|cie|identiteitskaart|identit[äa]tskarte|dow[óo]d\w*(?:\s?osobist\w*)?|documento\s?(?:nacional\s?)?de\s?identidad|dni|nie|nif`
const PASSPORT = String.raw`(?:reise)?pass-?(?:nummer|nr)|reisepass\w*|passport\w*|passeport\w*|pasaporte\w*|passaporto|paspoort\w*|paszport\w*|travel\s?document|pass`
const DRIVING = String.raw`f[üu]hrerschein\w*|fahrerlaubnis\w*|f[üu]hrerausweis\w*|driv(?:ing|er['’]?s?)\s?licen[cs]e\w*|dl\s?(?:no|number)|permis(?:\s?de\s?conduire)?|patente(?:\s?di\s?guida)?|carn[ée]t?\s?de\s?conducir|permiso\s?de\s?conducir|rijbewijs\w*|prawo\s?jazdy|prawa\s?jazdy`
const PLATE = String.raw`kennzeichen|kfz\S*|nummernschild|autonummer|kontrollschild|fahrzeug|auto|pkw|lkw|wagen|(?:licen[cs]e|number|registration)\s?plate|plate|registration|reg\.?\s?(?:no|number)|vehicle|car|van|truck|(?:plaque|num[ée]ro)\s?d['’]immatriculation|immatricul\w*|plaque|voiture|v[ée]hicule|matr[íi]cula|coche|veh[íi]culo|targa|targata|veicolo|kenteken\w*|numer\s?rejestracyjny|rejestracj\w*`

export const NUMBER_SHAPES: readonly NumberShape[] = [
  // ── tax ──
  { kind: 'tax_id', country: 'DE', name: 'Steuer-ID', pattern: shape(String.raw`[1-9]\d(?: ?\d{3}){3}`), valid: germanTaxIdValid, weak: true, words: says(TAX) },
  { kind: 'tax_id', country: 'DE', name: 'Steuernummer', pattern: shape(String.raw`\d{2,3}[/ ]\d{3,4}[/ ]\d{4,5}|\d{13}`), weak: true, words: says(TAX) },
  { kind: 'tax_id', country: 'AT', name: 'Steuernummer', pattern: shape(String.raw`\d{2}[- ]?\d{3}/?\d{4}`), valid: (id) => id.length === 9 && luhnValid(id), weak: true, words: says(TAX) },
  { kind: 'tax_id', country: 'FR', name: 'Numéro fiscal', pattern: shape(String.raw`[0-3]\d ?\d{2} ?\d{3} ?\d{3} ?\d{3}`), valid: frenchTaxNumberValid, weak: true, words: says(TAX) },
  { kind: 'tax_id', country: 'IT', name: 'Codice fiscale', pattern: shape(String.raw`[A-Z]{3} ?[A-Z]{3} ?[0-9LMNP-V]{2}[ABCDEHLMPRST][0-9LMNP-V]{2} ?[A-Z][0-9LMNP-V]{3}[A-Z]`), valid: italianTaxCodeValid, words: says(TAX) },
  { kind: 'tax_id', country: 'PL', name: 'NIP', pattern: shape(String.raw`\d{3}-?\d{3}-?\d{2}-?\d{2}|\d{3}-\d{2}-\d{2}-\d{3}`), valid: polishNipValid, weak: true, words: says(TAX) },
  { kind: 'tax_id', country: 'GB', name: 'Unique taxpayer reference', pattern: shape(String.raw`\d{5} ?\d{5}K?`), valid: (id) => britishTaxReferenceValid(id.replace('K', '')), weak: true, words: says(TAX) },
  { kind: 'tax_id', country: 'IN', name: 'PAN', pattern: shape(String.raw`[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]`), words: says(TAX) },
  { kind: 'tax_id', country: 'US', name: 'Individual taxpayer number', pattern: shape(String.raw`9\d{2}-\d{2}-\d{4}`), valid: taxpayerNumberValid, words: says(TAX) },
  { kind: 'tax_id', country: 'US', name: 'Individual taxpayer number', pattern: shape(String.raw`9\d{2} ?\d{2} ?\d{4}`), valid: taxpayerNumberValid, weak: true, words: says(TAX) },
  { kind: 'tax_id', country: 'US', name: 'Employer identification number', pattern: shape(String.raw`\d{2}-\d{7}`), weak: true, words: says(String.raw`ein|employer\s?identification\w*|${TAX}`) },

  // ── identity cards and social insurance ──
  { kind: 'national_id', country: 'DE', name: 'Rentenversicherungsnummer', pattern: shape(String.raw`\d{2} ?\d{6} ?[A-Z] ?\d{3}`), valid: germanPensionNumberValid, words: says(INSURANCE) },
  { kind: 'national_id', country: 'DE', name: 'Personalausweis', pattern: shape(String.raw`[CFGHJKLMNPRTVWXYZ][CFGHJKLMNPRTVWXYZ0-9]{8}(?:\d(?:D)?)?`), valid: (id) => /\d{2}/.test(id), weak: true, words: says(IDENTITY) },
  { kind: 'national_id', country: 'CH', name: 'AHV-Nummer', pattern: shape(String.raw`756[. ]?\d{4}[. ]?\d{4}[. ]?\d{2}`), valid: swissAhvNumberValid, words: says(String.raw`ahv\S*|avs|oasi`) },
  { kind: 'national_id', country: 'FR', name: 'Numéro de sécurité sociale', pattern: shape(String.raw`[1-478] ?\d{2} ?\d{2} ?(?:\d{2}|2[AB]) ?\d{3} ?\d{3} ?\d{2}`), valid: frenchSocialSecurityValid, words: says(String.raw`nir|s[ée]curit[ée]\s?sociale|insee`) },
  { kind: 'national_id', country: '', name: 'Identity card', pattern: shape(String.raw`[A-Z]{1,3} ?\d{5,8}[A-Z]{0,2}|\d{9,12}|\d{2}[A-Z]{2}\d{5}`), weak: true, words: says(IDENTITY) },
  { kind: 'national_id', country: 'ES', name: 'DNI or NIE', pattern: shape(String.raw`(?:\d{8}|\d{2}\.\d{3}\.\d{3}|[XYZ]-?\d{7})[- ]?[A-Z]`), valid: spanishIdValid, words: says(IDENTITY) },
  { kind: 'national_id', country: 'NL', name: 'BSN', pattern: shape(String.raw`\d{9}|\d{4}[. ]\d{2}[. ]\d{3}`), valid: dutchBsnValid, weak: true, words: says(String.raw`bsn|burgerservice\w*|sofi-?nummer`) },
  { kind: 'national_id', country: 'PL', name: 'PESEL', pattern: shape(String.raw`\d{11}`), valid: polishPeselValid, weak: true, words: says(String.raw`(?:nr\s?)?pesel`) },
  { kind: 'national_id', country: 'PL', name: 'Dowód osobisty', pattern: shape(String.raw`[A-Z]{3} ?\d{6}`), valid: polishIdentityCardValid, weak: true, words: says(IDENTITY) },
  { kind: 'national_id', country: 'GB', name: 'National insurance number', pattern: shape(String.raw`[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]`), valid: nationalInsuranceNumberValid, words: says(String.raw`nino?|ni\s?(?:no|number)|national\s?insurance\w*`) },
  { kind: 'national_id', country: 'IE', name: 'PPS number', pattern: shape(String.raw`\d{7} ?[A-W][A-IW]?`), valid: irishPpsNumberValid, weak: true, words: says(String.raw`ppsn?(?:\s?(?:no|number))?|personal\s?public\s?service\w*`) },
  { kind: 'national_id', country: 'IN', name: 'Aadhaar', pattern: shape(String.raw`[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}`), valid: indianAadhaarValid, weak: true, words: says(String.raw`aa?dhaa?r|uidai|uid`) },
  { kind: 'national_id', country: 'BE', name: 'Rijksregisternummer', pattern: shape(String.raw`\d{2}\.\d{2}\.\d{2}-\d{3}\.\d{2}`), valid: belgianRegisterNumberValid, words: says(String.raw`rijksregister\w*|registre\s?national|insz|niss`) },
  { kind: 'national_id', country: 'SE', name: 'Personnummer', pattern: shape(String.raw`(?:19|20)?\d{6}[-+]?\d{4}`), valid: swedishPersonalNumberValid, weak: true, words: says(String.raw`personnummer|personal\s?(?:identity\s?)?number`) },
  { kind: 'national_id', country: 'CN', name: 'Resident identity number', pattern: shape(String.raw`[1-8]\d{5}(?:19|20)\d{9}[\dXx]`), valid: chineseIdValid, words: /身份/giu },
  { kind: 'national_id', country: 'BR', name: 'CPF', pattern: shape(String.raw`\d{3}\.\d{3}\.\d{3}-\d{2}`), valid: brazilianCpfValid, words: says('cpf') },

  // ── health ──
  { kind: 'health_id', country: 'DE', name: 'Krankenversichertennummer', pattern: shape(String.raw`[A-Z] ?\d{3} ?\d{3} ?\d{3}`), valid: germanHealthNumberValid, weak: true, words: says(HEALTH) },
  { kind: 'health_id', country: 'AT', name: 'Sozialversicherungsnummer', pattern: shape(String.raw`[1-9]\d{3}[ /-]?\d{6}`), valid: austrianInsuranceNumberValid, weak: true, words: says(HEALTH) },
  { kind: 'health_id', country: '', name: 'European health insurance card', pattern: shape(String.raw`80\d{3} ?\d{5} ?\d{5} ?\d{5}|80\d{2} ?\d{4} ?\d{4} ?\d{4} ?\d{4}`), valid: healthCardValid, words: says(HEALTH) },
  { kind: 'health_id', country: 'ES', name: 'Número de la Seguridad Social', pattern: shape(String.raw`\d{2}[ /-]?\d{8}[ /-]?\d{2}`), valid: spanishSocialSecurityValid, weak: true, words: says(HEALTH) },
  { kind: 'health_id', country: 'ES', name: 'Tarjeta sanitaria', pattern: shape(String.raw`[A-Z]{4} ?\d{10,12}`), words: says(HEALTH) },
  { kind: 'health_id', country: 'GB', name: 'NHS number', pattern: shape(String.raw`\d{3}[ -]?\d{3}[ -]?\d{4}`), valid: nhsNumberValid, weak: true, words: says(HEALTH) },
  { kind: 'health_id', country: 'IE', name: 'Individual health identifier', pattern: shape(String.raw`\d{10} ?\d{7} ?\d`), weak: true, words: says(HEALTH) },
  { kind: 'health_id', country: 'IN', name: 'ABHA number', pattern: shape(String.raw`\d{2}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}`), weak: true, words: says(HEALTH) },
  { kind: 'health_id', country: 'US', name: 'Medicare number', pattern: shape(String.raw`[1-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d-?[AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d-?[AC-HJKMNP-RT-Y]{2}\d{2}`), words: says(HEALTH) },

  // ── passports, driving licences, plates ──
  { kind: 'passport', country: '', name: 'Passport', pattern: shape(String.raw`[A-Z]{1,3} ?\d{5,8}[A-Z]{0,2}|\d{2}[A-Z]{2}\d{5}|[CFGHJKLMNPRTVWXYZ][CFGHJKLMNPRTVWXYZ0-9]{8}\d?|\d{8,9}|[A-Z]{2}[A-Z0-9]{6}\d`), valid: (id) => /\d{2}/.test(id), weak: true, words: says(PASSPORT) },
  { kind: 'driving_licence', country: 'GB', name: 'Driving licence', pattern: shape(String.raw`[A-Z9]{5} ?\d[0156]\d(?:[0-2]\d|3[01])\d ?[A-Z9]{2}[A-Z0-9] ?[A-Z]{2}(?: ?\d{2})?`), valid: (id) => /^[A-Z]{1,5}9{0,4}\d/.test(id), words: says(DRIVING) },
  { kind: 'driving_licence', country: 'IN', name: 'Driving licence', pattern: shape(String.raw`[A-Z]{2}[- ]?\d{2}[ -]?(?:19|20)\d{2}[ -]?\d{7}`), words: says(DRIVING) },
  { kind: 'driving_licence', country: '', name: 'Driving licence', pattern: shape(String.raw`[A-Z0-9]{4}[A-Z0-9]{5}[\dX][A-Z0-9]|[A-Z]{1,2}\d{6,8}[A-Z]?|[A-Z]\d{7,14}|\d{8,12}|\d{3} \d{3} \d{3}|\d{5}/\d{2}/\d{4}|\d{8}[A-Z]`), valid: (id) => /\d{2}/.test(id), weak: true, words: says(DRIVING) },
  { kind: 'number_plate', country: 'DE', name: 'Kennzeichen', pattern: shape(String.raw`[A-ZÄÖÜ]{1,3}[- ][A-Z]{1,2}[- ]?\d{1,4}[EH]?`), weak: true, words: says(PLATE) },
  { kind: 'number_plate', country: '', name: 'Number plate', pattern: shape(String.raw`[A-Z]{1,3}[- ]?\d{1,6}[- ]?[A-Z]{0,3}|\d{4}[- ]?[BCDFGHJKLMNPRSTVWXYZ]{3}|\d{1,3}[- ]?[A-Z]{1,3}[- ]?\d{1,4}|[A-Z]{2}[- ]?\d{2}[- ]?[A-Z]{1,2}[- ]?\d{4}|[A-Z]{2} ?[A-Z0-9]{4,5}`), valid: (id) => /\d/.test(id) && /[A-Z]/.test(id) && id.length >= 5, weak: true, words: says(PLATE) },
  { kind: 'number_plate', country: 'FR', name: 'Plaque d’immatriculation', pattern: shape(String.raw`(?!SS|WW)[A-HJ-NP-TV-Z]{2}-\d{3}-[A-HJ-NP-TV-Z]{2}`), words: says(PLATE) },
  { kind: 'number_plate', country: 'GB', name: 'Number plate', pattern: shape(String.raw`[A-HJ-PR-Y][A-HJ-PR-Y](?:0[1-9]|[1-9]\d) [A-HJ-PR-Z]{3}`), words: says(PLATE) },
  { kind: 'number_plate', country: 'IE', name: 'Number plate', pattern: shape(String.raw`(?:\d{2}|1[3-9][12]|2\d[12])-(?:C|CE|CN|CW|D|DL|G|KE|KK|KY|L|LD|LH|LK|LM|LS|MH|MN|MO|OY|RN|SO|T|TN|TS|W|WD|WH|WX|WW)-\d{1,6}`), words: says(PLATE) },
  { kind: 'number_plate', country: 'IN', name: 'Number plate', pattern: shape(String.raw`(?:AN|AP|AR|AS|BR|CG|CH|DD|DL|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|PB|PY|RJ|SK|TN|TR|TS|UK|UP|WB)[- ]\d{1,2}[- ][A-Z]{1,3}[- ]\d{4}`), words: says(PLATE) },

  // ── banks ──
  { kind: 'bank_code', country: '', name: 'BIC', pattern: shape(String.raw`[A-Z]{4} ?[A-Z]{2} ?[A-Z0-9]{2}(?: ?[A-Z0-9]{3})?`), weak: true, words: says(String.raw`bic|swift(?:[- /]?(?:code|bic))?|bic[/-]swift`) },
  { kind: 'bank_code', country: 'DE', name: 'Bankleitzahl', pattern: shape(String.raw`[1-8]\d{2} ?\d{3} ?\d{2}|\d{5}`), weak: true, words: says(String.raw`blz|bankleitzahl`) },
  { kind: 'bank_code', country: 'GB', name: 'Sort code', pattern: shape(String.raw`\d{2}-\d{2}-\d{2}|\d{2} \d{2} \d{2}|\d{6}`), weak: true, words: says(String.raw`sort\s?code|sort-code`) },
  { kind: 'bank_code', country: 'US', name: 'Routing number', pattern: shape(String.raw`\d{9}`), valid: routingNumberValid, weak: true, words: says(String.raw`(?:aba|routing|rtn)(?:\s?(?:no|number|transit))*`) },
  { kind: 'bank_code', country: 'IN', name: 'IFSC', pattern: shape(String.raw`[A-Z]{4}0[A-Z0-9]{6}`), valid: (id) => /\d{4}/.test(id), words: says('ifsc') },
  { kind: 'bank_code', country: 'CH', name: 'Clearing', pattern: shape(String.raw`\d{3,5}`), weak: true, words: says(String.raw`bc-?(?:nummer|nr)|clearing-?(?:nummer|nr)|iid`) },
  { kind: 'bank_code', country: 'FR', name: 'Code banque', pattern: shape(String.raw`\d{5}`), weak: true, words: says(String.raw`code\s?(?:banque|guichet)`) },
  { kind: 'bank_code', country: 'IT', name: 'ABI and CAB', pattern: shape(String.raw`\d{5}`), weak: true, words: says('abi|cab') },
  { kind: 'bank_code', country: '', name: 'Account number', pattern: shape(String.raw`\d{6,18}|\d{2,8}(?:[ -]\d{1,8}){1,5}`), valid: (id) => /^\d{6,18}$/.test(id), weak: true, words: says(String.raw`(?:bank|giro|spar|gehalts)konto(?:[- ]?(?:nummer|nr))?|kontonummern?|konto-?nr|kto\.?(?:[- ]?nr)?|bank[ _-]?(?:account|acct)(?:[ _]?(?:no|number|nr))?|(?:num[ée]ro|n°) de compte|compte bancaire|n[úu]mero de cuenta|cuenta bancaria|numero di conto|conto corrente|rekeningnummer|numer konta`) },
]
