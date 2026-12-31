/**
 * Numbers of further countries (GRD-7), above all of those whose laws have a set of rules in Studio: Australia, Singapore, Malaysia, Thailand, Canada. A number that
 * its check digits or its form do not tell from others counts only beside a word. All of a kind share their words: the check digits say which country it is.
 * And the numbers of a device: of a phone, of a SIM card, of whatever has a serial number.
 */
import {
  argentineTaxNumberValid, australianBusinessNumberValid, australianHealthIdentifierValid, australianMedicareValid, australianTaxFileNumberValid, balkanNumberValid, balticNumberValid,
  bulgarianNumberValid, canadianInsuranceNumberValid, chileanRutValid, croatianNumberValid, czechBirthNumberValid, danishNumberValid, emiratesIdValid, finnishNumberValid,
  greekInsuranceNumberValid, greekTaxNumberValid, hongKongIdValid, hungarianInsuranceNumberValid, hungarianTaxNumberValid, icelandicNumberValid, imeiValid, indonesianIdValid, israeliIdValid,
  japaneseMyNumberValid, koreanIdValid, malaysianIdValid, mexicanCurpValid, newZealandTaxNumberValid, norwegianNumberValid, ontarioHealthCardValid, portugueseTaxNumberValid,
  romanianNumberValid, russianInsuranceNumberValid, saudiIdValid, simCardValid, singaporeIdValid, southAfricanIdValid, taiwaneseIdValid, thaiIdValid, turkishIdValid, ukrainianTaxNumberValid,
} from './check-digits-more.ts'
import { brazilianCpfValid } from './check-digits.ts'
import { DRIVING, HEALTH, IDENTITY, type NumberShape, PASSPORT, says, shape, TAX } from './number-shape.ts'

const ID = says(
  String.raw`${IDENTITY}|id\s(?:card|number|no)|nric|fin(?=[ :]{1,2}[FGM]\d)|fin\s?(?:no|number)|mykad|my\s?kad|ic\s?(?:no|number)|kad\s?pengenalan|nik|ktp|kartu\s?tanda\s?penduduk|my\s?number|rrn|resident\s?(?:registration|identity|id)\s?(?:no|number|card)|hkid|kimlik\w*|tckn|t\.?c\.?\s?no|teudat\s?zehut|iqama|curp|rut|run|cpf|cuil|sin(?:\s?(?:no|number|card))?|social\s?insurance(?:\s?(?:no|number))?|n\.?a\.?s\.?|num[ée]ro\s?d['’]assurance\s?sociale|f[øo]dselsnummer|personnummer|cpr(?:-?(?:nr|nummer))?|henkil[öo]tunnus|hetu|kennitala|rodn[ée]\s?[čc][íi]slo|rodn[ée]ho\s?[čc][íi]sla|r\.?\s?[čc]\.?|cnp|cod\s?numeric\s?personal|egn|oib|em[šs]o|jmbg|isikukood|asmens\s?kodas|id\s?(?:nummer|numarasi)|citizen\s?id|personal\s?(?:id|identification)\s?(?:no|number|code)|south\s?african\s?id|sa\s?id|snils`,
)
/** The same in languages that write no spaces around such a word, or other letters. */
const ID_ABROAD = /マイナンバー|個人番号|주민등록번호|身份證|身分證|統一編號|เลขประจำตัวประชาชน|บัตรประชาชน|תעודת זהות|ת\.ז|الهوية|الإقامة|ЕГН|ЕМБГ|ЈМБГ|СНИЛС|снилс/gu
const TAXES = says(String.raw`${TAX}|tfn|tax\s?file(?:\s?(?:no|number))?|abn|ird(?:\s?(?:no|number))?|nif|n[úu]mero\s?de\s?contribuinte|contribuinte|afm|ad[óo]azonos[íi]t[óo]\w*|cuit|cuil|rfc|rnokpp|ipn`)
const TAX_ABROAD = /ΑΦΜ|А\.?Ф\.?М|РНОКПП|ІПН|ИНН/gu
const HEALTHS = says(String.raw`${HEALTH}|medicare(?:\s?(?:card|no|number))?|ohip|health\s?card|carte\s?sant[ée]|ramq|nhi(?:\s?(?:no|number))?|amka|ΑΜΚΑ|taj(?:[- ]?sz[áa]m)?`)

const country = (code: string, kind: NumberShape['kind'], name: string, body: string, valid: NumberShape['valid'], words = ID, isWeak = true): NumberShape => ({ kind, country: code, name, pattern: shape(body), ...(valid && { valid }), ...(isWeak && { weak: true as const }), words })
/** Its form and its check digits say enough. */
const sure = (code: string, kind: NumberShape['kind'], name: string, body: string, valid: NumberShape['valid'], words = ID): NumberShape => country(code, kind, name, body, valid, words, false)

const DEVICE = says(String.raw`imei(?:sv)?(?:\s?(?:no|number|nummer|nr|[12]))?|meid|iccid|sim(?:[- ]?(?:card|karte|karten?-?(?:nr|nummer)))?|imsi|udid|idfa|idfv|gaid|aaid|android\s?id|(?:advertising|werbe)-?\s?id|(?:device|ger[äa]te|handset|machine|hardware)-?\s?(?:id|identifier|number|no|nummer|nr|kennung|uuid)|serial(?:\s?(?:no|number|nr))?|serien-?(?:nummer|nr)|s/n|num[ée]ro\s?de\s?s[ée]rie|n[úu]mero\s?de\s?serie`)

export const MORE_NUMBER_SHAPES: readonly NumberShape[] = [
  // ── tax ──
  country('AU', 'tax_id', 'Tax file number', String.raw`\d{3}[ -]?\d{3}[ -]?\d{2,3}`, australianTaxFileNumberValid, TAXES),
  country('AU', 'tax_id', 'Australian business number', String.raw`\d{2} ?\d{3} ?\d{3} ?\d{3}`, australianBusinessNumberValid, TAXES),
  country('NZ', 'tax_id', 'IRD number', String.raw`\d{2,3}[- ]?\d{3}[- ]?\d{3}`, newZealandTaxNumberValid, TAXES),
  country('PT', 'tax_id', 'NIF', String.raw`\d{3} ?\d{3} ?\d{3}`, portugueseTaxNumberValid, TAXES),
  country('GR', 'tax_id', 'AFM', String.raw`\d{9}`, greekTaxNumberValid, TAXES),
  country('GR', 'tax_id', 'AFM', String.raw`\d{9}`, greekTaxNumberValid, TAX_ABROAD),
  country('HU', 'tax_id', 'Adóazonosító jel', String.raw`8\d{9}`, hungarianTaxNumberValid, TAXES),
  country('UA', 'tax_id', 'RNOKPP', String.raw`\d{10}`, ukrainianTaxNumberValid, TAX_ABROAD),
  country('MX', 'tax_id', 'RFC', String.raw`[A-Z&Ñ]{4} ?\d{6} ?[A-Z0-9]{3}`, undefined, TAXES),
  sure('AR', 'tax_id', 'CUIT', String.raw`\d{2}-\d{8}-\d`, argentineTaxNumberValid, TAXES),
  country('AR', 'tax_id', 'CUIT', String.raw`\d{11}`, argentineTaxNumberValid, TAXES),

  // ── identity cards and social insurance ──
  sure('SG', 'national_id', 'NRIC or FIN', String.raw`[STFGM]\d{7}[A-Z]`, singaporeIdValid),
  sure('MY', 'national_id', 'MyKad', String.raw`\d{6}-\d{2}-\d{4}`, malaysianIdValid),
  country('MY', 'national_id', 'MyKad', String.raw`\d{6} ?\d{2} ?\d{4}`, malaysianIdValid),
  sure('TH', 'national_id', 'Thai identity card', String.raw`\d-\d{4}-\d{5}-\d{2}-\d`, thaiIdValid),
  country('TH', 'national_id', 'Thai identity card', String.raw`\d ?\d{4} ?\d{5} ?\d{2} ?\d`, thaiIdValid),
  country('ID', 'national_id', 'NIK', String.raw`\d{16}`, indonesianIdValid),
  country('CA', 'national_id', 'Social insurance number', String.raw`\d{3}[ -]?\d{3}[ -]?\d{3}`, canadianInsuranceNumberValid),
  country('JP', 'national_id', 'My Number', String.raw`\d{4}[ -]?\d{4}[ -]?\d{4}`, japaneseMyNumberValid),
  country('JP', 'national_id', 'My Number', String.raw`\d{4}[ -]?\d{4}[ -]?\d{4}`, japaneseMyNumberValid, ID_ABROAD),
  sure('KR', 'national_id', 'Resident registration number', String.raw`\d{6}-[1-8]\d{6}`, koreanIdValid),
  sure('HK', 'national_id', 'Hong Kong identity card', String.raw`[A-Z]{1,2}\d{6}\([\dA]\)`, (id) => hongKongIdValid(id.replace(/[()]/g, ''))),
  country('HK', 'national_id', 'Hong Kong identity card', String.raw`[A-Z]{1,2}\d{6}[\dA]`, hongKongIdValid),
  sure('AE', 'national_id', 'Emirates ID', String.raw`784-?\d{4}-?\d{7}-?\d`, emiratesIdValid),
  country('SA', 'national_id', 'National ID or Iqama', String.raw`[12]\d{9}`, saudiIdValid),
  country('IL', 'national_id', 'Teudat Zehut', String.raw`\d{8}-?\d`, israeliIdValid),
  country('TR', 'national_id', 'T.C. Kimlik No', String.raw`\d{11}`, turkishIdValid),
  country('ZA', 'national_id', 'South African identity number', String.raw`\d{6} ?\d{4} ?\d{2} ?\d`, southAfricanIdValid),
  sure('MX', 'national_id', 'CURP', String.raw`[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z\d]\d`, mexicanCurpValid),
  sure('CL', 'national_id', 'RUT', String.raw`\d{1,2}\.\d{3}\.\d{3}-[\dK]`, chileanRutValid),
  country('CL', 'national_id', 'RUT', String.raw`\d{7,8}-?[\dK]`, chileanRutValid),
  country('BR', 'national_id', 'CPF', String.raw`\d{11}|\d{9}-\d{2}`, brazilianCpfValid),
  country('NO', 'national_id', 'Fødselsnummer', String.raw`\d{6} ?\d{5}`, norwegianNumberValid),
  country('DK', 'national_id', 'CPR-nummer', String.raw`\d{6}[- ]?\d{4}`, danishNumberValid),
  sure('FI', 'national_id', 'Henkilötunnus', String.raw`\d{6}[-+A-FU-Y]\d{3}[0-9A-FHJ-NPR-Y]`, finnishNumberValid),
  country('IS', 'national_id', 'Kennitala', String.raw`\d{6}[- ]?\d{4}`, icelandicNumberValid),
  country('CZ', 'national_id', 'Rodné číslo', String.raw`\d{6}/?\d{3,4}`, czechBirthNumberValid),
  country('RO', 'national_id', 'Cod numeric personal', String.raw`\d{13}`, romanianNumberValid),
  country('BG', 'national_id', 'EGN', String.raw`\d{10}`, bulgarianNumberValid),
  country('HR', 'national_id', 'OIB', String.raw`\d{11}`, croatianNumberValid),
  country('SI', 'national_id', 'EMŠO or JMBG', String.raw`\d{13}`, balkanNumberValid),
  country('EE', 'national_id', 'Isikukood or asmens kodas', String.raw`\d{11}`, balticNumberValid),
  country('TW', 'national_id', 'Taiwanese identity card', String.raw`[A-Z][1289]\d{8}`, taiwaneseIdValid),
  country('TW', 'national_id', 'Taiwanese identity card', String.raw`[A-Z][1289]\d{8}`, taiwaneseIdValid, ID_ABROAD),
  sure('RU', 'national_id', 'SNILS', String.raw`\d{3}-\d{3}-\d{3} \d{2}`, russianInsuranceNumberValid),
  country('', 'national_id', 'Identity number', String.raw`\d{6,8}[- ]?\d{2,8}`, (id) => /^\d{10,16}$/.test(id) && !/^(\d)\1+$/.test(id), ID_ABROAD),

  // ── health ──
  country('AU', 'health_id', 'Medicare card', String.raw`\d{4} ?\d{5} ?\d(?:[ /-]?\d)?`, australianMedicareValid, HEALTHS),
  sure('AU', 'health_id', 'Individual healthcare identifier', String.raw`8003 ?60\d{2} ?\d{4} ?\d{4}`, australianHealthIdentifierValid, HEALTHS),
  country('CA', 'health_id', 'Health card', String.raw`\d{4}[ -]?\d{3}[ -]?\d{3}(?:[ -]?[A-Z]{1,2})?`, ontarioHealthCardValid, HEALTHS),
  country('NZ', 'health_id', 'National health index', String.raw`[A-HJ-NP-Z]{3} ?\d{4}|[A-HJ-NP-Z]{3} ?\d{2}[A-HJ-NP-Z]{2}`, undefined, HEALTHS),
  country('GR', 'health_id', 'AMKA', String.raw`\d{11}`, greekInsuranceNumberValid, HEALTHS),
  country('HU', 'health_id', 'TAJ-szám', String.raw`\d{3}[ -]?\d{3}[ -]?\d{3}`, hungarianInsuranceNumberValid, HEALTHS),

  // ── passports and driving licences ──
  country('AU', 'passport', 'Passport', String.raw`(?:P[A-FUWXZ]|[A-Z]) ?\d{7}`, undefined, says(PASSPORT)),
  country('AU', 'driving_licence', 'Driving licence', String.raw`\d{6,10}|\d{3} ?\d{3} ?\d{3}|[A-Z]\d{5}|[A-Z0-9]{2}\d{2}[A-Z0-9]{2}`, undefined, says(DRIVING)),

  // ── devices ──
  country('', 'device_number', 'IMEI', String.raw`\d{2}[- ]?\d{6}[- ]?\d{6}[- ]?\d`, imeiValid, DEVICE),
  country('', 'device_number', 'IMEISV or IMSI', String.raw`\d{14,16}`, (id) => !/^(\d)\1+$/.test(id), DEVICE),
  sure('', 'device_number', 'ICCID', String.raw`89\d{2} ?\d{4} ?\d{4} ?\d{4} ?\d{2,4}F?`, simCardValid, DEVICE),
  country('', 'device_number', 'Advertising or device ID', String.raw`[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}|[0-9a-f]{16}|[0-9a-f]{40}|[0-9A-F]{8}-[0-9A-F]{16}`, undefined, DEVICE),
  country('', 'device_number', 'Serial number', String.raw`[A-Z0-9]{2,20}(?:[-/][A-Z0-9]{2,20}){0,5}`, (id) => id.length >= 6 && id.length <= 40 && /\d{2}/.test(id), DEVICE),
]
