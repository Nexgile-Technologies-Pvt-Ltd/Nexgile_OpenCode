/** How a number of `numbers.ts` and `numbers-more.ts` is told: its shape, its check digits, and the words that say what it is. */
import type { ContentShape } from '../contracts/index.ts'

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
export const shape = (body: string) => new RegExp(`${START}(?:${body})${END}`, 'gu')
/** Words that stand alone: `BIC`, not the middle of `Arabica`. */
export const says = (body: string) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${body})(?![\p{Ll}])`, 'giu')

export const TAX = String.raw`steuer-?\s?(?:id|identifikation\w*|nummer|nr)|steueridentifikationsnummer|identifikationsnummer|idnr|id-nr|tax\s?(?:id|payer|number|no|reference)\w*|taxpayer\s?(?:id|number)|tin|utr|unique\s?taxpayer|num[ée]ro\s?fiscal|r[ée]f[ée]rence\s?fiscale|identifiant\s?fiscal|spi|codice\s?fiscale|partita\s?iva|n[úu]mero\s?(?:de\s?identificaci[óo]n\s?)?fiscal|nip|pan(?:\s?card)?|itin|fiscal\s?(?:code|number)|belasting\w*|numer\s?identyfikacji\s?podatkowej`
export const INSURANCE = String.raw`(?:sozial|renten|kranken|sv-?|pensions)?-?versicherungs?(?:-?(?:nummer|nr|nummern))|sv-?(?:nummer|nr)|svnr|vsnr|krankenversicherten-?(?:nummer|nr)|kvnr|versichertennummer|versicherten-?nr|e-?card|(?<!(?:social|national)[\s_-]?)insurance\s?(?:no|number|nr|id)`
export const HEALTH = String.raw`${INSURANCE}|kvid(?:-?10)?|nhs(?:\s?(?:no|number|nr))?|health\s?(?:insurance|card|id|identifier|number)\w*|medicare|mbi|ihi|abha|tarjeta\s?sanitaria|cip|sip|n[úu]mero\s?de\s?(?:la\s?)?(?:seguridad\s?social|afiliaci[óo]n)|seguridad\s?social|nuss|tessera\s?sanitaria|carte\s?vitale|zorgverzekering\w*|versichertenkarte|gesundheitskarte|krankenkasse\w*|ehic`
export const IDENTITY = String.raw`personalausweis\w*|ausweis-?(?:nummer|nr)?|id-?(?:karte|card|number|no|nr)|identity\s?(?:card|number|no)|national\s?id|carte\s?(?:nationale\s?)?d['’]identit[ée]|cni|carta\s?d['’]identit[àa]|cie|identiteitskaart|identit[äa]tskarte|dow[óo]d\w*(?:\s?osobist\w*)?|documento\s?(?:nacional\s?)?de\s?identidad|dni|nie|nif`
export const PASSPORT = String.raw`(?:reise)?pass-?(?:nummer|nr)|reisepass\w*|passport\w*|passeport\w*|pasaporte\w*|passaporto|paspoort\w*|paszport\w*|travel\s?document|pass`
export const DRIVING = String.raw`f[üu]hrerschein\w*|fahrerlaubnis\w*|f[üu]hrerausweis\w*|driv(?:ing|er['’]?s?)\s?licen[cs]e\w*|dl\s?(?:no|number)|permis(?:\s?de\s?conduire)?|patente(?:\s?di\s?guida)?|carn[ée]t?\s?de\s?conducir|permiso\s?de\s?conducir|rijbewijs\w*|prawo\s?jazdy|prawa\s?jazdy`
export const PLATE = String.raw`kennzeichen|kfz\S*|nummernschild|autonummer|kontrollschild|fahrzeug|auto|pkw|lkw|wagen|(?:licen[cs]e|number|registration)\s?plate|plate|registration|reg\.?\s?(?:no|number)|vehicle|car|van|truck|(?:plaque|num[ée]ro)\s?d['’]immatriculation|immatricul\w*|plaque|voiture|v[ée]hicule|matr[íi]cula|coche|veh[íi]culo|targa|targata|veicolo|kenteken\w*|numer\s?rejestracyjny|rejestracj\w*`
