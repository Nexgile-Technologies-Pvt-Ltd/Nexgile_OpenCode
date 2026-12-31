/**
 * What a field, the head of a column or the word before a colon says of its value: `city: Reading`, `{ "employer": "Northwind" }`, a table with the head
 * `Beruf`. It says more than the word itself, which can be anything.
 */
import { labelledIn, wordsOfLabel } from '../meaning/labels.ts'
import type { PlaceKind } from './find-places.ts'

export interface LabelledPlace {
  kind: PlaceKind
  start: number
  end: number
}

const list = (words: string): string[] => words.trim().split(/\s*,\s*/)
const of = (kind: PlaceKind, words: string) => list(words).map((word) => [word, kind] as const)
/** In small letters and without accents. */
const LABELS: ReadonlyMap<string, PlaceKind> = new Map([
  ...of('town', `city, town, village, municipality, place of birth, birthplace, birth place, city of birth, place of residence, hometown, home town, stadt, wohnort, wohnsitz, geburtsort, gemeinde, geburtsstadt, heimatort, lieferort, heimatstadt, wohnstadt,
    ville, commune, lieu de naissance, ville de naissance, ciudad, municipio, lugar de nacimiento, ciudad de nacimiento, citta, comune, luogo di nascita, stad, woonplaats, geboorteplaats, miasto, miejsce urodzenia, cidade, local de nascimento`),
  ...of('country', `country, country of birth, country of origin, birth country, home country, country of residence, land, herkunftsland, geburtsland, heimatland, lieferland, wohnsitzland, pays, pays de naissance, pays d'origine, pais, pais de nacimiento, pais de origen, paese, kraj`),
  ...of('region', `province, county, federal state, bundesland, landkreis, kanton, regierungsbezirk, bundesstaat, departement, provincia, comunidad autonoma, provincie, wojewodztwo`),
  ...of('organisation', `company, company name, employer, employer name, organisation, organization, organisation name, organization name, firma, firmenname, arbeitgeber, unternehmen, unternehmensname, entreprise, employeur, societe, empresa, empleador, compania, azienda, datore di lavoro, bedrijf, werkgever, firma, pracodawca`),
  ...of('job', `occupation, profession, job title, jobtitle, beruf, berufsbezeichnung, jobtitel, ausgeubter beruf, erlernter beruf, metier, profesion, ocupacion, professione, beroep, zawod, profissao`),
])

/** No value: what stands in a field that nobody filled, or the choice of all. */
const EMPTY = /^(?:n\/?a|none|null|nil|unknown|undefined|keine?r?|keine angabe|unbekannt|all|alle|any|other|others|andere|sonstige|yes|no|ja|nein|true|false|offen|open|aucune?|inconnue?|ninguna?|otro|autre|x+|-+|tbd|todo)$/i

/** `billing_city`, `Wohnort des Kunden`, `companyName`: the whole label, or its end. */
export function placeLabelOf(written: string): PlaceKind | null {
  const parts = wordsOfLabel(written)
  for (let i = 0; i < parts.length && i < 4; i++) {
    const words = parts.slice(i).join(' ')
    const kind = LABELS.get(words) ?? (words.length > 4 && words.endsWith('s') ? LABELS.get(words.slice(0, -1)) : undefined)
    if (kind) return kind
  }
  return null
}

/** `Box 7. Last occupation: signalwoman. Town: Leeds.`: fields one behind the other in one line. */
const IN_A_LINE = /(?<=^|[.;,|/] |\n)(\p{L}[\p{L} ]{2,30}): ([^\n.;,:|/]{3,60})(?=[.;,|/\n]|$)/gu

const isValue = (value: string): boolean =>
  value.length > 2 && value.length <= 80 && value.split(/\s+/).length <= 7 && /\p{L}{2}/u.test(value) && !/[[\]{}<>?!]|\p{Ll}[.] \p{Lu}/u.test(value) && !EMPTY.test(value.trim())

export function* labelledPlacesIn(text: string): Generator<LabelledPlace> {
  if (!/[:=|;\t<]|,.*\n/.test(text)) return
  for (const { what, start, end } of labelledIn(text, placeLabelOf)) {
    const value = text.slice(start, end)
    // a sentence behind `Land:` can hold anything, and a code such as `DE` is no word
    if (isValue(value)) yield { kind: what, start, end }
  }
  for (const { 0: all, 1: label, 2: value, index } of text.matchAll(IN_A_LINE)) {
    const kind = placeLabelOf(label!)
    const start = index + all.length - value!.length
    if (kind && isValue(value!)) yield { kind, start, end: start + value!.trimEnd().length }
  }
}
